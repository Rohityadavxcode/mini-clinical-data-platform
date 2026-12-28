import { useState } from "react";
import { Lock, RefreshCw, ShieldAlert, ShieldCheck, UserX } from "lucide-react";
import { fetchHealth, fetchPipelineStatus } from "../services/pipeline";
import { fetchQueryHistory } from "../services/research";
import { useAsyncData } from "../hooks/useAsyncData";
import {
  Button,
  ErrorState,
  LoadingSkeleton,
  StatCard,
  StatusBadge,
} from "../components/common/ui";

export default function PrivacyGovernance() {
  const healthRes = useAsyncData((s) => fetchHealth(s), []);
  const statusRes = useAsyncData((s) => fetchPipelineStatus(s), []);
  const historyRes = useAsyncData((s) => fetchQueryHistory(100, s), []);
  // Interactive educational Differencing Attack Simulator state (must stay above early returns)
  const [simTotal, setSimTotal] = useState(25);
  const [simWithoutB, setSimWithoutB] = useState(24);
  const [defenseOn, setDefenseOn] = useState(false);

  const refresh = () => {
    healthRes.refetch();
    statusRes.refetch();
    historyRes.refetch();
  };

  if (healthRes.loading && !healthRes.data) {
    return <LoadingSkeleton cards={4} height={98} />;
  }

  if (healthRes.error) {
    return (
      <div className="stack-lg">
        <div className="page-header">
          <div>
            <h1 className="page-title">Privacy &amp; Data Governance</h1>
            <p className="page-subtitle">Pseudonymization controls, cohort thresholds, and disclosure risk mitigations.</p>
          </div>
        </div>
        <ErrorState message={healthRes.error} onRetry={refresh} />
      </div>
    );
  }

  const health = healthRes.data!;
  const items = historyRes.data?.items ?? [];
  const suppressedCount = items.filter((i) => i.suppressed).length;
  const dateShiftEnabled = statusRes.data?.gold_database.metadata?.date_shift_enabled === "true";

  // Find real verified runs with date-shift OFF vs ON for live invariance proof.
  const history = (statusRes.data?.history ?? []).filter((h) => h.status === "succeeded" && h.primary_count_display);
  const shiftedRun = history.find((h) => h.date_shift_enabled);
  const unshiftedRun = history.find((h) => !h.date_shift_enabled);
  const invarianceProven = Boolean(
    shiftedRun && unshiftedRun && shiftedRun.primary_count_display === unshiftedRun.primary_count_display
  );

  const safeWithoutB = Math.min(simWithoutB, simTotal);
  const leakedDelta = simTotal - safeWithoutB;
  const singleQueryVulnerable = simTotal >= health.min_cohort_size && safeWithoutB >= health.min_cohort_size && leakedDelta > 0 && leakedDelta < health.min_cohort_size;

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Privacy &amp; Data Governance</h1>
          <p className="page-subtitle">
            Server-enforced privacy controls. Secret keys, raw IDs, and identity mappings are never exposed.
          </p>
        </div>
        <div className="page-meta">
          <Button variant="secondary" onClick={refresh}>
            <RefreshCw size={14} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      <div className="grid-4">
        <StatCard
          label="Pseudonymization"
          value="HMAC-SHA256"
          hint="Env-keyed (pid_ / enc_ / pay_)"
          icon={<Lock size={16} />}
          badge={<StatusBadge tone="success">Active</StatusBadge>}
        />
        <StatCard
          label="Min Cohort Threshold"
          value={`≥ ${health.min_cohort_size}`}
          hint="Enforced server-side"
          icon={<ShieldCheck size={16} />}
          badge={<StatusBadge tone="info">Locked</StatusBadge>}
        />
        <StatCard
          label="Audited Queries"
          value={items.length}
          hint={`${suppressedCount} suppressed (<${health.min_cohort_size})`}
          icon={<ShieldAlert size={16} />}
        />
        <StatCard
          label="Date Shifting (Bonus)"
          value={dateShiftEnabled ? "Enabled" : "Off"}
          hint="Per-patient HMAC offset"
          icon={<UserX size={16} />}
          badge={
            <StatusBadge tone={dateShiftEnabled ? "success" : "neutral"}>
              {dateShiftEnabled ? "Shifted" : "Unshifted"}
            </StatusBadge>
          }
        />
      </div>

      <div className="grid-2">
        <section className="card stack-md">
          <h3 className="card-title">Why Source Identifiers Are Unavailable</h3>
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--color-text-secondary)" }}>
            Researchers interact only with the Gold analytical store via approved aggregate templates.
            Sixteen direct and location identifier columns are stripped before Gold tables are materialized:
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {[
              "Id",
              "SSN",
              "DRIVERS",
              "PASSPORT",
              "PREFIX",
              "FIRST",
              "LAST",
              "SUFFIX",
              "MAIDEN",
              "BIRTHPLACE",
              "ADDRESS",
              "CITY",
              "COUNTY",
              "ZIP",
              "LAT",
              "LON",
            ].map((col) => (
              <span key={col} className="badge badge-neutral mono">
                {col}
              </span>
            ))}
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--color-text-secondary)" }}>
            Source <span className="mono">PATIENT</span>, <span className="mono">ENCOUNTER</span>, and{" "}
            <span className="mono">PAYER</span> UUIDs are replaced with deterministic keyed HMAC tokens so
            joins remain intact across tables without exposing raw keys.
          </p>
        </section>

        <section className="card stack-md">
          <h3 className="card-title">Multiple-Query Inference Protection</h3>
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--color-text-secondary)" }}>
            Single-query suppression (<span className="mono">&lt; {health.min_cohort_size}</span>) alone cannot
            stop differencing attacks across overlapping queries (e.g., <span className="mono">count(A) = 25</span>{" "}
            minus <span className="mono">count(A AND NOT B) = 24</span> reveals 1 patient).
          </p>
          <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 7, fontSize: 13 }}>
            <li><strong>Query overlap blocking:</strong> Reject follow-up queries overlapping &gt;95% with prior actor queries.</li>
            <li><strong>Complementary suppression:</strong> Mask paired margin cells whenever a subset drops below threshold.</li>
            <li><strong>Differential privacy budget:</strong> Calibrated Laplace noise with cumulative <span className="mono">ε</span> accounting.</li>
            <li><strong>Fixed rounding:</strong> Release rounded counts in production multi-user environments.</li>
          </ul>
        </section>
      </div>

      {/* Verified Date-Shift Invariance Proof */}
      {shiftedRun && unshiftedRun && (
        <section className="card stack-md">
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div>
              <h3 className="card-title">Live Date-Shift Invariance Proof (Bonus Requirement)</h3>
              <p className="card-description">
                Compared directly across two verified pipeline runs on the same dataset — shifting every patient&apos;s dates by the same random HMAC offset preserves calendar-day differences exactly.
              </p>
            </div>
            <StatusBadge tone={invarianceProven ? "success" : "warning"} dot>
              {invarianceProven ? "Invariant Verified (Δ = 0)" : "Check Runs"}
            </StatusBadge>
          </div>
          <div className="proof-grid">
            <div className="proof-tile">
              <div className="stat-label">Date Shift OFF (Unshifted)</div>
              <div className="stat-value tabular" style={{ marginTop: 4 }}>{unshiftedRun.primary_count_display}</div>
              <div className="stat-hint mono" style={{ marginTop: 4 }}>run #{unshiftedRun.run_id}</div>
            </div>
            <div className="proof-equals" aria-hidden="true">=</div>
            <div className="proof-tile" style={{ borderColor: "var(--color-success-border)", background: "var(--color-success-soft)" }}>
              <div className="stat-label" style={{ color: "#166534" }}>Date Shift ON (±180 days HMAC)</div>
              <div className="stat-value tabular" style={{ marginTop: 4, color: "#14532d" }}>{shiftedRun.primary_count_display}</div>
              <div className="stat-hint mono" style={{ marginTop: 4, color: "#166534" }}>run #{shiftedRun.run_id}</div>
            </div>
          </div>
        </section>
      )}

      {/* Interactive Differencing Attack Simulator */}
      <section className="card stack-md">
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h3 className="card-title">Interactive Differencing Attack Simulator</h3>
            <p className="card-description">
              <strong>Educational simulation</strong> (no real patient data) showing why <span className="mono">&lt;{health.min_cohort_size}</span> single-query suppression alone cannot stop overlapping queries.
            </p>
          </div>
          <label className="chip" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={defenseOn}
              onChange={(e) => setDefenseOn(e.target.checked)}
              style={{ margin: 0 }}
            />
            Simulate Overlap Guard (&gt;95% block)
          </label>
        </div>

        <div className="grid-2">
          <div className="stack-md">
            <label className="field">
              <span className="field-label" style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Query 1: <span className="mono">count(A)</span></span>
                <strong className="tabular">{simTotal}</strong>
              </span>
              <input
                type="range"
                min={10}
                max={40}
                value={simTotal}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setSimTotal(next);
                  if (simWithoutB > next) setSimWithoutB(next);
                }}
              />
            </label>
            <label className="field">
              <span className="field-label" style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Query 2: <span className="mono">count(A AND NOT B)</span></span>
                <strong className="tabular">{safeWithoutB}</strong>
              </span>
              <input
                type="range"
                min={10}
                max={simTotal}
                value={safeWithoutB}
                onChange={(e) => setSimWithoutB(Number(e.target.value))}
              />
            </label>
            <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)" }}>
              Both queries individually clear <span className="mono">≥ {health.min_cohort_size}</span>, so a naive server releases both.
            </div>
          </div>

          <div
            className="code-panel"
            style={{
              background: defenseOn ? "#064e3b" : singleQueryVulnerable ? "#450a0a" : "#0f172a",
              borderColor: defenseOn ? "#10b981" : singleQueryVulnerable ? "#ef4444" : "#1e293b",
            }}
          >
{`Query 1: count(A)           = ${simTotal}  (released)
Query 2: count(A AND NOT B) = ${defenseOn && singleQueryVulnerable ? "BLOCKED (overlap > 95%)" : `${safeWithoutB}  (released)`}
--------------------------------------------------
Inferred: count(A AND B)    = ${
  defenseOn && singleQueryVulnerable
    ? "PROTECTED (delta hidden)"
    : `${leakedDelta}  ${singleQueryVulnerable ? "⚠ RE-IDENTIFICATION LEAK!" : "(safe / ≥10)"}`
}`}
          </div>
        </div>
      </section>

      <div className="callout callout-warning">
        <strong>Authentication notice:</strong> This hackathon prototype reports{" "}
        <span className="mono">auth_implemented: {String(health.auth_implemented)}</span>. User login, SSO,
        and role-based access control (RBAC) must be added before any production deployment.
      </div>
    </div>
  );
}
