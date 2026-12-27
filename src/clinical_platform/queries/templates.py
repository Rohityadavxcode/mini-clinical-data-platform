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
