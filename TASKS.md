# Tasks — CLINIQ DATA

## Completed
- [x] Inspect workspace, read hackathon PDF, download & profile real `coherent-clinical-data-csv` dataset
- [x] Implement reusable Medallion ETL pipeline (`Bronze -> Silver -> Privacy -> Gold -> DuckDB`)
- [x] Optimize `gold.py` with PyArrow bulk registration (82s -> **13.35s**)
- [x] Implement deterministic cohort SQL + approved templates + server-side `<10` suppression + audit log
- [x] Verify optional per-patient date-shifting bonus (`plain=66 == shifted=66`)
- [x] Verify `pytest -v` (8/8 passing) and zero raw patient ID leakage
- [x] Add minimal env-configurable `CORSMiddleware` to FastAPI
- [x] Build **CLINIQ DATA** React 19 + TypeScript + Vite 6 frontend (6 pages, design tokens, Recharts, Framer Motion, responsive shell)
- [x] Verify `tsc -b && vite build`, live Vite `/api` proxy, and CORS preflight
- [x] Create `prd.md`, `architecture.md`, `rule.md`, `phases.md`, `design.md`, `memory.md`, `CHANGELOG.md`, `TASKS.md`, and update `README.md` & `NEURO.md`

## Pending / Optional
- [ ] Run interactive browser visual walkthrough (desktop + mobile viewport screenshots, verify zero browser console errors)
- [ ] Record hackathon demo video showing research question (`66`) and bad-input tests
- [ ] Optional: add docs-only RAG AI Assistant page backed by `docs/*.md` (no patient rows, no LLM-generated SQL)
- [ ] Optional: expand `RXNORM_GENERIC_MAP` to cover remaining `8,053` unmapped medication rows (`2.17%`)
- [ ] Production only: add authentication/SSO/RBAC and complementary suppression/differential-privacy budgeting
