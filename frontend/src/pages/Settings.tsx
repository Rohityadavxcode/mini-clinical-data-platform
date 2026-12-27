import { useState } from "react";
import {
  CheckCircle2,
  Download,
  HardDrive,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  getConfiguredApiBaseUrl,
  setConfiguredApiBaseUrl,
} from "../services/api";
import {
  fetchAdminOverview,
  fetchGovernanceExport,
  triggerQuickPipelineRun,
} from "../services/assistant";
import { fetchHealth } from "../services/pipeline";
import { useAsyncData } from "../hooks/useAsyncData";
import { useToast } from "../hooks/useToast";
import { Button, ErrorState, StatCard, StatusBadge } from "../components/common/ui";

export default function Settings() {
  const { notify } = useToast();
  const [apiUrl, setApiUrl] = useState(() => getConfiguredApiBaseUrl());
  const [quickShift, setQuickShift] = useState(false);
  const [quickRunning, setQuickRunning] = useState(false);
  const [exporting, setExporting] = useState(false);

  const healthRes = useAsyncData((s) => fetchHealth(s), []);
  const adminRes = useAsyncData((s) => fetchAdminOverview(s), []);

  const refreshAll = () => {
    healthRes.refetch();
    adminRes.refetch();
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setConfiguredApiBaseUrl(apiUrl);
    refreshAll();
    notify(
      "success",
      "API endpoint updated",
      apiUrl.trim() ? `Using ${apiUrl.trim()}` : "Using default Vite /api proxy"
    );
  };

  const handleQuickRun = async () => {
    setQuickRunning(true);
    try {
      const res = await triggerQuickPipelineRun(quickShift);
      notify("success", "Automated pipeline started", res.data.message);
      adminRes.refetch();
    } catch (err) {
      notify("error", "Quick run failed", err instanceof Error ? err.message : "Unknown error");
    } finally {
      setQuickRunning(false);
    }
  };

  const handleExportReport = async () => {
    setExporting(true);
    try {
      const res = await fetchGovernanceExport();
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cliniq-governance-report.json";
      a.click();
      URL.revokeObjectURL(url);
      notify("success", "Governance report exported", "Non-PII JSON bundle downloaded.");
    } catch (err) {
      notify("error", "Export failed", err instanceof Error ? err.message : "Unknown error");
    } finally {
      setExporting(false);
    }
  };

  const admin = adminRes.data;

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings &amp; Admin Automation</h1>
          <p className="page-subtitle">
            One-click operations, live system diagnostics, governance export, and API endpoint configuration.
          </p>
        </div>
        <div className="page-meta">
          <Button variant="secondary" onClick={refreshAll}>
            <RefreshCw size={14} aria-hidden="true" />
            Run Health Check
          </Button>
        </div>
      </div>

      {/* System Status Cards */}
      {admin && (
        <div className="grid-4">
          <StatCard
            label="Gold DuckDB Size"
            value={`${admin.gold_db_size_mb} MB`}
            hint={`${admin.gold_parquet_files} Gold Parquet · ${admin.rejection_parquet_files} Rejection logs`}
            icon={<HardDrive size={16} />}
            badge={<StatusBadge tone={admin.gold_db_ready ? "success" : "warning"}>{admin.gold_db_ready ? "Ready" : "Missing"}</StatusBadge>}
          />
          <StatCard
            label="Docs RAG Index"
            value={`${admin.rag.documents_indexed} Docs`}
            hint={`${admin.rag.chunks_indexed} chunks · 0 patient rows`}
            icon={<Sparkles size={16} />}
            badge={<StatusBadge tone={admin.rag.ready ? "success" : "warning"}>{admin.rag.ready ? "Active" : "Empty"}</StatusBadge>}
          />
          <StatCard
            label="HMAC Secret Key"
            value={admin.hmac_secret_configured ? "Configured" : "Missing"}
            hint="Loaded from environment only"
            icon={<ShieldCheck size={16} />}
            badge={<StatusBadge tone={admin.hmac_secret_configured ? "success" : "error"}>{admin.hmac_secret_configured ? "Safe" : "Check .env"}</StatusBadge>}
          />
          <StatCard
            label="Query Audit Log"
            value={admin.audit_log_entries}
            hint="Recorded aggregate queries"
            icon={<CheckCircle2 size={16} />}
          />
        </div>
      )}

      {/* One-Click Admin Automation */}
      <section className="card stack-md">
        <div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "var(--color-primary-dark)", marginBottom: 4 }}>
            <Zap size={13} aria-hidden="true" /> ONE-CLICK AUTOMATION
          </div>
          <h3 className="card-title">Quick Admin Actions</h3>
          <p className="card-description">
            Skip typing long paths or shell commands — run the pipeline or export a reviewer-ready non-PII bundle in one click.
          </p>
        </div>

        <div className="grid-2">
          <div style={{ padding: 16, borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-bg)", display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Quick Re-Run Pipeline</div>
              <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)", marginTop: 2 }}>
                Target folder:{" "}
                <span className="mono">{admin?.default_dataset_name ?? "not detected"}</span>
              </div>
            </div>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" checked={quickShift} onChange={(e) => setQuickShift(e.target.checked)} />
              Apply per-patient date shifting (bonus)
            </label>
            <Button
              variant="primary"
              loading={quickRunning}
              disabled={!admin?.default_dataset_available}
              onClick={() => void handleQuickRun()}
            >
              <Play size={14} aria-hidden="true" />
              Run Pipeline Now
            </Button>
          </div>

          <div style={{ padding: 16, borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-bg)", display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Export Governance Report (JSON)</div>
              <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)", marginTop: 2 }}>
                Downloads quality totals, rejection reasons, privacy status, RAG index metadata, and recent audit entries (zero PII).
              </div>
            </div>
            <div style={{ marginTop: "auto" }}>
              <Button variant="secondary" loading={exporting} onClick={() => void handleExportReport()}>
                <Download size={14} aria-hidden="true" />
                Download Non-PII Report
              </Button>
            </div>
          </div>
        </div>

        <div className="callout">
          <strong>CLI one-command startup:</strong> Run <span className="mono">./scripts/start.sh</span> from the
          repo root to auto-create <span className="mono">.env</span> (if missing), auto-run ETL (if Gold DB is missing),
          and launch both FastAPI and CLINIQ DATA together. Run <span className="mono">./scripts/healthcheck.sh</span> to
          verify every layer.
        </div>
      </section>

      {/* API Endpoint */}
      <div className="grid-2">
        <section className="card stack-md">
          <div>
            <h3 className="card-title">Backend API Endpoint</h3>
            <p className="card-description">
              Leave blank in local development to route through Vite&apos;s <span className="mono">/api</span> proxy
              to <span className="mono">http://127.0.0.1:8000</span>.
            </p>
          </div>
          <form onSubmit={handleSave} className="stack-md">
            <label className="field">
              <span className="field-label">API Base URL</span>
              <input
                type="text"
                className="input mono"
                placeholder="http://127.0.0.1:8000 (blank = same-origin /api proxy)"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
              />
            </label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button type="submit" variant="primary">
                <Save size={14} aria-hidden="true" />
                Save &amp; Test Connection
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setApiUrl("");
                  setConfiguredApiBaseUrl("");
                  refreshAll();
                }}
              >
                Reset Default
              </Button>
            </div>
          </form>
        </section>

        <section className="card stack-md">
          <h3 className="card-title">Live Health Probe</h3>
          {healthRes.error ? (
            <ErrorState message={healthRes.error} onRetry={refreshAll} />
          ) : healthRes.data ? (
            <div className="grid-2">
              <div>
                <div className="stat-label">Backend Status</div>
                <StatusBadge tone="success" dot>
                  {healthRes.data.status}
                </StatusBadge>
              </div>
              <div>
                <div className="stat-label">Gold DuckDB Ready</div>
                <StatusBadge tone={healthRes.data.gold_db_ready ? "success" : "warning"}>
                  {healthRes.data.gold_db_ready ? "Ready" : "Not Built"}
                </StatusBadge>
              </div>
              <div>
                <div className="stat-label">Server Cohort Threshold</div>
                <strong className="tabular">≥ {healthRes.data.min_cohort_size}</strong>
              </div>
              <div>
                <div className="stat-label">Round-Trip Latency</div>
                <strong className="tabular">
                  {healthRes.elapsedMs !== null ? `${healthRes.elapsedMs} ms` : "—"}
                </strong>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
