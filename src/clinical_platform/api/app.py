from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from fastapi import BackgroundTasks, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from clinical_platform.config import load_settings
from clinical_platform.pipeline.run import PipelineLockedError, run_pipeline
from clinical_platform.queries.templates import (
    APPROVED_TEMPLATES,
    QueryValidationError,
    execute_template,
    get_database_overview,
    get_population_analytics,
    read_audit_history,
)
from clinical_platform.rag.assistant import DocsRagEngine

def _resolve_repo_root() -> Path:
    """Locate docs root reliably in both editable local installs and Docker site-packages."""
    candidates: list[Path] = []
    env_root = os.getenv("CLINIQ_DOCS_ROOT", "").strip()
    if env_root:
        candidates.append(Path(env_root).expanduser().resolve())
    candidates.extend([Path(__file__).resolve().parents[3], Path.cwd(), Path("/app")])
    for cand in candidates:
        if (cand / "README.md").exists() or (cand / "docs").is_dir():
            return cand
    return Path.cwd()


_REPO_ROOT = _resolve_repo_root()
_rag_engine = DocsRagEngine(_REPO_ROOT)

app = FastAPI(
    title="Mini Clinical Data Platform API",
    version="0.1.0",
    description=(
        "Privacy-safe aggregate research query API backed by a Gold DuckDB store. "
        "No arbitrary SQL and no patient-level outputs are exposed. Note: authentication "
        "is not implemented in this hackathon prototype."
    ),
)

_cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)

_pipeline_thread_lock = threading.Lock()
_pipeline_active = False


class PipelineRunRequest(BaseModel):
    input_dir: str = Field(..., min_length=1, description="Folder with the 4 source CSV files.")
    enable_date_shift: bool = Field(
        default=False,
        description="Apply deterministic per-patient date shifting in Gold.",
    )
    date_shift_max_days: int | None = Field(
        default=None,
        ge=0,
        le=3650,
        description="Optional max absolute date shift in days.",
    )


class ResearchQueryRequest(BaseModel):
    template_id: str = Field(..., min_length=1, max_length=64)
    parameters: dict[str, Any] = Field(default_factory=dict)


class AssistantAskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=500)


class QuickRunRequest(BaseModel):
    enable_date_shift: bool = Field(default=False)
    date_shift_max_days: int | None = Field(default=None, ge=0, le=3650)


def _resolve_default_input_dir() -> Path | None:
    configured = os.getenv("DEFAULT_INPUT_DIR", "").strip()
    candidates = [Path(configured)] if configured else []
    candidates.append(_REPO_ROOT / "data" / "coherent-clinical-data-csv")
    for cand in candidates:
        resolved = cand.expanduser().resolve()
        if resolved.exists() and resolved.is_dir():
            return resolved
    return None


def _read_json(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def _read_jsonl(path: Path, limit: int = 50) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    lines = path.read_text(encoding="utf-8").splitlines()
    out: list[dict[str, Any]] = []
    for line in reversed(lines[-limit:]):
        if line.strip():
            out.append(json.loads(line))
    return out


def _run_pipeline_bg(input_dir: str, enable_date_shift: bool, date_shift_max_days: int | None) -> None:
    global _pipeline_active
    try:
        run_pipeline(
            input_dir=input_dir,
            enable_date_shift=enable_date_shift,
            date_shift_max_days=date_shift_max_days,
        )
    finally:
        with _pipeline_thread_lock:
            _pipeline_active = False


@app.get("/api/health")
def health() -> dict[str, Any]:
    settings = load_settings()
    return {
        "status": "ok",
        "gold_db_ready": settings.db_path.exists(),
        "min_cohort_size": settings.min_cohort_size,
        "auth_implemented": False,
    }


@app.get("/api/pipeline/status")
def pipeline_status() -> dict[str, Any]:
    settings = load_settings()
    latest = _read_json(settings.latest_status_path)
    history = _read_jsonl(settings.run_history_path, limit=20)
    db_info = get_database_overview(settings.db_path)
    return {
        "active": _pipeline_active,
        "latest": latest or {"status": "idle", "stage": "not_run", "progress_pct": 0},
        "history": history,
        "gold_database": db_info,
    }


@app.post("/api/pipeline/run", status_code=202)
def trigger_pipeline_run(req: PipelineRunRequest, background_tasks: BackgroundTasks) -> dict[str, Any]:
    global _pipeline_active
    candidate = Path(req.input_dir).expanduser().resolve()
    if not candidate.exists() or not candidate.is_dir():
        raise HTTPException(status_code=400, detail="Input directory does not exist or is not a directory.")

    with _pipeline_thread_lock:
        if _pipeline_active:
            raise HTTPException(status_code=409, detail="A pipeline run is already in progress.")
        _pipeline_active = True

    try:
        background_tasks.add_task(
            _run_pipeline_bg,
            str(candidate),
            req.enable_date_shift,
            req.date_shift_max_days,
        )
    except PipelineLockedError as exc:
        with _pipeline_thread_lock:
            _pipeline_active = False
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        with _pipeline_thread_lock:
            _pipeline_active = False
        raise HTTPException(status_code=500, detail="Failed to schedule pipeline run.") from exc

    return {
        "status": "accepted",
        "message": "Pipeline execution started in background.",
        "input_dir_name": candidate.name,
        "date_shift_enabled": req.enable_date_shift,
    }


@app.get("/api/quality/summary")
def quality_summary() -> dict[str, Any]:
    settings = load_settings()
    report = _read_json(settings.reports_dir / "quality_summary.json")
    if report is None:
        raise HTTPException(status_code=404, detail="No quality report found yet. Run the pipeline first.")
    history = _read_jsonl(settings.run_history_path, limit=25)
    return {
        "latest": report,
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
    }


@app.get("/api/research/templates")
def list_research_templates() -> dict[str, Any]:
    settings = load_settings()
    return {
        "min_cohort_size": settings.min_cohort_size,
        "templates": [t.model_dump() for t in APPROVED_TEMPLATES.values()],
    }


@app.get("/api/research/metformin-hba1c")
def research_metformin_hba1c() -> dict[str, Any]:
    settings = load_settings()
    try:
        return execute_template(
            db_path=settings.db_path,
            template_id="metformin_hba1c",
            params={},
            min_cohort_size=settings.min_cohort_size,
            audit_log_path=settings.audit_log_path,
            actor="api_metformin_hba1c",
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Unable to execute research query.") from exc


@app.post("/api/research/query")
def research_query(req: ResearchQueryRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return execute_template(
            db_path=settings.db_path,
            template_id=req.template_id,
            params=req.parameters,
            min_cohort_size=settings.min_cohort_size,
            audit_log_path=settings.audit_log_path,
            actor="api_template_query",
        )
    except QueryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Unable to execute research query.") from exc


@app.get("/api/research/query-history")
def research_query_history(limit: int = Query(default=50, ge=1, le=200)) -> dict[str, Any]:
    settings = load_settings()
    return {"items": read_audit_history(settings.audit_log_path, limit=limit)}


@app.get("/api/analytics/population")
def population_analytics(cohort: str = Query(default="all", min_length=1, max_length=40)) -> dict[str, Any]:
    """Return aggregate-only population analytics with server-side <10 suppression."""
    settings = load_settings()
    try:
        return get_population_analytics(
            db_path=settings.db_path,
            cohort=cohort.strip(),
            min_cohort_size=settings.min_cohort_size,
        )
    except QueryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Unable to compute population analytics.") from exc


@app.get("/api/assistant/status")
def assistant_status() -> dict[str, Any]:
    return _rag_engine.status()


@app.post("/api/assistant/ask")
def assistant_ask(req: AssistantAskRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return _rag_engine.answer(
            question=req.question.strip(),
            db_path=settings.db_path,
            min_cohort_size=settings.min_cohort_size,
            audit_log_path=settings.audit_log_path,
            reports_dir=settings.reports_dir,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Assistant failed to answer question.") from exc


@app.get("/api/admin/overview")
def admin_overview() -> dict[str, Any]:
    settings = load_settings()
    default_dir = _resolve_default_input_dir()
    db_size_mb = (
        round(settings.db_path.stat().st_size / (1024 * 1024), 2)
        if settings.db_path.exists()
        else 0.0
    )
    gold_files = len(list(settings.gold_dir.glob("*.parquet"))) if settings.gold_dir.exists() else 0
    rej_files = (
        len(list(settings.rejections_dir.glob("*.parquet")))
        if settings.rejections_dir.exists()
        else 0
    )
    audit_count = len(read_audit_history(settings.audit_log_path, limit=1000))
    return {
        "gold_db_ready": settings.db_path.exists(),
        "gold_db_size_mb": db_size_mb,
        "gold_parquet_files": gold_files,
        "rejection_parquet_files": rej_files,
        "audit_log_entries": audit_count,
        "default_dataset_available": default_dir is not None,
        "default_dataset_name": default_dir.name if default_dir else None,
        "hmac_secret_configured": bool(settings.hmac_secret),
        "auth_implemented": False,
        "rag": _rag_engine.status(),
    }


@app.post("/api/pipeline/quick-run", status_code=202)
def quick_pipeline_run(req: QuickRunRequest, background_tasks: BackgroundTasks) -> dict[str, Any]:
    """One-click admin automation to re-run ETL against the configured default dataset."""
    global _pipeline_active
    default_dir = _resolve_default_input_dir()
    if default_dir is None:
        raise HTTPException(
            status_code=404,
            detail="No default dataset folder found. Set DEFAULT_INPUT_DIR or use POST /api/pipeline/run.",
        )

    with _pipeline_thread_lock:
        if _pipeline_active:
            raise HTTPException(status_code=409, detail="A pipeline run is already in progress.")
        _pipeline_active = True

    try:
        background_tasks.add_task(
            _run_pipeline_bg,
            str(default_dir),
            req.enable_date_shift,
            req.date_shift_max_days,
        )
    except Exception as exc:
        with _pipeline_thread_lock:
            _pipeline_active = False
        raise HTTPException(status_code=500, detail="Failed to schedule quick pipeline run.") from exc

    return {
        "status": "accepted",
        "message": f"Quick pipeline run started for '{default_dir.name}'.",
        "input_dir_name": default_dir.name,
        "date_shift_enabled": req.enable_date_shift,
    }


@app.get("/api/admin/export-report")
def export_governance_report() -> dict[str, Any]:
    """Return a non-PII governance & quality bundle safe to share with judges/reviewers."""
    settings = load_settings()
    quality = _read_json(settings.reports_dir / "quality_summary.json")
    if quality is None:
        raise HTTPException(status_code=404, detail="No pipeline report available yet.")
    return {
        "platform": "CLINIQ DATA — Mini Clinical Data Platform",
        "privacy": {
            "pseudonymization": "HMAC-SHA256 (env-keyed, zero hardcoded secrets)",
            "min_cohort_size": settings.min_cohort_size,
            "direct_pii_in_gold": False,
            "auth_implemented": False,
        },
        "rag": _rag_engine.status(),
        "quality_summary": quality,
        "recent_audit_entries": read_audit_history(settings.audit_log_path, limit=25),
    }
