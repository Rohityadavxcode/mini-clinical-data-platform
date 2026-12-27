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

      <div className="callout callout-warning">
        <strong>Authentication notice:</strong> This hackathon prototype reports{" "}
        <span className="mono">auth_implemented: {String(health.auth_implemented)}</span>. User login, SSO,
        and role-based access control (RBAC) must be added before any production deployment.
      </div>
    </div>
  );
}
