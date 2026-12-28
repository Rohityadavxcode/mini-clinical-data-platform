import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import { StatusBadge } from "../common/ui";

interface Scenario {
  id: string;
  label: string;
  tone: "success" | "warning" | "error";
  inputFile: string;
  rawInput: string;
  ruleApplied: string;
  outputTitle: string;
  outputPayload: string;
  outcome: string;
}

const SCENARIOS: Scenario[] = [
  {
    id: "valid",
    label: "Valid Qualifying Patient",
    tone: "success",
    inputFile: "patients.csv + conditions + medications + observations (synthetic)",
    rawInput: `patients.csv:     Id="demo-uuid-1", FIRST="Jane", LAST="Doe", SSN="999-00-0001", BIRTHDATE="2002-05-10"
conditions.csv:   PATIENT="demo-uuid-1", CODE="44054006", DESCRIPTION="Diabetes", START="2019-01-12"
medications.csv:  PATIENT="demo-uuid-1", CODE="860975", DESCRIPTION="24 HR Metformin hydrochloride 500 MG...", START="2020-05-10T09:00:00Z"
observations.csv: PATIENT="demo-uuid-1", CODE="4548-4", VALUE="6.2", UNITS="%", DATE="2020-05-11T10:30:00Z"`,
    ruleApplied:
      "1) Direct PII stripped & Id hashed via keyed HMAC-SHA256. 2) Timestamp converted to literal calendar date YYYY-MM-DD. 3) RxNorm 860975 mapped to generic 'metformin'. 4) Age on 2020-05-10 = 18 (>=18). 5) HbA1c 6.2 > 5.7 on strictly later day (2020-05-11 > 2020-05-10).",
    outputTitle: "Gold Table + Aggregate API Output",
    outputPayload: `Gold patients row:
{ "patient_pid": "pid_a8f31c9e...", "birth_date": "2002-05-10", "gender": "F" }  // NO name, SSN, address, or raw Id

Aggregate API response (GET /api/research/metformin-hba1c):
{ "display_count": "66", "suppressed": false, "suppression_threshold": 10 }  // Distinct patient count on real dataset`,
    outcome: "Accepted into Gold & counted once",
  },
  {
    id: "bad-unit",
    label: "Wrong HbA1c Unit",
    tone: "error",
    inputFile: "observations.csv (synthetic bad input)",
    rawInput: `DATE="2020-06-02T10:30:00Z", PATIENT="demo-uuid-1", CODE="4548-4",
DESCRIPTION="Hemoglobin A1c/Hemoglobin.total in Blood", VALUE="48", UNITS="mmol/mol"`,
    ruleApplied:
      "LOINC 4548-4 requires exact unit '%'. Instead of silently guessing a conversion, non-'%' HbA1c rows are quarantined.",
    outputTitle: "Rejection Ledger Entry (non-PII)",
    outputPayload: `{
  "_source_file": "observations.csv",
  "_source_row": 1480410,
  "rejection_reason": "unsupported_hba1c_unit",
  "field_detail": "mmol/mol"
}`,
    outcome: "Rejected & logged (never silently dropped)",
  },
  {
    id: "bad-date",
    label: "Impossible / Inverted Date",
    tone: "warning",
    inputFile: "medications.csv (real anomaly pattern)",
    rawInput: `START="2001-02-28T05:04:06Z", STOP="2001-02-22T05:07:06Z",
CODE="855332", DESCRIPTION="Warfarin Sodium 5 MG Oral Tablet"`,
    ruleApplied:
      "Calendar dates are parsed strictly with TRY_CAST (rejecting Feb 30, month 13, etc.) and checked for STOP < START inversions.",
    outputTitle: "Rejection Ledger Entry (non-PII)",
    outputPayload: `{
  "_source_file": "medications.csv",
  "_source_row": 2115,
  "rejection_reason": "stop_before_start",
  "field_detail": "2001-02-28T05:04:06Z>2001-02-22T05:07:06Z"
}
// Real dataset found 70 such inverted medication rows (0 metformin).`,
    outcome: "Rejected & logged (70 real rows caught)",
  },
  {
    id: "unknown-patient",
    label: "Unknown Patient FK",
    tone: "error",
    inputFile: "observations.csv (synthetic bad input)",
    rawInput: `DATE="2020-07-01T08:00:00Z", PATIENT="ghost-unknown-uuid-999",
CODE="4548-4", VALUE="7.4", UNITS="%", TYPE="numeric"`,
    ruleApplied:
      "Every child record in conditions, medications, and observations must match a valid patient Id in patients.csv (referential integrity check).",
    outputTitle: "Rejection Ledger Entry (non-PII)",
    outputPayload: `{
  "_source_file": "observations.csv",
  "_source_row": 1480411,
  "rejection_reason": "unknown_patient",
  "field_detail": null
}
// Covered by pytest: test_bad_inputs_quarantined_with_reasons`,
    outcome: "Quarantined (orphan FK blocked)",
  },
  {
    id: "sql-blocked",
    label: "SQL Injection / Bad Template",
    tone: "error",
    inputFile: "POST /api/research/query (security test)",
    rawInput: `{
  "template_id": "SELECT * FROM patients; --",
  "parameters": {}
}`,
    ruleApplied:
      "No arbitrary SQL endpoint exists. Only allow-listed parameterized DuckDB templates are accepted; unknown templates or malformed codes fail validation.",
    outputTitle: "HTTP 400 Validation Response",
    outputPayload: `{
  "detail": "Unsupported query template 'SELECT * FROM patients; --'. Allowed templates: count_by_condition, count_by_generic_drug, count_by_lab_threshold, metformin_hba1c."
}
// Covered by pytest: test_api_governance_and_validation`,
    outcome: "Blocked with HTTP 400",
  },
  {
    id: "suppression",
    label: "Small Cohort (<10 Suppression)",
    tone: "warning",
    inputFile: "POST /api/research/query (privacy guard)",
    rawInput: `{
  "template_id": "count_by_lab_threshold",
  "parameters": { "loinc_code": "4548-4", "unit": "%", "min_value": 9.5 }
}`,
    ruleApplied:
      "Only approved parameterized SQL templates run. When distinct patient count is strictly below 10, the server masks the exact integer before serializing JSON.",
    outputTitle: "Live API Privacy-Safe Response",
    outputPayload: `{
  "query_id": "a750312cab29",
  "template_id": "count_by_lab_threshold",
  "count": null,
  "display_count": "<10",
  "suppressed": true,
  "suppression_threshold": 10
}`,
    outcome: "Exact count withheld server-side",
  },
];

export function ExampleWalkthrough() {
  const [selectedId, setSelectedId] = useState("valid");
  const current = SCENARIOS.find((s) => s.id === selectedId) ?? SCENARIOS[0];

  return (
    <section id="bad-input-tests" className="card stack-md">
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h3 className="card-title">Bad-Input &amp; Safety Tests: Example Input → Output</h3>
          <p className="card-description">
            Illustrative <strong>synthetic</strong> cases (never real patient records) matching our{" "}
            <span className="mono">pytest</span> suite — showing wrong units, inverted dates, orphan patients,
            blocked SQL, and <span className="mono">&lt;10</span> suppression.
          </p>
        </div>
        <StatusBadge tone="info" dot>
          6 Verified Scenarios
        </StatusBadge>
      </div>

      <div className="chip-row" role="tablist" aria-label="Example pipeline scenarios">
        {SCENARIOS.map((s) => {
          const isActive = selectedId === s.id;
          return (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`pill-tab ${isActive ? "active" : ""}`}
              onClick={() => setSelectedId(s.id)}
            >
              {isActive && (
                <motion.span
                  layoutId="walkthrough-pill"
                  className="pill-tab-bg"
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                />
              )}
              <span className="pill-tab-label">{s.label}</span>
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={current.id}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
          className="stack-md"
        >
          <div className="grid-2">
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--color-text-secondary)" }}>
                1. EXAMPLE INPUT · <span className="mono">{current.inputFile}</span>
              </div>
              <pre className="code-panel code-panel-light" style={{ flex: 1 }}>
                {current.rawInput}
              </pre>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--color-primary-dark)" }}>
                  2. OUTPUT · {current.outputTitle}
                </span>
                <StatusBadge tone={current.tone}>
                  {current.tone === "success" ? (
                    <CheckCircle2 size={12} aria-hidden="true" />
                  ) : current.tone === "error" ? (
                    <XCircle size={12} aria-hidden="true" />
                  ) : (
                    <ShieldCheck size={12} aria-hidden="true" />
                  )}
                  {current.outcome}
                </StatusBadge>
              </div>
              <pre className="code-panel" style={{ flex: 1 }}>
                {current.outputPayload}
              </pre>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              padding: "10px 12px",
              borderRadius: 8,
              background: "var(--color-bg)",
              border: "1px solid var(--color-border)",
              fontSize: 12.5,
              color: "var(--color-text-secondary)",
            }}
          >
            <ArrowRight size={14} style={{ flexShrink: 0, marginTop: 2, color: "var(--color-primary)" }} aria-hidden="true" />
            <span>
              <strong style={{ color: "var(--color-text)" }}>Rule applied:</strong> {current.ruleApplied}
            </span>
          </div>
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
