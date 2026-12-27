# Project Memory — CLINIQ DATA

Compact quick-reference memory snapshot. Full detailed handoff state is maintained in [NEURO.md](NEURO.md).

## Verified Facts (Do Not Re-Guess)
- **Dataset:** `data/coherent-clinical-data-csv` (gitignored, MITRE Coherent Data Set, CC BY 4.0) — `1,891,032` total rows across `patients.csv` (`3,539`), `conditions.csv` (`35,874`), `medications.csv` (`371,210`), `observations.csv` (`1,480,409`).
- **Accepted / Rejected:** `1,889,713` accepted / `1,319` rejected (`70` `medications` `STOP < START` + `1,249` exact duplicate `observations` incl. 1 HbA1c).
- **Exact Research Result:** **`66`** distinct patients (3,539 total → 382 Diabetes `44054006` → 215 metformin → 215 adult+Diabetes+metformin → **66** HbA1c `> 5.7%` strictly after first metformin date; `4` excluded by strict `>` same-day rule).
- **Performance:** Full pipeline with `--enable-date-shift` runs in **13.35s** (after PyArrow bulk registration replaced DuckDB `executemany` in `gold.py`).
- **Privacy:** Zero raw patient ID overlap with Gold; 16 PII cols dropped; HMAC-SHA256 via env secret; `<10` suppression server-side; `auth_implemented: false`.

## Current State
- **Backend + Pipeline:** Complete, verified (`pytest -v`: **8 passed**). Added minimal `CORSMiddleware` in `src/clinical_platform/api/app.py`.
- **Frontend (`frontend/`):** Complete React 19 + TypeScript + Vite 6 **CLINIQ DATA** SaaS app with 6 real backend-connected pages (`Overview`, `Data Pipeline`, `Data Quality`, `Research Workspace`, `Privacy & Governance`, `Settings`). `tsc -b && vite build` clean (2.65s); live Vite `/api` proxy + CORS verified.
- **Streamlit Fallback:** Retained untouched at `src/clinical_platform/dashboard/app.py`.

## Key Commands
```bash
cd /home/rohit-yadav/mini-clinical-data-platform
.venv/bin/clinical-pipeline --input-dir data/coherent-clinical-data-csv
.venv/bin/uvicorn clinical_platform.api.app:app --host 127.0.0.1 --port 8000
cd frontend && npm run dev
.venv/bin/pytest -v
```
