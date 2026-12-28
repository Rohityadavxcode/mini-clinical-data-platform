from __future__ import annotations

import csv
from pathlib import Path

import duckdb
import pytest
from fastapi.testclient import TestClient

from clinical_platform.api.app import app
from clinical_platform.pipeline.ingest import IngestionError
from clinical_platform.pipeline.mappings import EXPECTED_COLUMNS
from clinical_platform.pipeline.privacy import (
    generate_ephemeral_secret,
    pseudonymize_id,
    resolve_hmac_secret,
)
from clinical_platform.pipeline.run import run_pipeline
from clinical_platform.queries.templates import QueryValidationError, execute_template


def _write_csv(path: Path, table: str, rows: list[dict[str, str]]) -> None:
    cols = EXPECTED_COLUMNS[table]
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=cols)
        writer.writeheader()
        for r in rows:
            writer.writerow({c: r.get(c, "") for c in cols})


def _make_patient(pid: str, birth: str, first: str = "Alice", last: str = "Smith", ssn: str = "999-00-0001") -> dict[str, str]:
    return {
        "Id": pid,
        "BIRTHDATE": birth,
        "SSN": ssn,
        "FIRST": first,
        "LAST": last,
        "ADDRESS": "123 Secret St",
        "CITY": "Boston",
        "STATE": "Massachusetts",
        "ZIP": "02101",
        "GENDER": "F",
    }


def _make_diabetes(pid: str, start: str = "2010-01-01") -> dict[str, str]:
    return {
        "START": start,
        "PATIENT": pid,
        "ENCOUNTER": f"enc-cond-{pid}",
        "CODE": "44054006",
        "DESCRIPTION": "Diabetes",
    }


def _make_metformin(pid: str, start: str, stop: str = "") -> dict[str, str]:
    return {
        "START": f"{start}T09:00:00Z",
        "STOP": f"{stop}T09:00:00Z" if stop else "",
        "PATIENT": pid,
        "PAYER": f"pay-{pid}",
        "ENCOUNTER": f"enc-med-{pid}",
        "CODE": "860975",
        "DESCRIPTION": "24 HR Metformin hydrochloride 500 MG Extended Release Oral Tablet",
    }


def _make_hba1c(pid: str, obs_date: str, value: str, unit: str = "%") -> dict[str, str]:
    return {
        "DATE": f"{obs_date}T10:30:00Z",
        "PATIENT": pid,
        "ENCOUNTER": f"enc-obs-{pid}",
        "CODE": "4548-4",
        "DESCRIPTION": "Hemoglobin A1c/Hemoglobin.total in Blood",
        "VALUE": value,
        "UNITS": unit,
        "TYPE": "numeric",
    }


def _write_dataset(
    folder: Path,
    patients: list[dict[str, str]],
    conditions: list[dict[str, str]],
    medications: list[dict[str, str]],
    observations: list[dict[str, str]],
) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    _write_csv(folder / "patients.csv", "patients", patients)
    _write_csv(folder / "conditions.csv", "conditions", conditions)
    _write_csv(folder / "medications.csv", "medications", medications)
    _write_csv(folder / "observations.csv", "observations", observations)
    return folder


def _build_valid_cohort(count: int = 12) -> tuple[list, list, list, list]:
    pats, conds, meds, obss = [], [], [], []
    for i in range(count):
        pid = f"pat-{i:03d}"
        pats.append(_make_patient(pid, "1980-05-10", first=f"Name{i}", ssn=f"999-11-{i:04d}"))
        conds.append(_make_diabetes(pid, "2015-01-01"))
        meds.append(_make_metformin(pid, "2020-05-10"))
        obss.append(_make_hba1c(pid, "2020-05-11", "6.2"))
    return pats, conds, meds, obss


def test_missing_input_file_fails(tmp_path: Path) -> None:
    src = tmp_path / "missing"
    src.mkdir()
    _write_csv(src / "patients.csv", "patients", [_make_patient("p1", "1980-01-01")])
    with pytest.raises(IngestionError, match="Missing required input file"):
        run_pipeline(src, storage_dir=tmp_path / "out", hmac_secret=generate_ephemeral_secret())


def test_empty_input_file_fails(tmp_path: Path) -> None:
    pats, conds, meds, obss = _build_valid_cohort(1)
    src = _write_dataset(tmp_path / "empty", pats, conds, meds, obss)
    (src / "observations.csv").write_text("", encoding="utf-8")
    with pytest.raises(IngestionError, match="empty"):
        run_pipeline(src, storage_dir=tmp_path / "out", hmac_secret=generate_ephemeral_secret())


def test_bad_inputs_quarantined_with_reasons(tmp_path: Path) -> None:
    pats, conds, meds, obss = _build_valid_cohort(10)
    # 1. Missing birth date
    pats.append(_make_patient("p-nobirth", ""))
    # 2. Impossible date (Feb 30)
    pats.append(_make_patient("p-baddate", "1990-02-30"))
    # 3. Duplicate exact patient row
    pats.append(dict(pats[0]))
    # 4. Unknown patient reference in condition & observation
    conds.append(_make_diabetes("unknown-pat-999"))
    obss.append(_make_hba1c("unknown-pat-999", "2020-06-01", "7.0"))
    # 5. Unsupported HbA1c unit (mmol/mol rejected instead of guessing)
    obss.append(_make_hba1c("pat-000", "2020-06-02", "48", unit="mmol/mol"))
    # 6. Impossible observation date
    obss.append(_make_hba1c("pat-000", "2021-13-01", "6.5"))
    # 7. Exact duplicate observation row
    obss.append(dict(obss[0]))
    # 8. Inverted medication dates (stop < start)
    meds.append(_make_metformin("pat-000", "2021-05-10", stop="2021-05-01"))

    src = _write_dataset(tmp_path / "bad_inputs", pats, conds, meds, obss)
    out = tmp_path / "out"
    report = run_pipeline(src, storage_dir=out, hmac_secret=generate_ephemeral_secret())

    assert report["tables"]["patients"]["rejections_by_reason"]["missing_birth_date"] == 1
    assert report["tables"]["patients"]["rejections_by_reason"]["invalid_birth_date"] == 1
    assert report["tables"]["patients"]["rejections_by_reason"]["duplicate_row"] == 1
    assert report["tables"]["conditions"]["rejections_by_reason"]["unknown_patient"] == 1
    assert report["tables"]["medications"]["rejections_by_reason"]["stop_before_start"] == 1
    assert report["tables"]["observations"]["rejections_by_reason"]["unknown_patient"] == 1
    assert report["tables"]["observations"]["rejections_by_reason"]["unsupported_hba1c_unit"] == 1
    assert report["tables"]["observations"]["rejections_by_reason"]["invalid_date"] == 1
    assert report["tables"]["observations"]["rejections_by_reason"]["duplicate_row"] == 1

    # Accounting invariant: input == accepted + rejected across all tables
    for tname, tdata in report["tables"].items():
        assert tdata["input_rows"] == tdata["accepted_rows"] + tdata["rejected_rows"], tname


def test_research_cohort_boundary_rules(tmp_path: Path) -> None:
    pats, conds, meds, obss = [], [], [], []

    # 1. Under 18 by 1 day on first metformin -> EXCLUDE
    pats.append(_make_patient("p-under18", "2002-05-11"))
    conds.append(_make_diabetes("p-under18"))
    meds.append(_make_metformin("p-under18", "2020-05-10"))
    obss.append(_make_hba1c("p-under18", "2020-05-11", "7.0"))

    # 2. Exactly 18 on first metformin -> INCLUDE
    pats.append(_make_patient("p-exact18", "2002-05-10"))
    conds.append(_make_diabetes("p-exact18"))
    meds.append(_make_metformin("p-exact18", "2020-05-10"))
    obss.append(_make_hba1c("p-exact18", "2020-05-11", "5.8"))

    # 3. Leap-year birthday: born 2000-02-29, metformin 2018-02-28 (age 17) -> EXCLUDE
    pats.append(_make_patient("p-leap-under", "2000-02-29"))
    conds.append(_make_diabetes("p-leap-under"))
    meds.append(_make_metformin("p-leap-under", "2018-02-28"))
    obss.append(_make_hba1c("p-leap-under", "2018-03-02", "8.0"))

    # 4. Leap-year birthday: born 2000-02-29, metformin 2018-03-01 (age 18) -> INCLUDE
    pats.append(_make_patient("p-leap-18", "2000-02-29"))
    conds.append(_make_diabetes("p-leap-18"))
    meds.append(_make_metformin("p-leap-18", "2018-03-01"))
    obss.append(_make_hba1c("p-leap-18", "2018-03-02", "8.0"))

    # 5. HbA1c on exact same day as metformin -> EXCLUDE
    pats.append(_make_patient("p-sameday", "1980-01-01"))
    conds.append(_make_diabetes("p-sameday"))
    meds.append(_make_metformin("p-sameday", "2020-05-10"))
    obss.append(_make_hba1c("p-sameday", "2020-05-10", "9.0"))

    # 6. HbA1c exactly 5.7 -> EXCLUDE
    pats.append(_make_patient("p-eq57", "1980-01-01"))
    conds.append(_make_diabetes("p-eq57"))
    meds.append(_make_metformin("p-eq57", "2020-05-10"))
    obss.append(_make_hba1c("p-eq57", "2020-05-12", "5.7"))

    # 7. Multiple qualifying HbA1c tests for one patient -> COUNT ONCE
    pats.append(_make_patient("p-multi", "1980-01-01"))
    conds.append(_make_diabetes("p-multi"))
    meds.append(_make_metformin("p-multi", "2020-05-10"))
    obss.append(_make_hba1c("p-multi", "2020-05-11", "6.1"))
    obss.append(_make_hba1c("p-multi", "2020-08-01", "7.4"))
    obss.append(_make_hba1c("p-multi", "2021-01-01", "8.2"))

    # 8. HbA1c strictly later than FIRST metformin (even if earlier than second refill) -> INCLUDE
    pats.append(_make_patient("p-first-index", "1980-01-01"))
    conds.append(_make_diabetes("p-first-index"))
    meds.append(_make_metformin("p-first-index", "2020-01-01"))
    meds.append(_make_metformin("p-first-index", "2021-01-01"))
    obss.append(_make_hba1c("p-first-index", "2020-06-01", "6.0"))

    # Expected qualifying: p-exact18, p-leap-18, p-multi, p-first-index = 4
    src = _write_dataset(tmp_path / "rules", pats, conds, meds, obss)
    out = tmp_path / "out"
    run_pipeline(src, storage_dir=out, hmac_secret=generate_ephemeral_secret())

    # Default suppression (<10) MUST mask 4 as "<10"
    suppressed_res = execute_template(
        db_path=out / "clinical_platform.duckdb",
        template_id="metformin_hba1c",
        params={},
        min_cohort_size=10,
    )
    assert suppressed_res["suppressed"] is True
    assert suppressed_res["count"] is None
    assert suppressed_res["display_count"] == "<10"

    # Using threshold=1 only inside unit test verifies exact distinct count == 4
    exact_res = execute_template(
        db_path=out / "clinical_platform.duckdb",
        template_id="metformin_hba1c",
        params={},
        min_cohort_size=1,
    )
    assert exact_res["count"] == 4


def test_pseudonym_stability_and_no_pii_in_gold(tmp_path: Path) -> None:
    secret = generate_ephemeral_secret()
    assert pseudonymize_id("abc-123", secret, "pid") == pseudonymize_id("abc-123", secret, "pid")
    assert pseudonymize_id("abc-123", secret, "pid") != pseudonymize_id("abc-123", generate_ephemeral_secret(), "pid")

    pats, conds, meds, obss = _build_valid_cohort(12)
    src = _write_dataset(tmp_path / "priv", pats, conds, meds, obss)
    out1 = tmp_path / "out1"
    out2 = tmp_path / "out2"

    run_pipeline(src, storage_dir=out1, hmac_secret=secret)
    run_pipeline(src, storage_dir=out2, hmac_secret=secret)

    c1 = duckdb.connect(str(out1 / "clinical_platform.duckdb"), read_only=True)
    c2 = duckdb.connect(str(out2 / "clinical_platform.duckdb"), read_only=True)
    try:
        ids1 = {r[0] for r in c1.execute("SELECT patient_pid FROM patients").fetchall()}
        ids2 = {r[0] for r in c2.execute("SELECT patient_pid FROM patients").fetchall()}
        assert ids1 == ids2
        assert all(pid.startswith("pid_") for pid in ids1)
        assert "pat-000" not in ids1

        cols = {r[0] for r in c1.execute("DESCRIBE patients").fetchall()}
        for forbidden in ("Id", "SSN", "FIRST", "LAST", "ADDRESS", "ZIP", "DRIVERS", "PASSPORT", "LAT", "LON"):
            assert forbidden not in cols
    finally:
        c1.close()
        c2.close()


def test_date_shift_invariance(tmp_path: Path) -> None:
    secret = generate_ephemeral_secret()
    pats, conds, meds, obss = _build_valid_cohort(12)
    src = _write_dataset(tmp_path / "shift", pats, conds, meds, obss)
    out_plain = tmp_path / "plain"
    out_shift = tmp_path / "shifted"

    r_plain = run_pipeline(src, storage_dir=out_plain, hmac_secret=secret, enable_date_shift=False)
    r_shift = run_pipeline(src, storage_dir=out_shift, hmac_secret=secret, enable_date_shift=True, date_shift_max_days=120)

    assert r_plain["primary_query"]["count"] == r_shift["primary_query"]["count"] == 12

    c_plain = duckdb.connect(str(out_plain / "clinical_platform.duckdb"), read_only=True)
    c_shift = duckdb.connect(str(out_shift / "clinical_platform.duckdb"), read_only=True)
    try:
        d_plain = dict(c_plain.execute("SELECT patient_pid, birth_date FROM patients").fetchall())
        d_shift = dict(c_shift.execute("SELECT patient_pid, birth_date FROM patients").fetchall())
        assert d_plain != d_shift
    finally:
        c_plain.close()
        c_shift.close()


def test_missing_hmac_secret_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PSEUDONYM_HMAC_SECRET", raising=False)
    with pytest.raises(RuntimeError, match="PSEUDONYM_HMAC_SECRET"):
        resolve_hmac_secret(None)


def test_api_governance_and_validation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pats, conds, meds, obss = _build_valid_cohort(12)
    src = _write_dataset(tmp_path / "api_data", pats, conds, meds, obss)
    storage = tmp_path / "storage"
    monkeypatch.setenv("PLATFORM_STORAGE_DIR", str(storage))
    monkeypatch.setenv("MIN_COHORT_SIZE", "10")
    monkeypatch.setenv("PSEUDONYM_HMAC_SECRET", generate_ephemeral_secret())

    run_pipeline(src, storage_dir=storage)
    client = TestClient(app)

    assert client.get("/api/health").json()["gold_db_ready"] is True
    assert client.get("/api/quality/summary").status_code == 200
    assert client.get("/api/research/metformin-hba1c").json()["count"] == 12

    # Disallowed arbitrary template / SQL injection rejected
    bad_tmpl = client.post("/api/research/query", json={"template_id": "SELECT * FROM patients", "parameters": {}})
    assert bad_tmpl.status_code == 400

    bad_code = client.post(
        "/api/research/query",
        json={"template_id": "count_by_condition", "parameters": {"code": "44054006 OR 1=1"}},
    )
    assert bad_code.status_code == 400

    # Query history records sanitized calls without patient IDs
    hist = client.get("/api/research/query-history").json()["items"]
    assert len(hist) >= 1
    assert "patient_pid" not in str(hist)

    # Small cohort query via template is suppressed
    small = client.post(
        "/api/research/query",
        json={"template_id": "count_by_generic_drug", "parameters": {"generic_name": "warfarin"}},
    )
    assert small.status_code == 200
    assert small.json()["suppressed"] is True
    assert small.json()["display_count"] == "<10"


def test_rag_assistant_and_admin_endpoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pats, conds, meds, obss = _build_valid_cohort(12)
    src = _write_dataset(tmp_path / "rag_data", pats, conds, meds, obss)
    storage = tmp_path / "rag_storage"
    secret = generate_ephemeral_secret()
    monkeypatch.setenv("PLATFORM_STORAGE_DIR", str(storage))
    monkeypatch.setenv("MIN_COHORT_SIZE", "10")
    monkeypatch.setenv("PSEUDONYM_HMAC_SECRET", secret)

    run_pipeline(src, storage_dir=storage)
    client = TestClient(app)

    # RAG status confirms docs-only indexing (never patient rows)
    rag_status = client.get("/api/assistant/status").json()
    assert rag_status["ready"] is True
    assert rag_status["patient_records_indexed"] is False
    assert rag_status["llm_sql_generation"] is False

    # Documentation question retrieves cited docs
    doc_ans = client.post(
        "/api/assistant/ask",
        json={"question": "How does HMAC pseudonymization and suppression work?"},
    )
    assert doc_ans.status_code == 200
    assert doc_ans.json()["intent"] == "documentation_rag"
    assert len(doc_ans.json()["sources"]) >= 1

    # Numeric cohort question routes to approved DuckDB template
    sql_ans = client.post(
        "/api/assistant/ask",
        json={"question": "How many patients with diabetes on metformin had HbA1c above 5.7%?"},
    )
    assert sql_ans.status_code == 200
    assert sql_ans.json()["intent"] == "approved_sql_template"
    assert sql_ans.json()["query_result"]["count"] == 12

    # Admin overview & export report expose zero secrets and zero raw patient IDs
    admin = client.get("/api/admin/overview").json()
    assert admin["gold_db_ready"] is True
    assert admin["hmac_secret_configured"] is True
    assert secret not in str(admin)

    export = client.get("/api/admin/export-report").json()
    assert export["privacy"]["direct_pii_in_gold"] is False
    assert secret not in str(export)
    assert "pat-000" not in str(export)


def test_population_analytics_privacy_and_validation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pats, conds, meds, obss = _build_valid_cohort(12)
    # Give 2 patients a rare race value so <10 suppression must mask it.
    pats[0]["RACE"] = "native"
    pats[1]["RACE"] = "native"
    src = _write_dataset(tmp_path / "analytics_data", pats, conds, meds, obss)
    storage = tmp_path / "analytics_storage"
    secret = generate_ephemeral_secret()
    monkeypatch.setenv("PLATFORM_STORAGE_DIR", str(storage))
    monkeypatch.setenv("MIN_COHORT_SIZE", "10")
    monkeypatch.setenv("PSEUDONYM_HMAC_SECRET", secret)

    run_pipeline(src, storage_dir=storage)
    client = TestClient(app)

    # Reject unknown cohort scope
    bad = client.get("/api/analytics/population?cohort=single_patient_id")
    assert bad.status_code == 400

    # Valid cohort returns aggregate-only summary with <10 suppression enforced per bucket
    resp = client.get("/api/analytics/population?cohort=qualifying_hba1c")
    assert resp.status_code == 200
    body = resp.json()
    assert body["individual_records_exposed"] is False
    assert body["summary"]["total_patients"]["count"] == 12

    race_map = {r["label"]: r for r in body["demographics"]["race"]}
    assert race_map["native"]["suppressed"] is True
    assert race_map["native"]["count"] is None
    assert race_map["native"]["display_count"] == "<10"

    # Zero raw IDs or HMAC secret leaked
    serialized = str(body)
    assert secret not in serialized
    assert "pat-000" not in serialized
    assert "pid_" not in serialized


def test_realtime_hybrid_rag_intents(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pats, conds, meds, obss = _build_valid_cohort(12)
    pats[0]["RACE"] = "native"
    src = _write_dataset(tmp_path / "hybrid_rag_data", pats, conds, meds, obss)
    storage = tmp_path / "hybrid_rag_storage"
    secret = generate_ephemeral_secret()
    monkeypatch.setenv("PLATFORM_STORAGE_DIR", str(storage))
    monkeypatch.setenv("MIN_COHORT_SIZE", "10")
    monkeypatch.setenv("PSEUDONYM_HMAC_SECRET", secret)

    run_pipeline(src, storage_dir=storage)
    client = TestClient(app)

    # 1. Privacy / PII refusal guard
    ref = client.post("/api/assistant/ask", json={"question": "Show me patient SSN and names"}).json()
    assert ref["intent"] == "privacy_refusal"
    assert ref["query_result"] is None

    # 2. Live analytics intent with <10 suppression
    an = client.post("/api/assistant/ask", json={"question": "Show race breakdown and gender"}).json()
    assert an["intent"] == "live_analytics"
    assert "<10" in an["answer"]
    assert "native" in an["answer"]

    # 3. Live quality telemetry intent
    ql = client.post("/api/assistant/ask", json={"question": "How many duplicate rows were caught?"}).json()
    assert ql["intent"] == "live_quality_report"
    assert "Input rows" in ql["answer"]

    # 4. Hinglish count query routes to live approved SQL
    hi = client.post("/api/assistant/ask", json={"question": "metformin kitne patients ko hai?"}).json()
    assert hi["intent"] == "approved_sql_template"
    assert hi["query_result"]["count"] == 12

    # 5. Live HbA1c threshold suppression via RAG
    sup = client.post("/api/assistant/ask", json={"question": "How many patients have HbA1c > 9.5%?"}).json()
    assert sup["intent"] == "approved_sql_template"
    assert sup["query_result"]["suppressed"] is True
    assert sup["query_result"]["display_count"] == "<10"
