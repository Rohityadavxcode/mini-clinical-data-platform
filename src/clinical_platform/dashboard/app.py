from __future__ import annotations

import os
from typing import Any

import httpx
import pandas as pd
import streamlit as st

API_BASE_URL = os.getenv("API_BASE_URL", "http://127.0.0.1:8000").rstrip("/")

st.set_page_config(
    page_title="Mini Clinical Data Platform",
    page_icon="🏥",
    layout="wide",
    initial_sidebar_state="expanded",
)

# Clean light healthcare analytics styling with subtle blue accents.
st.markdown(
    """
    <style>
    .stApp { background-color: #f8fafc; color: #0f172a; }
    section[data-testid="stSidebar"] { background-color: #ffffff; border-right: 1px solid #e2e8f0; }
    div[data-testid="stMetric"] {
        background-color: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        padding: 14px 16px;
    }
    div[data-testid="stMetricLabel"] { color: #475569; font-weight: 500; }
    div[data-testid="stMetricValue"] { color: #0f172a; }
    h1, h2, h3 { color: #0f172a; letter-spacing: -0.01em; }
    .accent-bar {
        border-left: 4px solid #1d4ed8;
        background: #eff6ff;
        padding: 12px 16px;
        border-radius: 0 6px 6px 0;
        color: #1e3a8a;
        margin-bottom: 16px;
    }
    </style>
    """,
    unsafe_allow_html=True,
)


def api_get(path: str, params: dict[str, Any] | None = None) -> tuple[dict[str, Any] | None, str | None]:
    try:
        resp = httpx.get(f"{API_BASE_URL}{path}", params=params, timeout=15.0)
        if resp.status_code >= 400:
            detail = resp.json().get("detail", resp.text) if resp.headers.get("content-type", "").startswith("application/json") else resp.text
            return None, f"{resp.status_code}: {detail}"
        return resp.json(), None
    except httpx.HTTPError as exc:
        return None, f"API unreachable at {API_BASE_URL} ({exc})"


def api_post(path: str, payload: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    try:
        resp = httpx.post(f"{API_BASE_URL}{path}", json=payload, timeout=30.0)
        if resp.status_code >= 400:
            detail = resp.json().get("detail", resp.text) if resp.headers.get("content-type", "").startswith("application/json") else resp.text
            return None, f"{resp.status_code}: {detail}"
        return resp.json(), None
    except httpx.HTTPError as exc:
        return None, f"API unreachable at {API_BASE_URL} ({exc})"


def render_sidebar() -> str:
    with st.sidebar:
        st.markdown("### Clinical Data Platform")
        st.caption("Dumroo Hackathon 2026 · Aggregate Research Only")
        st.divider()
        page = st.radio(
            "Navigation",
            [
                "Overview",
                "Data Sources",
                "Pipeline Monitor",
                "Data Quality",
                "Research Queries",
                "Privacy & Security",
                "Documentation",
            ],
            label_visibility="collapsed",
        )
        st.divider()
        health, err = api_get("/api/health")
        if err:
            st.error("API Offline")
        elif health and health.get("gold_db_ready"):
            st.success("API Online · Gold Ready")
            st.caption(f"Suppression threshold: < {health.get('min_cohort_size', 10)}")
        else:
            st.warning("API Online · No Gold DB yet")
        return page


def page_overview() -> None:
    st.title("Overview")
    st.caption("Live status pulled from the backend API and latest Medallion ETL run.")

    status_data, s_err = api_get("/api/pipeline/status")
    quality_data, q_err = api_get("/api/quality/summary")

    if s_err:
        st.error(s_err)
        return

    latest_status = (status_data or {}).get("latest", {})
    gold_db = (status_data or {}).get("gold_database", {})
    latest_quality = (quality_data or {}).get("latest") if not q_err else None
    totals = latest_quality.get("totals", {}) if latest_quality else {}

    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Input Files", "4" if latest_quality else "—")
    c2.metric("Total Source Records", f"{totals['input_rows']:,}" if "input_rows" in totals else "—")
    c3.metric("Accepted Records", f"{totals['accepted_rows']:,}" if "accepted_rows" in totals else "—")
    c4.metric("Rejected Records", f"{totals['rejected_rows']:,}" if "rejected_rows" in totals else "—")

    c5, c6, c7, c8 = st.columns(4)
    c5.metric("Pipeline Status", str(latest_status.get("status", "idle")).upper())
    c6.metric("Last Run Completed", (latest_status.get("completed_at") or "—")[:19].replace("T", " "))
    pq = latest_quality.get("primary_query") if latest_quality else None
    c7.metric("Primary Research Cohort", pq["display_count"] if pq else "—")
    date_shift_label = "Enabled" if (latest_quality and latest_quality.get("date_shift_enabled")) else ("Off" if latest_quality else "—")
    c8.metric("Date Shifting", date_shift_label)

    if not latest_quality:
        st.info("No completed pipeline run found yet. Run the CLI or trigger a run from **Pipeline Monitor**.")
        return

    st.subheader("Gold Layer Summary")
    tables = gold_db.get("tables", {})
    if tables:
        df = pd.DataFrame([{"Table": k, "Gold Rows": v} for k, v in tables.items()])
        st.dataframe(df, use_container_width=True, hide_index=True)

    st.markdown(
        f"""
        <div class="accent-bar">
            <strong>Primary Question:</strong> Patients aged ≥ 18 at first metformin date, with Diabetes
            (SNOMED 44054006), and at least one HbA1c &gt; 5.7% (LOINC 4548-4) strictly after first metformin date:
            <strong>{pq['display_count']}</strong> patients
            (suppression threshold: &lt; {pq['suppression_threshold']}).
        </div>
        """,
        unsafe_allow_html=True,
    )


def page_data_sources() -> None:
    st.title("Data Sources")
    st.caption("Validation status of the four expected CSV tables. No patient identifiers are shown.")

    quality_data, err = api_get("/api/quality/summary")
    if err:
        st.info("No ingestion results available yet. Run the pipeline first.")
        return

    tables = quality_data["latest"].get("tables", {})
    rows = []
    for name in ("patients", "conditions", "medications", "observations"):
        t = tables.get(name, {})
        rows.append(
            {
                "Source File": f"{name}.csv",
                "Input Rows": t.get("input_rows", 0),
                "Accepted": t.get("accepted_rows", 0),
                "Rejected": t.get("rejected_rows", 0),
                "Acceptance Rate (%)": round(
                    (t.get("accepted_rows", 0) / t["input_rows"] * 100), 2
                )
                if t.get("input_rows")
                else 0.0,
                "Blank Cells Found": sum(t.get("null_counts", {}).values()),
            }
        )
    st.dataframe(pd.DataFrame(rows), use_container_width=True, hide_index=True)

    st.subheader("Per-Table Missing Value Counts (Bronze)")
    for name in ("patients", "conditions", "medications", "observations"):
        nulls = tables.get(name, {}).get("null_counts", {})
        with st.expander(f"{name}.csv — {len(nulls)} column(s) with blanks"):
            if not nulls:
                st.write("No blank values detected.")
            else:
                st.dataframe(
                    pd.DataFrame([{"Column": k, "Blank Count": v} for k, v in nulls.items()]),
                    use_container_width=True,
                    hide_index=True,
                )


def page_pipeline_monitor() -> None:
    st.title("Pipeline Monitor")
    st.caption("Trigger a Medallion ETL run against any compatible input folder and inspect live status.")

    status_data, err = api_get("/api/pipeline/status")
    if err:
        st.error(err)
        return

    latest = status_data.get("latest", {})
    st.subheader("Current / Latest Execution")
    c1, c2, c3 = st.columns(3)
    c1.metric("Status", str(latest.get("status", "idle")).upper())
    c2.metric("Stage", latest.get("stage", "not_run"))
    c3.metric("Progress", f"{latest.get('progress_pct', 0)}%")
    st.progress(min(max(int(latest.get("progress_pct", 0)), 0), 100))

    st.write(
        f"**Run ID:** `{latest.get('run_id', '—')}`  |  "
        f"**Started:** `{latest.get('started_at') or '—'}`  |  "
        f"**Completed:** `{latest.get('completed_at') or '—'}`"
    )
    if latest.get("message"):
        st.caption(latest["message"])
    if latest.get("error"):
        st.error(f"Error: {latest['error']}")

    if st.button("Refresh status"):
        st.rerun()

    st.divider()
    st.subheader("Run Pipeline")
    with st.form("run_pipeline_form"):
        input_dir = st.text_input(
            "Source CSV Folder Path",
            placeholder="/path/to/coherent-clinical-data-csv",
        )
        enable_shift = st.checkbox("Enable deterministic per-patient date shifting (bonus)")
        max_days = st.number_input("Max absolute shift days", min_value=0, max_value=3650, value=180)
        submitted = st.form_submit_button("Start Pipeline Run", type="primary")
        if submitted:
            if not input_dir.strip():
                st.warning("Enter an input folder path containing all four CSV files.")
            else:
                res, run_err = api_post(
                    "/api/pipeline/run",
                    {
                        "input_dir": input_dir.strip(),
                        "enable_date_shift": enable_shift,
                        "date_shift_max_days": int(max_days),
                    },
                )
                if run_err:
                    st.error(run_err)
                else:
                    st.success(res.get("message", "Pipeline started."))

    st.divider()
    st.subheader("Recent Pipeline Runs")
    history = status_data.get("history", [])
    if not history:
        st.write("No runs recorded yet.")
    else:
        rows = []
        for h in history:
            t = h.get("totals") or {}
            rows.append(
                {
                    "Run ID": h.get("run_id"),
                    "Status": h.get("status"),
                    "Folder": h.get("input_dir_name"),
                    "Date Shift": h.get("date_shift_enabled", False),
                    "Accepted": t.get("accepted_rows"),
                    "Rejected": t.get("rejected_rows"),
                    "Primary Cohort": h.get("primary_count_display"),
                    "Started": (h.get("started_at") or "")[:19].replace("T", " "),
                }
            )
        st.dataframe(pd.DataFrame(rows), use_container_width=True, hide_index=True)


def page_data_quality() -> None:
    st.title("Data Quality")
    st.caption("Normalization statistics, rejection reasons, and run-over-run quality metrics.")

    quality_data, err = api_get("/api/quality/summary")
    if err:
        st.info("No quality summary available yet. Run the pipeline first.")
        return

    latest = quality_data["latest"]
    totals = latest["totals"]

    c1, c2, c3, c4, c5 = st.columns(5)
    c1.metric("Duplicate Rows", f"{totals['duplicate_rows']:,}")
    c2.metric("Invalid Dates", f"{totals['invalid_dates']:,}")
    c3.metric("Inverted Dates", f"{totals['inverted_dates']:,}")
    c4.metric("Unknown Patients", f"{totals['unknown_patients']:,}")
    c5.metric("Unsupported Units", f"{totals['unsupported_units']:,}")

    st.subheader("Rejections by Table and Reason")
    rej_rows = []
    for tname, tdata in latest["tables"].items():
        for reason, cnt in tdata.get("rejections_by_reason", {}).items():
            rej_rows.append({"Table": tname, "Reason": reason, "Rejected Rows": cnt})
    if rej_rows:
        df_rej = pd.DataFrame(rej_rows)
        st.dataframe(df_rej, use_container_width=True, hide_index=True)
        st.bar_chart(df_rej.groupby("Reason")["Rejected Rows"].sum())
    else:
        st.success("Zero rows rejected in this run.")

    st.subheader("Drug Normalization Statistics")
    med_norm = latest["tables"].get("medications", {}).get("drug_normalization", {})
    if med_norm:
        st.dataframe(
            pd.DataFrame([{"Mapping Method": k, "Rows": v} for k, v in med_norm.items()]),
            use_container_width=True,
            hide_index=True,
        )

    obs_stats = latest["tables"].get("observations", {})
    st.subheader("HbA1c (LOINC 4548-4) Validation Summary")
    oc1, oc2, oc3, oc4 = st.columns(4)
    oc1.metric("Accepted HbA1c Rows", f"{obs_stats.get('hba1c_accepted_rows', 0):,}")
    oc2.metric("Accepted Unit", obs_stats.get("hba1c_unit", "%"))
    oc3.metric("Min Value", f"{obs_stats['hba1c_min']:.2f}" if obs_stats.get("hba1c_min") is not None else "—")
    oc4.metric("Max Value", f"{obs_stats['hba1c_max']:.2f}" if obs_stats.get("hba1c_max") is not None else "—")

    trends = quality_data.get("trends", [])
    if len(trends) >= 2:
        st.subheader("Quality Trends Across Runs")
        t_df = pd.DataFrame(
            [
                {
                    "Run": t["run_id"],
                    "Accepted": t["totals"]["accepted_rows"],
                    "Rejected": t["totals"]["rejected_rows"],
                }
                for t in trends
            ]
        ).set_index("Run")
        st.line_chart(t_df)


def page_research_queries() -> None:
    st.title("Research Queries")
    st.caption("Approved parameterized templates only. Arbitrary SQL and row-level records are blocked.")

    primary, p_err = api_get("/api/research/metformin-hba1c")
    st.subheader("Primary Hackathon Research Question")
    if p_err:
        st.info(p_err)
    else:
        st.markdown(
            """
            <div class="accent-bar">
                How many patients aged ≥ 18 when they started metformin, with type 2 diabetes
                (SNOMED 44054006 / "Diabetes"), had at least one HbA1c above 5.7% (LOINC 4548-4, %)
                on a calendar date strictly later than their first metformin date?
            </div>
            """,
            unsafe_allow_html=True,
        )
        c1, c2 = st.columns([1, 2])
        c1.metric("Qualifying Patients", primary["display_count"])
        funnel = primary.get("funnel", {})
        if funnel:
            f_rows = [
                {"Cohort Step": "Total valid patients", "Patients": funnel["total_patients"]["display_count"]},
                {"Cohort Step": "Diabetes (SNOMED 44054006)", "Patients": funnel["diabetes_44054006"]["display_count"]},
                {"Cohort Step": "Any metformin prescription", "Patients": funnel["metformin_any"]["display_count"]},
                {"Cohort Step": "Adult (≥18) + Diabetes + Metformin", "Patients": funnel["adult_diabetes_and_metformin"]["display_count"]},
                {"Cohort Step": "HbA1c > 5.7% strictly after first metformin", "Patients": funnel["qualifying_post_metformin_hba1c_gt_5_7"]["display_count"]},
            ]
            c2.dataframe(pd.DataFrame(f_rows), use_container_width=True, hide_index=True)

        with st.expander("Applied Clinical Rules & Caveats"):
            st.json(primary.get("rules", {}))
            st.caption(
                "Caveats: counts are distinct patients; calendar dates are used literally as written in source files; "
                "rows rejected during normalization (duplicates, inverted dates, unsupported HbA1c units) are excluded; "
                "counts below the suppression threshold are masked."
            )

    st.divider()
    st.subheader("Approved Aggregate Query Runner")
    tmpl_data, t_err = api_get("/api/research/templates")
    if t_err:
        st.error(t_err)
        return

    templates = [t for t in tmpl_data["templates"] if t["template_id"] != "metformin_hba1c"]
    labels = {t["template_id"]: t["title"] for t in templates}
    selected = st.selectbox("Select approved template", options=list(labels.keys()), format_func=lambda k: labels[k])

    params: dict[str, Any] = {}
    with st.form("query_runner_form"):
        if selected == "count_by_condition":
            params["code"] = st.text_input("SNOMED Code", value="44054006")
        elif selected == "count_by_generic_drug":
            params["generic_name"] = st.text_input("Generic Drug Name", value="metformin")
        elif selected == "count_by_lab_threshold":
            params["loinc_code"] = st.text_input("LOINC Code", value="4548-4")
            params["unit"] = st.text_input("Unit", value="%")
            params["min_value"] = st.number_input("Strictly greater than value", value=5.7, step=0.1)

        if st.form_submit_button("Execute Aggregate Query", type="primary"):
            res, q_err = api_post("/api/research/query", {"template_id": selected, "parameters": params})
            if q_err:
                st.error(q_err)
            else:
                st.metric("Distinct Patients", res["display_count"])
                if res["suppressed"]:
                    st.warning(f"Suppressed: cohort is smaller than the minimum threshold of {res['suppression_threshold']}.")
                st.caption(f"Query ID: `{res['query_id']}` · Executed at `{res['executed_at']}`")

    st.subheader("Recent Query Audit Log")
    hist, h_err = api_get("/api/research/query-history", params={"limit": 20})
    if not h_err and hist and hist.get("items"):
        st.dataframe(pd.DataFrame(hist["items"]), use_container_width=True, hide_index=True)
    else:
        st.caption("No queries logged yet.")


def page_privacy() -> None:
    st.title("Privacy & Security")
    st.markdown(
        """
        ### Controls Implemented
        - **Keyed HMAC-SHA256 Pseudonymization:** Patient, encounter, and payer IDs are replaced using an environment-configured secret (`PSEUDONYM_HMAC_SECRET`). No hardcoded keys exist.
        - **Direct PII Removal:** Names, SSN, driver's license, passport, birthplace, street address, city, county, ZIP, latitude, and longitude are excluded from all Gold Parquet files and the DuckDB database.
        - **Per-Patient Date Shifting (Optional Bonus):** Domain-separated HMAC computes a single integer day shift per patient across all four tables, preserving age-at-event and date-order calculations exactly.
        - **Minimum Cohort Threshold (< 10):** Enforced **server-side** in the query layer and API. Counts below 10 return `count: null` and `display_count: "<10"`.
        - **Template-Only Query API:** Arbitrary SQL execution is disallowed. Only approved parameterized DuckDB templates are exposed.
        - **Audit Logging:** Every research query is recorded in `query_audit.jsonl` with query ID, template, sanitized parameters, timestamp, and suppression flag (zero PII).
        - **Rejection Privacy:** Rejection ledgers record source filename, row number, rejection reason, and offending non-PII detail only (never names or addresses).

        ### Multiple-Query Inference Protection (Documented Design)
        Pseudonymization alone does **not** prevent re-identification through repeated overlapping queries (differencing attacks), such as:
        - `count(condition=X)` = 25
        - `count(condition=X AND age>=65)` = 24 → infers 1 patient under 65.

        Production mitigations beyond single-query suppression (`< 10`):
        1. **Complementary Suppression:** Track released cells and suppress paired margins that reveal a small complement.
        2. **Query Budgeting & Rate Limiting:** Cap queries per researcher/session using differential-privacy noise accounting (`ε`).
        3. **Minimum Cohort-Size Delta:** Reject new queries whose filter overlaps > 95% with a previously answered cohort for the same actor.
        4. **Authentication & RBAC:** This hackathon prototype does **not** implement user login/authentication; production deployments require SSO, role-based access control, and TLS.
        """
    )


def page_documentation() -> None:
    st.title("Documentation")
    st.markdown(
        """
        ### Architecture
        `Source CSVs → Ingestion (Bronze Parquet) → Normalization & Rejections (Silver Parquet) → Privacy / HMAC-SHA256 → Gold Parquet & DuckDB → FastAPI → Streamlit Dashboard`

        ### Exact Research Rules
        - **Type 2 Diabetes:** `conditions.CODE = '44054006'` AND `DESCRIPTION = 'Diabetes'` on any date.
        - **First Metformin Date:** Earliest `START` calendar date across rows normalized to generic `metformin`.
        - **Adult Age Rule:** Exact calendar age `>= 18` on the first metformin date (birthday- and leap-year-safe).
        - **HbA1c Rule:** `observations.CODE = '4548-4'`, unit `%`, numeric value strictly `> 5.7`, on a calendar date strictly later (`>`) than the first metformin date.
        - **Calendar Dates:** Literal `YYYY-MM-DD` extracted as written in source files (no timezone conversion).
        - **Deduplication:** Exact duplicate rows are rejected to the audit ledger keeping the earliest source row number.

        ### Project Documentation Files
        - `README.md` — setup, CLI usage, API & dashboard startup, testing.
        - `NEURO.md` — permanent engineering memory and continuation state.
        - `docs/ARCHITECTURE.md` — architecture and data-flow diagram.
        - `docs/DATA_DICTIONARY.md` — verified source columns and normalization rules.
        - `docs/PRIVACY.md` — pseudonymization, suppression, and differencing-attack defenses.
        - `docs/AI_USAGE_LOG.md` — AI decisions, corrections, and verification log.
        """
    )


def main() -> None:
    page = render_sidebar()
    if page == "Overview":
        page_overview()
    elif page == "Data Sources":
        page_data_sources()
    elif page == "Pipeline Monitor":
        page_pipeline_monitor()
    elif page == "Data Quality":
        page_data_quality()
    elif page == "Research Queries":
        page_research_queries()
    elif page == "Privacy & Security":
        page_privacy()
    else:
        page_documentation()


if __name__ == "__main__":
    main()
