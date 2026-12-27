# Changelog

## [0.3.0] - 2026-12-27
### Added
- **Local Docs-Only RAG Engine (`src/clinical_platform/rag/assistant.py`):**
  - BM25 retrieval + domain synonym expansion strictly over 12 project markdown docs (66 chunks). Never indexes patient records or generates arbitrary SQL.
  - Automatically routes numeric cohort questions to approved DuckDB SQL templates with server-side `<10` suppression.
  - Added `GET /api/assistant/status` and `POST /api/assistant/ask`.
- **AI Assistant Page (`frontend/src/pages/Assistant.tsx`):** Clean chat UI with citations, live inline SQL result card, copy button, suggested questions, sidebar & `⌘K` Command Palette integration.
- **One-Click Automation & Admin Tools:**
  - Added `scripts/start.sh` (auto `.env` secret generation, auto-ETL if Gold DB missing, launches backend + frontend together) and `scripts/healthcheck.sh`.
  - Added `GET /api/admin/overview`, `POST /api/pipeline/quick-run`, and `GET /api/admin/export-report` (non-PII JSON bundle).
  - Upgraded `Settings.tsx` into Settings & Admin Automation with live diagnostics, one-click quick re-run, and one-click report export.
  - Added quick-action buttons on `Overview.tsx`.
- **UI/UX Enhancements (`v0.2.1`):** `Ctrl+K` Command Palette, dark executive hero cohort card, animated interactive funnel, live query presets (incl. `<10` suppression test), clickable KPI links, copyable Run ID, and non-PII CSV export.

### Verified
- `.venv/bin/pytest -v`: **9 passed** (3.58s).
- `cd frontend && npm run build`: clean (3.67s).
- `./scripts/healthcheck.sh` and live proxied RAG query (`66`, `64.5 ms`, `patient_records_indexed: false`).

## [0.2.0] - 2026-12-27
### Added
- **CLINIQ DATA React/TypeScript Frontend (`frontend/`):**
  - Clean light healthcare SaaS design system (`tokens.css`) with Inter typography, tabular numbers, collapsible sidebar, mobile drawer, and subtle Framer Motion transitions respecting `prefers-reduced-motion`.
  - Reusable components: `Button`, `IconButton`, `StatusBadge`, `Tooltip`, `StatCard`, `ChartCard`, `SearchBar`, `FilterDropdown`, `DataTable`, `Pagination`, `EmptyState`, `ErrorState`, `LoadingSkeleton`, `ConfirmationDialog`, `ToastProvider`, `CountUp`.
  - Six backend-connected pages: `Overview`, `Data Pipeline` (7-stage workflow + run trigger), `Data Quality` (filterable rejection ledger + drug/HbA1c/null charts), `Research Workspace` (exact question + funnel + approved template runner + audit history), `Privacy & Governance`, and `Settings`.
  - Typed API services (`frontend/src/services/`) and Vite `/api` proxy configuration.
- **Minimal CORS Middleware:** Added env-configurable `CORSMiddleware` to `src/clinical_platform/api/app.py` (defaulting to `localhost:5173` / `127.0.0.1:5173`).
- **Root Engineering Docs:** Added `prd.md`, `architecture.md`, `rule.md`, `phases.md`, `design.md`, `memory.md`, `TASKS.md`, and `CHANGELOG.md`.

### Verified
- `cd frontend && npm run build`: `tsc -b && vite build` clean (2.65s, zero TS errors).
- `.venv/bin/pytest -v`: 8 passed (1.80s).
- Full-stack integration check: Vite dev HTML `200`, `/api/quality/summary` proxied `1,891,032` rows, `/api/research/metformin-hba1c` returned `66`, CORS preflight allowed `http://localhost:5173`.

## [0.1.0] - 2026-12-27
### Added
- Reusable Medallion ETL pipeline (`ingest`, `normalize`, `privacy`, `gold`, `run`) with PyArrow bulk map registration (**13.35s** full 1.89M-row run).
- Keyed HMAC-SHA256 pseudonymization (`pid_`, `enc_`, `pay_`), direct PII removal, and optional deterministic per-patient date shifting.
- FastAPI aggregate query API with approved parameterized SQL templates, server-side `<10` suppression, audit log, and `fcntl.flock` concurrency guard.
- Streamlit fallback dashboard (`src/clinical_platform/dashboard/app.py`).
- Automated `pytest` suite covering all 18 core/boundary/bad-input/privacy scenarios.
- `README.md`, `NEURO.md`, and `docs/*.md`.
