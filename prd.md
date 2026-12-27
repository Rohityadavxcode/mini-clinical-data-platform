# Product Requirements Document (PRD) — CLINIQ DATA

## 1. Product Overview
**Product Name:** CLINIQ DATA (Mini Clinical Data Platform)  
**Tagline:** Privacy-First Clinical Research Platform  
**Context:** Dumroo Hackathon 2026 — Problem 3 (Healthcare)

Researchers need a trustworthy, reusable way to turn raw multi-file synthetic clinical CSVs into a clean, pseudonymized analytical store and query aggregate patient counts without exposing patient identity.

## 2. Target Users
- **Clinical Researchers:** Ask approved cohort questions, understand inclusion criteria, inspect caveats, and never view row-level PII.
- **Data Engineers:** Run the pipeline against any compatible input folder, monitor execution status, and audit data-quality rejections.
- **Privacy / Governance Reviewers:** Confirm pseudonymization, small-cell suppression (`< 10`), audit logs, and disclosure-risk controls.

## 3. Functional Requirements
1. **Reusable Ingestion:** Accept any folder containing `patients.csv`, `conditions.csv`, `medications.csv`, and `observations.csv`; fail loudly on missing, empty, or malformed-header files.
2. **Normalization & Quality Auditing:**
   - Standardize mixed dates/timestamps to literal calendar `YYYY-MM-DD`.
   - Normalize generic drug names via explicit RxNorm mappings (never guess unmapped codes).
   - Enforce `%` unit for HbA1c (`4548-4`); reject unsupported units explicitly.
   - Deduplicate exact duplicate rows, validate foreign keys (`PATIENT -> patients.Id`), reject inverted/impossible dates, and record every rejection with source filename, row number, and reason.
3. **Privacy Protection:**
   - Replace `PATIENT`, `ENCOUNTER`, and `PAYER` IDs with stable keyed HMAC-SHA256 pseudonymous tokens loaded from `PSEUDONYM_HMAC_SECRET`.
   - Drop all 16 direct/location identifier columns from Gold.
   - Support optional per-patient deterministic date shifting (`--enable-date-shift`) with exact answer invariance.
4. **Aggregate Research Query API:**
   - Answer the primary question: *distinct patients aged >= 18 at first metformin START date, with Diabetes (SNOMED `44054006` / `"Diabetes"`), and at least one HbA1c `> 5.7%` strictly after first metformin date.*
   - Expose approved parameterized templates only (no arbitrary SQL).
   - Suppress counts `< 10` server-side as `<10`.
   - Audit every query without recording PII.
5. **Frontend Dashboard (`CLINIQ DATA`):**
   - Responsive React + TypeScript SaaS interface with collapsible sidebar and mobile drawer.
   - Pages: Overview, Data Pipeline, Data Quality, Research Workspace, Privacy & Governance, Settings.
   - Strictly backend-derived statistics (zero hardcoded counts or fake progress).

## 4. Non-Functional Requirements
- Process ~1.89M rows locally in seconds (achieved: **13.35s** with date shifting).
- Accessible (keyboard nav, focus rings, semantic HTML, `prefers-reduced-motion`).
- Strict repository hygiene: never commit datasets, secrets, `.env`, or generated sensitive artifacts.

## 5. Out of Scope (Current Version)
- User authentication/SSO/RBAC (explicitly flagged via `auth_implemented: false`).
- Vector DB / RAG AI Assistant (intentionally omitted until needed; core platform works standalone).
- Automated complementary suppression / differential privacy noise engine (documented in `docs/PRIVACY.md` and `Privacy & Governance` UI).
