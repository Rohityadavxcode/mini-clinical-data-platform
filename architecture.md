# System Architecture — CLINIQ DATA

Detailed component diagram and API contract live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). This root summary gives the full-stack view across data, backend, and frontend.

## High-Level Stack
- **Data / ETL:** Python 3.11, DuckDB 2.0.1, PyArrow 26.0.1, Parquet (ZSTD)
- **Backend API:** FastAPI 0.169.0, Uvicorn 0.58.0, Pydantic 2.14.4
- **Frontend UI:** React 19, TypeScript 5.8, Vite 6, React Router 7, Recharts, Framer Motion, Lucide Icons
- **Legacy / Alt UI:** Streamlit 1.69.0 (`src/clinical_platform/dashboard/app.py`)
- **Testing:** Pytest 9.2.0 (backend/pipeline/API), `tsc -b && vite build` (frontend)

## End-to-End Flow
```text
Source CSVs (patients, conditions, medications, observations)
  -> Bronze Parquet (all-VARCHAR + _source_file, _source_row)
  -> Silver Parquet (normalized, deduplicated, FK/date/unit validated)
       + Rejections Parquet (non-PII audit ledger)
  -> Privacy Layer (HMAC-SHA256 pid_/enc_/pay_, drop 16 PII cols, optional date shift)
  -> Gold Parquet + Atomic DuckDB (artifacts/clinical_platform.duckdb)
  -> FastAPI Service (approved SQL templates, <10 suppression, query_audit.jsonl, CORS)
  -> CLINIQ DATA React Frontend (Vite proxy /api -> 127.0.0.1:8000)
```

## Key Architectural Boundaries
- Frontend never reads DuckDB, Parquet, or CSV files directly.
- SQL queries live exclusively in `src/clinical_platform/queries/templates.py`.
- Privacy controls (`<10` suppression, HMAC, PII drop) are enforced server-side only.
- Configuration lives in `src/clinical_platform/config.py` (backend) and `frontend/src/services/api.ts` (frontend).
- Concurrent pipeline runs are prevented by both an in-process lock (`_pipeline_thread_lock`) and an OS file lock (`fcntl.flock`).
