from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
from pydantic import BaseModel, Field

from clinical_platform.config import (
    DIABETES_DESCRIPTION,
    DIABETES_SNOMED_CODE,
    HBA1C_LOINC_CODE,
    HBA1C_TARGET_UNIT,
    HBA1C_THRESHOLD,
    MIN_ADULT_AGE,
)


class QueryValidationError(ValueError):
    """Raised when a requested research query template or parameter is invalid."""


class ApprovedTemplateMeta(BaseModel):
    template_id: str
    title: str
    description: str
    parameters: dict[str, str]


APPROVED_TEMPLATES: dict[str, ApprovedTemplateMeta] = {
    "metformin_hba1c": ApprovedTemplateMeta(
        template_id="metformin_hba1c",
        title="Adult Type 2 Diabetes on Metformin with Elevated Post-Start HbA1c",
        description=(
            "Exact hackathon research question: distinct patients aged >= 18 on their "
            "earliest metformin START date, with Diabetes (SNOMED 44054006) on any date, "
            "and at least one HbA1c (LOINC 4548-4, unit %) strictly > 5.7% on a calendar "
            "date strictly later than the first metformin date."
        ),
        parameters={},
    ),
    "count_by_condition": ApprovedTemplateMeta(
        template_id="count_by_condition",
        title="Patients by Diagnosis Code (SNOMED)",
        description="Distinct patient count with a matching SNOMED condition code.",
        parameters={"code": "SNOMED code (digits only, required)"},
    ),
    "count_by_generic_drug": ApprovedTemplateMeta(
        template_id="count_by_generic_drug",
        title="Patients by Normalized Generic Drug",
        description="Distinct patient count prescribed a normalized generic ingredient.",
        parameters={"generic_name": "Lowercase generic drug name (required)"},
    ),
    "count_by_lab_threshold": ApprovedTemplateMeta(
        template_id="count_by_lab_threshold",
        title="Patients by Lab Code & Minimum Value",
        description=(
            "Distinct patient count with at least one numeric observation matching a "
            "LOINC code, unit, and strictly greater-than threshold."
        ),
        parameters={
            "loinc_code": "LOINC code (e.g. 4548-4)",
            "unit": "Exact unit string (e.g. %)",
            "min_value": "Numeric threshold (strictly greater than)",
        },
    ),
}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _apply_suppression(raw_count: int, min_cohort_size: int) -> dict[str, Any]:
    if raw_count < min_cohort_size:
        return {
            "count": None,
            "display_count": f"<{min_cohort_size}",
            "suppressed": True,
            "suppression_threshold": min_cohort_size,
        }
    return {
        "count": int(raw_count),
        "display_count": str(int(raw_count)),
        "suppressed": False,
        "suppression_threshold": min_cohort_size,
    }


def _append_audit_entry(audit_log_path: Path | None, entry: dict[str, Any]) -> None:
    if audit_log_path is None:
        return
    audit_log_path.parent.mkdir(parents=True, exist_ok=True)
    with audit_log_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")


def read_audit_history(audit_log_path: Path, limit: int = 100) -> list[dict[str, Any]]:
    if not audit_log_path.exists():
        return []
    lines = audit_log_path.read_text(encoding="utf-8").splitlines()
    entries: list[dict[str, Any]] = []
    for line in reversed(lines[-limit:]):
        if line.strip():
            entries.append(json.loads(line))
    return entries


def _validate_nonempty_str(params: dict[str, Any], key: str, max_len: int = 100) -> str:
    val = params.get(key)
    if not isinstance(val, str) or not val.strip():
        raise QueryValidationError(f"Parameter '{key}' must be a non-empty string.")
    cleaned = val.strip()
    if len(cleaned) > max_len:
        raise QueryValidationError(f"Parameter '{key}' exceeds max length {max_len}.")
    return cleaned


def _query_metformin_hba1c(
    conn: duckdb.DuckDBPyConnection,
    min_cohort_size: int,
) -> dict[str, Any]:
    """Deterministic cohort funnel and final distinct count for the hackathon question."""
    row = conn.execute(
        """
        WITH diabetes_patients AS (
            SELECT DISTINCT patient_pid
            FROM conditions
            WHERE code = ? AND description = ?
        ),
        first_metformin AS (
            SELECT
                patient_pid,
                MIN(start_date) AS first_metformin_date
            FROM medications
            WHERE generic_name = 'metformin'
            GROUP BY patient_pid
        ),
        metformin_with_age AS (
            SELECT
                fm.patient_pid,
                fm.first_metformin_date,
                date_diff('year', p.birth_date, fm.first_metformin_date)
                - CASE
                    WHEN (month(fm.first_metformin_date), day(fm.first_metformin_date))
                       < (month(p.birth_date), day(p.birth_date))
                    THEN 1 ELSE 0
                  END AS age_at_first_metformin
            FROM first_metformin fm
            INNER JOIN patients p ON p.patient_pid = fm.patient_pid
        ),
        qualifying_cohort AS (
            SELECT mwa.patient_pid, mwa.first_metformin_date
            FROM metformin_with_age mwa
            INNER JOIN diabetes_patients dp ON dp.patient_pid = mwa.patient_pid
            WHERE mwa.age_at_first_metformin >= ?
        ),
        elevated_post_hba1c AS (
            SELECT DISTINCT qc.patient_pid
            FROM qualifying_cohort qc
            INNER JOIN observations o ON o.patient_pid = qc.patient_pid
            WHERE o.loinc_code = ?
              AND o.unit = ?
              AND o.value_num > ?
              AND o.obs_date > qc.first_metformin_date
        )
        SELECT
            (SELECT COUNT(*) FROM patients) AS total_patients,
            (SELECT COUNT(*) FROM diabetes_patients) AS diabetes_patients,
            (SELECT COUNT(*) FROM first_metformin) AS metformin_patients,
            (SELECT COUNT(*) FROM qualifying_cohort) AS adult_diabetes_metformin_patients,
            (SELECT COUNT(*) FROM elevated_post_hba1c) AS final_qualifying_patients
        """,
        [
            DIABETES_SNOMED_CODE,
            DIABETES_DESCRIPTION,
            MIN_ADULT_AGE,
            HBA1C_LOINC_CODE,
            HBA1C_TARGET_UNIT,
            HBA1C_THRESHOLD,
        ],
    ).fetchone()

    total_p, diab_p, met_p, adult_dm_met_p, final_p = [int(v) for v in row]
    primary = _apply_suppression(final_p, min_cohort_size)

    return {
        **primary,
        "funnel": {
            "total_patients": _apply_suppression(total_p, min_cohort_size),
            "diabetes_44054006": _apply_suppression(diab_p, min_cohort_size),
            "metformin_any": _apply_suppression(met_p, min_cohort_size),
            "adult_diabetes_and_metformin": _apply_suppression(adult_dm_met_p, min_cohort_size),
            "qualifying_post_metformin_hba1c_gt_5_7": primary,
        },
        "rules": {
            "condition_code": DIABETES_SNOMED_CODE,
            "condition_description": DIABETES_DESCRIPTION,
            "diagnosis_date_window": "any date",
            "drug_generic_name": "metformin",
            "index_date": "earliest START calendar date across metformin rows",
            "minimum_age_on_index_date": MIN_ADULT_AGE,
            "lab_loinc_code": HBA1C_LOINC_CODE,
            "lab_unit": HBA1C_TARGET_UNIT,
            "lab_threshold": f"> {HBA1C_THRESHOLD}",
            "lab_timing": "calendar date strictly after first metformin date",
            "counting_unit": "distinct patient",
        },
    }


def execute_template(
    db_path: Path,
    template_id: str,
    params: dict[str, Any] | None,
    min_cohort_size: int = 10,
    audit_log_path: Path | None = None,
    actor: str = "researcher",
) -> dict[str, Any]:
    """Execute one approved parameterized template against Gold DuckDB."""
    if template_id not in APPROVED_TEMPLATES:
        raise QueryValidationError(
            f"Unsupported query template '{template_id}'. "
            f"Allowed templates: {', '.join(sorted(APPROVED_TEMPLATES))}."
        )
    if not db_path.exists():
        raise FileNotFoundError(
            "Analytical Gold database has not been built yet. Run the pipeline first."
        )

    clean_params: dict[str, Any] = {}
    supplied = params or {}

    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        if template_id == "metformin_hba1c":
            if supplied:
                raise QueryValidationError("Template 'metformin_hba1c' does not accept parameters.")
            result = _query_metformin_hba1c(conn, min_cohort_size)
        elif template_id == "count_by_condition":
            code = _validate_nonempty_str(supplied, "code", max_len=32)
            if not code.isdigit():
                raise QueryValidationError("Parameter 'code' must contain digits only (SNOMED code).")
            clean_params = {"code": code}
            raw_count = int(
                conn.execute(
                    "SELECT COUNT(DISTINCT patient_pid) FROM conditions WHERE code = ?",
                    [code],
                ).fetchone()[0]
            )
            result = _apply_suppression(raw_count, min_cohort_size)
        elif template_id == "count_by_generic_drug":
            generic_name = _validate_nonempty_str(supplied, "generic_name", max_len=80).lower()
            clean_params = {"generic_name": generic_name}
            raw_count = int(
                conn.execute(
                    "SELECT COUNT(DISTINCT patient_pid) FROM medications WHERE generic_name = ?",
                    [generic_name],
                ).fetchone()[0]
            )
            result = _apply_suppression(raw_count, min_cohort_size)
        else:  # count_by_lab_threshold
            loinc_code = _validate_nonempty_str(supplied, "loinc_code", max_len=32)
            unit = _validate_nonempty_str(supplied, "unit", max_len=32)
            raw_min = supplied.get("min_value")
            if raw_min is None or isinstance(raw_min, bool):
                raise QueryValidationError("Parameter 'min_value' must be a number.")
            try:
                min_value = float(raw_min)
            except (TypeError, ValueError) as exc:
                raise QueryValidationError("Parameter 'min_value' must be a number.") from exc
            clean_params = {"loinc_code": loinc_code, "unit": unit, "min_value": min_value}
            raw_count = int(
                conn.execute(
                    """
                    SELECT COUNT(DISTINCT patient_pid)
                    FROM observations
                    WHERE loinc_code = ? AND unit = ? AND value_num > ?
                    """,
                    [loinc_code, unit, min_value],
                ).fetchone()[0]
            )
            result = _apply_suppression(raw_count, min_cohort_size)
    finally:
        conn.close()

    query_id = uuid.uuid4().hex[:12]
    executed_at = _utc_now()
    response = {
        "query_id": query_id,
        "template_id": template_id,
        "parameters": clean_params,
        "executed_at": executed_at,
        **result,
    }

    _append_audit_entry(
        audit_log_path,
        {
            "query_id": query_id,
            "template_id": template_id,
            "parameters": clean_params,
            "actor": actor,
            "executed_at": executed_at,
            "display_count": response["display_count"],
            "suppressed": response["suppressed"],
            "suppression_threshold": min_cohort_size,
        },
    )
    return response


def get_database_overview(db_path: Path) -> dict[str, Any]:
    """Return non-identifying aggregate metadata from the Gold DuckDB store."""
    if not db_path.exists():
        return {"ready": False, "tables": {}, "metadata": {}}
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        tables = {}
        for tbl in ("patients", "conditions", "medications", "observations"):
            tables[tbl] = int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
        meta_rows = conn.execute("SELECT key, value FROM metadata").fetchall()
        metadata = {str(k): str(v) for k, v in meta_rows}
        top_meds = conn.execute(
            """
            SELECT COALESCE(generic_name, '[unmapped]') AS generic_name, COUNT(*) AS rows
            FROM medications
            GROUP BY 1
            ORDER BY rows DESC
            LIMIT 10
            """
        ).fetchall()
    finally:
        conn.close()
    return {
        "ready": True,
        "tables": tables,
        "metadata": metadata,
        "top_generic_medications": [
            {"generic_name": str(name), "rows": int(cnt)} for name, cnt in top_meds
        ],
    }


ALLOWED_ANALYTICS_COHORTS = ("all", "diabetes_metformin", "qualifying_hba1c")


def _cohort_cte_sql(cohort: str) -> tuple[str, list[Any]]:
    if cohort == "all":
        return "cohort AS (SELECT patient_pid, birth_date, death_date, gender, race, ethnicity, marital, state FROM patients)", []
    if cohort == "diabetes_metformin":
        return (
            """
            diabetes_patients AS (
                SELECT DISTINCT patient_pid
                FROM conditions
                WHERE code = ? AND description = ?
            ),
            first_metformin AS (
                SELECT patient_pid, MIN(start_date) AS first_metformin_date
                FROM medications
                WHERE generic_name = 'metformin'
                GROUP BY patient_pid
            ),
            cohort AS (
                SELECT p.patient_pid, p.birth_date, p.death_date, p.gender, p.race, p.ethnicity, p.marital, p.state
                FROM first_metformin fm
                INNER JOIN diabetes_patients dp ON dp.patient_pid = fm.patient_pid
                INNER JOIN patients p ON p.patient_pid = fm.patient_pid
                WHERE (
                    date_diff('year', p.birth_date, fm.first_metformin_date)
                    - CASE
                        WHEN (month(fm.first_metformin_date), day(fm.first_metformin_date))
                           < (month(p.birth_date), day(p.birth_date))
                        THEN 1 ELSE 0
                      END
                ) >= ?
            )
            """,
            [DIABETES_SNOMED_CODE, DIABETES_DESCRIPTION, MIN_ADULT_AGE],
        )
    # qualifying_hba1c
    return (
        """
        diabetes_patients AS (
            SELECT DISTINCT patient_pid
            FROM conditions
            WHERE code = ? AND description = ?
        ),
        first_metformin AS (
            SELECT patient_pid, MIN(start_date) AS first_metformin_date
            FROM medications
            WHERE generic_name = 'metformin'
            GROUP BY patient_pid
        ),
        qualifying_ids AS (
            SELECT DISTINCT fm.patient_pid
            FROM first_metformin fm
            INNER JOIN diabetes_patients dp ON dp.patient_pid = fm.patient_pid
            INNER JOIN patients p ON p.patient_pid = fm.patient_pid
            INNER JOIN observations o ON o.patient_pid = fm.patient_pid
            WHERE (
                date_diff('year', p.birth_date, fm.first_metformin_date)
                - CASE
                    WHEN (month(fm.first_metformin_date), day(fm.first_metformin_date))
                       < (month(p.birth_date), day(p.birth_date))
                    THEN 1 ELSE 0
                  END
            ) >= ?
              AND o.loinc_code = ?
              AND o.unit = ?
              AND o.value_num > ?
              AND o.obs_date > fm.first_metformin_date
        ),
        cohort AS (
            SELECT p.patient_pid, p.birth_date, p.death_date, p.gender, p.race, p.ethnicity, p.marital, p.state
            FROM patients p
            INNER JOIN qualifying_ids q ON q.patient_pid = p.patient_pid
        )
        """,
        [
            DIABETES_SNOMED_CODE,
            DIABETES_DESCRIPTION,
            MIN_ADULT_AGE,
            HBA1C_LOINC_CODE,
            HBA1C_TARGET_UNIT,
            HBA1C_THRESHOLD,
        ],
    )


def get_population_analytics(
    db_path: Path,
    cohort: str = "all",
    min_cohort_size: int = 10,
) -> dict[str, Any]:
    """Return privacy-safe aggregate population analytics (zero row-level outputs).

    Every single bucket/cell is passed through server-side `<min_cohort_size`
    suppression before serialization.
    """
    if cohort not in ALLOWED_ANALYTICS_COHORTS:
        raise QueryValidationError(
            f"Unsupported cohort '{cohort}'. Allowed: {', '.join(ALLOWED_ANALYTICS_COHORTS)}."
        )
    if not db_path.exists():
        raise FileNotFoundError(
            "Analytical Gold database has not been built yet. Run the pipeline first."
        )

    cte_sql, cte_params = _cohort_cte_sql(cohort)

    def _suppress_rows(rows: list[tuple[Any, ...]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for label, cnt in rows:
            sup = _apply_suppression(int(cnt), min_cohort_size)
            out.append({"label": str(label), **sup})
        return out

    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        total_raw = int(conn.execute(f"WITH {cte_sql} SELECT COUNT(*) FROM cohort", cte_params).fetchone()[0])
        meta_rows = conn.execute("SELECT key, value FROM metadata").fetchall()
        metadata = {str(k): str(v) for k, v in meta_rows}
        date_shift_enabled = metadata.get("date_shift_enabled") == "true"

        def _group(sql_tail: str, extra_params: list[Any] | None = None) -> list[tuple[Any, ...]]:
            return conn.execute(f"WITH {cte_sql} {sql_tail}", cte_params + (extra_params or [])).fetchall()

        gender = _suppress_rows(
            _group("SELECT COALESCE(NULLIF(trim(gender), ''), 'Unknown'), COUNT(*) FROM cohort GROUP BY 1 ORDER BY 2 DESC, 1")
        )
        race = _suppress_rows(
            _group("SELECT COALESCE(NULLIF(trim(race), ''), 'Unknown'), COUNT(*) FROM cohort GROUP BY 1 ORDER BY 2 DESC, 1")
        )
        ethnicity = _suppress_rows(
            _group("SELECT COALESCE(NULLIF(trim(ethnicity), ''), 'Unknown'), COUNT(*) FROM cohort GROUP BY 1 ORDER BY 2 DESC, 1")
        )
        marital = _suppress_rows(
            _group("SELECT COALESCE(NULLIF(trim(marital), ''), 'Unknown'), COUNT(*) FROM cohort GROUP BY 1 ORDER BY 2 DESC, 1")
        )
        vital_status = _suppress_rows(
            _group("SELECT CASE WHEN death_date IS NULL THEN 'Alive' ELSE 'Deceased' END, COUNT(*) FROM cohort GROUP BY 1 ORDER BY 2 DESC, 1")
        )

        # Reference date uses literal calendar date; note date-shift jitter caveat for alive patients.
        age_order = {"0–17": 0, "18–34": 1, "35–49": 2, "50–64": 3, "65–79": 4, "80+": 5}
        age_raw = _group(
            """
            SELECT
              CASE
                WHEN age < 18 THEN '0–17'
                WHEN age < 35 THEN '18–34'
                WHEN age < 50 THEN '35–49'
                WHEN age < 65 THEN '50–64'
                WHEN age < 80 THEN '65–79'
                ELSE '80+'
              END AS band,
              COUNT(*) AS cnt
            FROM (
              SELECT date_diff('year', birth_date, COALESCE(death_date, CURRENT_DATE)) AS age
              FROM cohort
            )
            GROUP BY 1
            """
        )
        age_raw.sort(key=lambda r: age_order.get(str(r[0]), 99))
        age_bands = _suppress_rows(age_raw)

        hba1c_order = {
            "<5.7% (Normal)": 0,
            "5.7–6.4% (Prediabetes)": 1,
            "6.5–7.9% (Elevated)": 2,
            "≥8.0% (High)": 3,
        }
        hba1c_raw = _group(
            """
            SELECT
              CASE
                WHEN o.value_num < 5.7 THEN '<5.7% (Normal)'
                WHEN o.value_num < 6.5 THEN '5.7–6.4% (Prediabetes)'
                WHEN o.value_num < 8.0 THEN '6.5–7.9% (Elevated)'
                ELSE '≥8.0% (High)'
              END AS band,
              COUNT(DISTINCT c.patient_pid) AS cnt
            FROM cohort c
            INNER JOIN observations o ON o.patient_pid = c.patient_pid
            WHERE o.loinc_code = ? AND o.unit = ? AND o.value_num IS NOT NULL
            GROUP BY 1
            """,
            [HBA1C_LOINC_CODE, HBA1C_TARGET_UNIT],
        )
        hba1c_raw.sort(key=lambda r: hba1c_order.get(str(r[0]), 99))
        hba1c_bands = _suppress_rows(hba1c_raw)

        poly_order = {"0 drugs": 0, "1–2 drugs": 1, "3–5 drugs": 2, "6–10 drugs": 3, "11+ drugs": 4}
        poly_raw = _group(
            """
            SELECT
              CASE
                WHEN n = 0 THEN '0 drugs'
                WHEN n <= 2 THEN '1–2 drugs'
                WHEN n <= 5 THEN '3–5 drugs'
                WHEN n <= 10 THEN '6–10 drugs'
                ELSE '11+ drugs'
              END AS bucket,
              COUNT(*) AS cnt
            FROM (
              SELECT c.patient_pid, COUNT(DISTINCT m.generic_name) AS n
              FROM cohort c
              LEFT JOIN medications m ON m.patient_pid = c.patient_pid
              GROUP BY c.patient_pid
            )
            GROUP BY 1
            """
        )
        poly_raw.sort(key=lambda r: poly_order.get(str(r[0]), 99))
        polypharmacy = _suppress_rows(poly_raw)

        top_conditions_raw = _group(
            """
            SELECT COALESCE(NULLIF(trim(cd.description), ''), cd.code) AS label,
                   cd.code,
                   COUNT(DISTINCT c.patient_pid) AS cnt
            FROM cohort c
            INNER JOIN conditions cd ON cd.patient_pid = c.patient_pid
            GROUP BY 1, 2
            ORDER BY cnt DESC, label
            LIMIT 10
            """
        )
        top_conditions = [
            {"label": str(label), "code": str(code), **_apply_suppression(int(cnt), min_cohort_size)}
            for label, code, cnt in top_conditions_raw
        ]

        top_meds_raw = _group(
            """
            SELECT m.generic_name AS label,
                   COUNT(DISTINCT c.patient_pid) AS cnt
            FROM cohort c
            INNER JOIN medications m ON m.patient_pid = c.patient_pid
            WHERE m.generic_name IS NOT NULL
            GROUP BY 1
            ORDER BY cnt DESC, label
            LIMIT 10
            """
        )
        top_medications = _suppress_rows(top_meds_raw)

        # Summary KPI aggregates (suppress averages/counts when cohort < min_cohort_size).
        summary_row = _group(
            """
            SELECT
              (SELECT COUNT(DISTINCT c.patient_pid)
               FROM cohort c
               INNER JOIN observations o ON o.patient_pid = c.patient_pid
               WHERE o.loinc_code = ? AND o.unit = ? AND o.value_num IS NOT NULL) AS hba1c_tested,
              (SELECT ROUND(AVG(n), 1)
               FROM (
                 SELECT c.patient_pid, COUNT(DISTINCT m.generic_name) AS n
                 FROM cohort c LEFT JOIN medications m ON m.patient_pid = c.patient_pid
                 GROUP BY c.patient_pid
               )) AS avg_distinct_drugs,
              (SELECT ROUND(AVG(n), 1)
               FROM (
                 SELECT c.patient_pid, COUNT(DISTINCT cd.code) AS n
                 FROM cohort c LEFT JOIN conditions cd ON cd.patient_pid = c.patient_pid
                 GROUP BY c.patient_pid
               )) AS avg_conditions,
              (SELECT ROUND(AVG(o.value_num), 2)
               FROM cohort c
               INNER JOIN observations o ON o.patient_pid = c.patient_pid
               WHERE o.loinc_code = ? AND o.unit = ? AND o.value_num IS NOT NULL) AS avg_hba1c
            """,
            [HBA1C_LOINC_CODE, HBA1C_TARGET_UNIT, HBA1C_LOINC_CODE, HBA1C_TARGET_UNIT],
        )[0]
    finally:
        conn.close()

    total_sup = _apply_suppression(total_raw, min_cohort_size)
    hba1c_tested_sup = _apply_suppression(int(summary_row[0] or 0), min_cohort_size)
    cohort_safe = not total_sup["suppressed"]

    return {
        "cohort": cohort,
        "generated_at": _utc_now(),
        "date_shift_enabled": date_shift_enabled,
        "individual_records_exposed": False,
        "suppression_threshold": min_cohort_size,
        "summary": {
            "total_patients": total_sup,
            "hba1c_tested_patients": hba1c_tested_sup,
            "avg_distinct_drugs": float(summary_row[1]) if cohort_safe and summary_row[1] is not None else None,
            "avg_conditions": float(summary_row[2]) if cohort_safe and summary_row[2] is not None else None,
            "avg_hba1c_pct": float(summary_row[3]) if cohort_safe and not hba1c_tested_sup["suppressed"] and summary_row[3] is not None else None,
        },
        "demographics": {
            "gender": gender,
            "vital_status": vital_status,
            "age_bands": age_bands,
            "race": race,
            "ethnicity": ethnicity,
            "marital": marital,
        },
        "clinical": {
            "hba1c_bands": hba1c_bands,
            "polypharmacy": polypharmacy,
            "top_conditions": top_conditions,
            "top_medications": top_medications,
        },
    }
