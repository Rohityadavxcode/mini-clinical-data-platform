from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

REQUIRED_FILES = (
    "patients.csv",
    "conditions.csv",
    "medications.csv",
    "observations.csv",
)

# Clinical reference codes defined by the challenge specification
DIABETES_SNOMED_CODE = "44054006"
DIABETES_DESCRIPTION = "Diabetes"
HBA1C_LOINC_CODE = "4548-4"
HBA1C_TARGET_UNIT = "%"
HBA1C_THRESHOLD = 5.7
MIN_ADULT_AGE = 18


@dataclass(frozen=True)
class Settings:
    storage_dir: Path
    min_cohort_size: int
    date_shift_max_days: int
    api_base_url: str
    hmac_secret: str | None

    @property
    def bronze_dir(self) -> Path:
        return self.storage_dir / "bronze"

    @property
    def silver_dir(self) -> Path:
        return self.storage_dir / "silver"

    @property
    def gold_dir(self) -> Path:
        return self.storage_dir / "gold"

    @property
    def reports_dir(self) -> Path:
        return self.storage_dir / "reports"

    @property
    def rejections_dir(self) -> Path:
        return self.storage_dir / "rejections"

    @property
    def db_path(self) -> Path:
        return self.storage_dir / "clinical_platform.duckdb"

    @property
    def audit_log_path(self) -> Path:
        return self.storage_dir / "reports" / "query_audit.jsonl"

    @property
    def run_history_path(self) -> Path:
        return self.storage_dir / "reports" / "pipeline_runs.jsonl"

    @property
    def latest_status_path(self) -> Path:
        return self.storage_dir / "reports" / "latest_status.json"

    @property
    def lock_path(self) -> Path:
        return self.storage_dir / ".pipeline.lock"

    def ensure_dirs(self) -> None:
        for path in (
            self.storage_dir,
            self.bronze_dir,
            self.silver_dir,
            self.gold_dir,
            self.reports_dir,
            self.rejections_dir,
        ):
            path.mkdir(parents=True, exist_ok=True)


def load_settings(storage_dir_override: str | Path | None = None) -> Settings:
    storage = Path(storage_dir_override or os.getenv("PLATFORM_STORAGE_DIR", "artifacts")).resolve()
    min_cohort_raw = os.getenv("MIN_COHORT_SIZE", "10")
    shift_max_raw = os.getenv("DATE_SHIFT_MAX_DAYS", "180")
    try:
        min_cohort_size = int(min_cohort_raw)
    except ValueError as exc:
        raise ValueError(f"MIN_COHORT_SIZE must be an integer, got {min_cohort_raw!r}") from exc
    if min_cohort_size < 1:
        raise ValueError("MIN_COHORT_SIZE must be >= 1")

    try:
        date_shift_max_days = int(shift_max_raw)
    except ValueError as exc:
        raise ValueError(f"DATE_SHIFT_MAX_DAYS must be an integer, got {shift_max_raw!r}") from exc
    if date_shift_max_days < 0:
        raise ValueError("DATE_SHIFT_MAX_DAYS must be >= 0")

    secret = os.getenv("PSEUDONYM_HMAC_SECRET")
    if secret is not None:
        secret = secret.strip() or None

    return Settings(
        storage_dir=storage,
        min_cohort_size=min_cohort_size,
        date_shift_max_days=date_shift_max_days,
        api_base_url=os.getenv("API_BASE_URL", "http://127.0.0.1:8000").rstrip("/"),
        hmac_secret=secret,
    )
