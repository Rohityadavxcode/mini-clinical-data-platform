import { useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import {
  getConfiguredApiBaseUrl,
  setConfiguredApiBaseUrl,
} from "../services/api";
import { fetchHealth } from "../services/pipeline";
import { useAsyncData } from "../hooks/useAsyncData";
import { useToast } from "../hooks/useToast";
import { Button, ErrorState, StatusBadge } from "../components/common/ui";

export default function Settings() {
  const { notify } = useToast();
  const [apiUrl, setApiUrl] = useState(() => getConfiguredApiBaseUrl());
  const healthRes = useAsyncData((s) => fetchHealth(s), []);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setConfiguredApiBaseUrl(apiUrl);
    healthRes.refetch();
    notify(
      "success",
      "API endpoint updated",
      apiUrl.trim() ? `Using ${apiUrl.trim()}` : "Using default Vite /api proxy"
    );
  };

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Frontend API connection and server-reported governance configuration.</p>
        </div>
      </div>

      <section className="card stack-md" style={{ maxWidth: 680 }}>
        <div>
          <h3 className="card-title">Backend API Endpoint</h3>
          <p className="card-description">
            Leave blank in local development to route requests through Vite&apos;s <span className="mono">/api</span> proxy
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
                healthRes.refetch();
              }}
            >
              Reset Default
            </Button>
          </div>
        </form>
      </section>

      <section className="card stack-md" style={{ maxWidth: 680 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <h3 className="card-title">Live Health Probe</h3>
          <Button variant="secondary" onClick={healthRes.refetch}>
            <RefreshCw size={14} aria-hidden="true" />
            Ping
          </Button>
        </div>
        {healthRes.error ? (
          <ErrorState message={healthRes.error} onRetry={healthRes.refetch} />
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
  );
}
