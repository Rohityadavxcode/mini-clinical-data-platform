from __future__ import annotations

import argparse
import fcntl
import json
import sys
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

import duckdb

from clinical_platform.config import load_settings
from clinical_platform.pipeline.gold import build_gold_layer
from clinical_platform.pipeline.ingest import ingest_csv_folder
from clinical_platform.pipeline.normalize import normalize_bronze_to_silver
from clinical_platform.pipeline.privacy import resolve_hmac_secret
from clinical_platform.queries.templates import execute_template


class PipelineLockedError(RuntimeError):
    """Raised when another pipeline run already holds the execution lock."""


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    tmp.replace(path)


def _append_jsonl(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(payload) + "\n")


@contextmanager
def _pipeline_lock(lock_path: Path) -> Iterator[None]:
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    fh = lock_path.open("a+")
    try:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise PipelineLockedError("Another pipeline run is already in progress.") from exc
        yield
    finally:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        finally:
            fh.close()


def run_pipeline(
    input_dir: str | Path,
    storage_dir: str | Path | None = None,
    enable_date_shift: bool = False,
    date_shift_max_days: int | None = None,
    hmac_secret: str | None = None,
) -> dict[str, Any]:
    """Execute the full Bronze -> Silver -> Privacy -> Gold -> DuckDB pipeline."""
    settings = load_settings(storage_dir)
    settings.ensure_dirs()

    secret = resolve_hmac_secret(hmac_secret or settings.hmac_secret)
    shift_days = settings.date_shift_max_days if date_shift_max_days is None else date_shift_max_days
    if shift_days < 0:
        raise ValueError("date_shift_max_days must be >= 0")

    src_dir = Path(input_dir).resolve()
    run_id = uuid.uuid4().hex[:12]
    started_at = _utc_now()

    def _update_status(stage: str, status: str, progress: int, message: str, error: str | None = None) -> None:
        payload: dict[str, Any] = {
            "run_id": run_id,
            "status": status,
            "stage": stage,
            "progress_pct": progress,
            "message": message,
            "input_dir_name": src_dir.name,
            "date_shift_enabled": enable_date_shift,
            "started_at": started_at,
            "updated_at": _utc_now(),
            "completed_at": _utc_now() if status in ("succeeded", "failed") else None,
            "error": error,
        }
        _write_json_atomic(settings.latest_status_path, payload)

    with _pipeline_lock(settings.lock_path):
        conn = duckdb.connect(":memory:")
        try:
            _update_status("ingestion", "running", 15, "Validating and loading source CSV files into Bronze layer")
            ingested = ingest_csv_folder(src_dir, settings.bronze_dir, conn)
            bronze_paths = {name: tbl.bronze_path for name, tbl in ingested.items()}

            _update_status("normalization", "running", 45, "Cleaning, normalizing, deduplicating, and auditing records")
            normalized = normalize_bronze_to_silver(
                bronze_paths=bronze_paths,
                silver_dir=settings.silver_dir,
                rejections_dir=settings.rejections_dir,
                conn=conn,
            )

            _update_status("privacy_gold", "running", 75, "Pseudonymizing IDs and materializing Gold DuckDB")
            gold_counts = build_gold_layer(
                silver_paths=normalized.silver_paths,
                gold_dir=settings.gold_dir,
                db_path=settings.db_path,
                secret=secret,
                conn=conn,
                enable_date_shift=enable_date_shift,
                date_shift_max_days=shift_days,
            )

            _update_status("verification", "running", 90, "Running primary metformin-HbA1c research cohort query")
            query_result = execute_template(
                db_path=settings.db_path,
                template_id="metformin_hba1c",
                params={},
                min_cohort_size=settings.min_cohort_size,
                audit_log_path=settings.audit_log_path,
                actor="pipeline_verification",
            )

            completed_at = _utc_now()
            quality_report = {
                "run_id": run_id,
                "status": "succeeded",
                "started_at": started_at,
                "completed_at": completed_at,
                "input_dir_name": src_dir.name,
                "date_shift_enabled": enable_date_shift,
                "date_shift_max_days": shift_days if enable_date_shift else 0,
                "gold_row_counts": gold_counts,
                **normalized.quality_summary,
                "primary_query": query_result,
            }
            _write_json_atomic(settings.reports_dir / "quality_summary.json", quality_report)
            _append_jsonl(
                settings.run_history_path,
                {
                    "run_id": run_id,
                    "status": "succeeded",
                    "started_at": started_at,
                    "completed_at": completed_at,
                    "input_dir_name": src_dir.name,
                    "date_shift_enabled": enable_date_shift,
                    "totals": normalized.quality_summary["totals"],
                    "primary_count_display": query_result["display_count"],
                    "primary_suppressed": query_result["suppressed"],
                },
            )
            _update_status("complete", "succeeded", 100, "Pipeline completed and Gold database verified")
            return quality_report
        except Exception as exc:
            _update_status("failed", "failed", 100, "Pipeline failed", error=str(exc))
            _append_jsonl(
                settings.run_history_path,
                {
                    "run_id": run_id,
                    "status": "failed",
                    "started_at": started_at,
                    "completed_at": _utc_now(),
                    "input_dir_name": src_dir.name,
                    "date_shift_enabled": enable_date_shift,
                    "error": str(exc),
                },
            )
            raise
        finally:
            conn.close()


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run the Mini Clinical Data Platform Medallion ETL pipeline."
    )
    parser.add_argument(
        "--input-dir",
        required=True,
        help="Path to a folder containing patients.csv, conditions.csv, medications.csv, and observations.csv.",
    )
    parser.add_argument(
        "--storage-dir",
        default=None,
        help="Override storage root for Bronze/Silver/Gold/DuckDB outputs (defaults to PLATFORM_STORAGE_DIR).",
    )
    parser.add_argument(
        "--enable-date-shift",
        action="store_true",
        help="Apply deterministic per-patient date shifting across all four tables in Gold.",
    )
    parser.add_argument(
        "--date-shift-max-days",
        type=int,
        default=None,
        help="Maximum absolute shift in days when --enable-date-shift is used.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        report = run_pipeline(
            input_dir=args.input_dir,
            storage_dir=args.storage_dir,
            enable_date_shift=args.enable_date_shift,
            date_shift_max_days=args.date_shift_max_days,
        )
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    totals = report["totals"]
    pq = report["primary_query"]
    print(f"Run ID: {report['run_id']} | Date shift: {report['date_shift_enabled']}")
    print(
        f"Rows -> input: {totals['input_rows']:,} | accepted: {totals['accepted_rows']:,} | "
        f"rejected: {totals['rejected_rows']:,}"
    )
    print(
        f"Research question (metformin + Diabetes 44054006 + age>=18 + HbA1c>5.7% after first metformin): "
        f"{pq['display_count']} (suppressed={pq['suppressed']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
