from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from clinical_platform.config import load_settings
from clinical_platform.queries.templates import APPROVED_TEMPLATES, get_database_overview, read_audit_history
from clinical_platform.rag.assistant import DocsRagEngine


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
                    raise SystemExit(f"ABORT: raw patient ID leaked into snapshot!")

    out_path = ROOT / "frontend" / "public" / "snapshot.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(serialized + "\n", encoding="utf-8")
    print(f"Exported clean non-PII snapshot -> {out_path} ({len(serialized) / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
