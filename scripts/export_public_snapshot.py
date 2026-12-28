from __future__ import annotations

import json
import sys
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from clinical_platform.config import load_settings
from clinical_platform.queries.templates import (
    ALLOWED_ANALYTICS_COHORTS,
    APPROVED_TEMPLATES,
    execute_template,
    get_database_overview,
    get_population_analytics,
    read_audit_history,
)
from clinical_platform.rag.assistant import DocsRagEngine


PRESET_DEFINITIONS: list[dict[str, object]] = [
    {
        "label": "Diabetes (44054006)",
        "template_id": "count_by_condition",
        "parameters": {"code": "44054006"},
        "keywords": ["diabetes", "44054006"],
    },
    {
        "label": "Prediabetes (15777000)",
        "template_id": "count_by_condition",
        "parameters": {"code": "15777000"},
        "keywords": ["prediabetes", "15777000"],
    },
    {
        "label": "Metformin",
        "template_id": "count_by_generic_drug",
        "parameters": {"generic_name": "metformin"},
        "keywords": ["metformin"],
    },
    {
        "label": "HbA1c > 6.5%",
        "template_id": "count_by_lab_threshold",
        "parameters": {"loinc_code": "4548-4", "unit": "%", "min_value": 6.5},
        "keywords": ["hba1c", "6.5"],
    },
    {
        "label": "HbA1c > 9.5% (<10 test)",
        "template_id": "count_by_lab_threshold",
        "parameters": {"loinc_code": "4548-4", "unit": "%", "min_value": 9.5},
        "keywords": ["hba1c", "9.5"],
    },
]


def _build_safe_catalog(db_path: Path, min_cohort_size: int) -> dict[str, list[dict[str, object]]]:
    """Return non-PII top codes/drugs/labs meeting the cohort suppression floor."""
    if not db_path.exists():
        return {"conditions": [], "drugs": [], "labs": []}
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        conditions = conn.execute(
            """
            SELECT code, COALESCE(description, code) AS label, COUNT(DISTINCT patient_pid) AS patient_count
            FROM conditions
            GROUP BY 1, 2
            HAVING COUNT(DISTINCT patient_pid) >= ?
            ORDER BY patient_count DESC, code
            LIMIT 15
            """,
            [min_cohort_size],
        ).fetchall()
        drugs = conn.execute(
            """
            SELECT generic_name, COUNT(DISTINCT patient_pid) AS patient_count
            FROM medications
            WHERE generic_name IS NOT NULL
            GROUP BY 1
            HAVING COUNT(DISTINCT patient_pid) >= ?
            ORDER BY patient_count DESC, generic_name
            LIMIT 15
            """,
            [min_cohort_size],
        ).fetchall()
        labs = conn.execute(
            """
            SELECT loinc_code, COALESCE(description, loinc_code) AS label, unit, COUNT(DISTINCT patient_pid) AS patient_count
            FROM observations
            WHERE value_num IS NOT NULL AND unit IS NOT NULL AND trim(unit) <> ''
            GROUP BY 1, 2, 3
            HAVING COUNT(DISTINCT patient_pid) >= ?
            ORDER BY patient_count DESC, loinc_code
            LIMIT 12
            """,
            [min_cohort_size],
        ).fetchall()
    finally:
        conn.close()

    return {
        "conditions": [
            {"code": str(code), "label": str(label), "patient_count": int(cnt)}
            for code, label, cnt in conditions
        ],
        "drugs": [
            {"generic_name": str(name), "patient_count": int(cnt)}
            for name, cnt in drugs
        ],
        "labs": [
            {"loinc_code": str(code), "label": str(label), "unit": str(unit), "patient_count": int(cnt)}
            for code, label, unit, cnt in labs
        ],
    }


def _preset_key(template_id: str, params: dict[str, object]) -> str:
    canonical = json.dumps(params, sort_keys=True, separators=(",", ":"))
    return f"{template_id}:{canonical}"


def main() -> None:
    settings = load_settings()
    quality_path = settings.reports_dir / "quality_summary.json"
    if not quality_path.exists():
        raise SystemExit("Run the ETL pipeline first so quality_summary.json exists.")

    quality = json.loads(quality_path.read_text(encoding="utf-8"))
    runs_path = settings.run_history_path
    history = []
    if runs_path.exists():
        for line in reversed(runs_path.read_text(encoding="utf-8").splitlines()[-20:]):
            if line.strip():
                history.append(json.loads(line))

    audit_items = read_audit_history(settings.audit_log_path, limit=30)
    db_info = get_database_overview(settings.db_path)
    rag = DocsRagEngine(ROOT)

    preset_queries: dict[str, dict[str, object]] = {}
    if settings.db_path.exists():
        for preset in PRESET_DEFINITIONS:
            tpl = str(preset["template_id"])
            params = dict(preset["parameters"])  # type: ignore[arg-type]
            result = execute_template(
                db_path=settings.db_path,
                template_id=tpl,
                params=params,
                min_cohort_size=settings.min_cohort_size,
                audit_log_path=None,  # Keep audit log clean during static export
                actor="snapshot_export",
            )
            preset_queries[_preset_key(tpl, params)] = result

    catalog = _build_safe_catalog(settings.db_path, settings.min_cohort_size)

    population_analytics: dict[str, dict[str, object]] = {}
    if settings.db_path.exists():
        for cohort_name in ALLOWED_ANALYTICS_COHORTS:
            population_analytics[cohort_name] = get_population_analytics(
                db_path=settings.db_path,
                cohort=cohort_name,
                min_cohort_size=settings.min_cohort_size,
            )

    snapshot = {
        "mode": "read_only_snapshot",
        "generated_from_run_id": quality["run_id"],
        "health": {
            "status": "ok",
            "gold_db_ready": True,
            "min_cohort_size": settings.min_cohort_size,
            "auth_implemented": False,
        },
        "pipeline_status": {
            "active": False,
            "latest": {
                "run_id": quality["run_id"],
                "status": quality["status"],
                "stage": "complete",
                "progress_pct": 100,
                "message": "Read-only aggregate snapshot generated from verified local DuckDB run.",
                "input_dir_name": quality["input_dir_name"],
                "date_shift_enabled": quality["date_shift_enabled"],
                "started_at": quality["started_at"],
                "completed_at": quality["completed_at"],
                "error": None,
            },
            "history": history,
            "gold_database": db_info,
        },
        "quality_summary": {
            "latest": quality,
            "trends": [
                {
                    "run_id": h.get("run_id"),
                    "started_at": h.get("started_at"),
                    "status": h.get("status"),
                    "totals": h.get("totals"),
                    "date_shift_enabled": h.get("date_shift_enabled", False),
                }
                for h in reversed(history)
                if h.get("status") == "succeeded" and h.get("totals")
            ],
        },
        "templates": {
            "min_cohort_size": settings.min_cohort_size,
            "templates": [t.model_dump() for t in APPROVED_TEMPLATES.values()],
        },
        "metformin_hba1c": quality["primary_query"],
        "preset_queries": preset_queries,
        "catalog": catalog,
        "population_analytics": population_analytics,
        "query_history": {"items": audit_items},
        "assistant_status": rag.status(),
        "admin_overview": {
            "gold_db_ready": True,
            "gold_db_size_mb": round(settings.db_path.stat().st_size / (1024 * 1024), 2)
            if settings.db_path.exists()
            else 0.0,
            "gold_parquet_files": len(list(settings.gold_dir.glob("*.parquet"))),
            "rejection_parquet_files": len(list(settings.rejections_dir.glob("*.parquet"))),
            "audit_log_entries": len(audit_items),
            "default_dataset_available": False,
            "default_dataset_name": None,
            "hmac_secret_configured": True,
            "auth_implemented": False,
            "rag": rag.status(),
        },
        "rag_chunks": [
            {"doc_path": ch.doc_path, "heading": ch.heading, "excerpt": ch.text[:420]}
            for ch in rag.chunks
        ],
    }

    serialized = json.dumps(snapshot, indent=2)

    # Hard privacy assertion: never emit HMAC secret or ANY raw patient UUID from source CSV.
    if settings.hmac_secret and settings.hmac_secret in serialized:
        raise SystemExit("ABORT: HMAC secret detected in snapshot!")
    patients_csv = ROOT / "data" / "coherent-clinical-data-csv" / "patients.csv"
    if patients_csv.exists():
        import csv
        with patients_csv.open("r", encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                raw_id = row["Id"].strip()
                if raw_id and raw_id in serialized:
                    raise SystemExit("ABORT: raw patient ID leaked into snapshot!")

    out_path = ROOT / "frontend" / "public" / "snapshot.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(serialized + "\n", encoding="utf-8")
    print(
        f"Exported clean non-PII snapshot -> {out_path} ({len(serialized) / 1024:.1f} KB, "
        f"{len(preset_queries)} preset queries, "
        f"{len(catalog['conditions'])} conditions, {len(catalog['drugs'])} drugs, {len(catalog['labs'])} labs)"
    )


if __name__ == "__main__":
    main()
