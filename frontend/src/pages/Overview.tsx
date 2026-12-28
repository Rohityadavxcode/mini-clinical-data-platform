import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Database,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { fetchPipelineStatus } from "../services/pipeline";
import { fetchQualitySummary } from "../services/quality";
import { useAsyncData } from "../hooks/useAsyncData";
import { useToast } from "../hooks/useToast";
import {
  formatNumber,
  formatPercent,
  formatTimestamp,
  humanizeReason,
} from "../utils/format";
import { CountUp } from "../components/common/CountUp";
import {
  Button,
  ChartCard,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  StatCard,
  StatusBadge,
} from "../components/common/ui";

const TABLE_ORDER = ["patients", "conditions", "medications", "observations"];

export default function Overview() {
  const { notify } = useToast();
  const statusRes = useAsyncData((s) => fetchPipelineStatus(s), []);
  const qualityRes = useAsyncData((s) => fetchQualitySummary(s), []);

  const loading = statusRes.loading || qualityRes.loading;

  const handleRefresh = () => {
    statusRes.refetch();
    qualityRes.refetch();
  };

  if (loading && !statusRes.data && !qualityRes.data) {
    return <LoadingSkeleton cards={4} />;
  }

  if (statusRes.error) {
    return (
      <div className="stack-lg">
        <div className="page-header">
          <div>
            <h1 className="page-title">Clinical Data Overview</h1>
            <p className="page-subtitle">Monitor ingestion, data quality and research readiness.</p>
          </div>
        </div>
        <ErrorState message={statusRes.error} onRetry={handleRefresh} />
      </div>
    );
  }

  const latestStatus = statusRes.data?.latest;
  const report = qualityRes.data?.latest;
  const trends = qualityRes.data?.trends ?? [];
  const totals = report?.totals;

  const acceptanceRate = totals ? (totals.accepted_rows / Math.max(totals.input_rows, 1)) * 100 : 0;
  const qualityTone = !totals
    ? "neutral"
    : acceptanceRate >= 99
      ? "success"
      : acceptanceRate >= 95
        ? "warning"
        : "error";

  const sourceChartData = report
    ? TABLE_ORDER.map((name) => ({
        file: `${name}.csv`,
        input: report.tables[name]?.input_rows ?? 0,
        accepted: report.tables[name]?.accepted_rows ?? 0,
        rejected: report.tables[name]?.rejected_rows ?? 0,
      }))
    : [];

  const issueTotals = new Map<string, number>();
  if (report) {
    for (const tbl of Object.values(report.tables)) {
      for (const [reason, count] of Object.entries(tbl.rejections_by_reason)) {
        issueTotals.set(reason, (issueTotals.get(reason) ?? 0) + count);
      }
    }
  }
  const issueChartData = Array.from(issueTotals.entries())
    .map(([reason, count]) => ({ reason: humanizeReason(reason), count }))
    .sort((a, b) => b.count - a.count);

  const historyChartData = trends.map((t) => ({
    run: t.run_id.slice(0, 8),
    accepted: t.totals.accepted_rows,
    rejected: t.totals.rejected_rows,
  }));

  const prevRun = trends.length >= 2 ? trends[trends.length - 2] : null;
  const prevDelta =
    prevRun && totals ? totals.rejected_rows - prevRun.totals.rejected_rows : null;

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Clinical Data Overview</h1>
          <p className="page-subtitle">
            Monitor ingestion, data quality and research readiness.
          </p>
        </div>
        <div className="page-meta">
          {report && (
            <button
              type="button"
              className="copy-pill"
              onClick={() => {
                navigator.clipboard?.writeText(report.run_id).catch(() => {});
                notify("success", "Run ID copied", report.run_id);
              }}
              title="Click to copy run ID"
            >
              Run <span className="mono">{report.run_id}</span>
              <Copy size={12} aria-hidden="true" />
            </button>
          )}
          <Button variant="secondary" onClick={handleRefresh}>
            <RefreshCw size={14} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12.5, color: "var(--color-text-secondary)" }}>
        <span>
          Pipeline:{" "}
          <strong style={{ color: "var(--color-text)" }}>
            {latestStatus?.status ? latestStatus.status.toUpperCase() : "IDLE"}
          </strong>
        </span>
        <span>
          Last successful run:{" "}
          <strong style={{ color: "var(--color-text)" }}>
            {formatTimestamp(report?.completed_at ?? latestStatus?.completed_at)}
          </strong>
        </span>
        <span>
          Date shifting:{" "}
          <strong style={{ color: "var(--color-text)" }}>
            {report ? (report.date_shift_enabled ? "Enabled" : "Disabled") : "—"}
          </strong>
        </span>
      </div>

      {!report ? (
        <EmptyState
          title="No completed pipeline run yet"
          description="Trigger a run from the Data Pipeline page or execute clinical-pipeline via CLI to populate metrics."
          action={
            <Link to="/pipeline" className="btn btn-primary" style={{ textDecoration: "none" }}>
              Open Data Pipeline
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          }
        />
      ) : (
        <>
          <div className="judge-banner">
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: "0.04em", color: "var(--color-primary-dark)", textTransform: "uppercase" }}>
                Start Here · 30-Second Review
              </div>
              <div style={{ fontSize: 13.5, color: "var(--color-text)", marginTop: 2 }}>
                Jump straight to the research answer (<strong>{report.primary_query.display_count}</strong>),
                live <strong>&lt;{report.primary_query.suppression_threshold}</strong> suppression, or bad-input tests.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link to="/research" className="btn btn-primary" style={{ textDecoration: "none" }}>
                See Answer ({report.primary_query.display_count})
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
              <Link to="/analytics" className="btn btn-secondary" style={{ textDecoration: "none" }}>
                Patient Analytics
              </Link>
              <Link to="/research?preset=suppression" className="btn btn-secondary" style={{ textDecoration: "none" }}>
                Try Suppression (&lt;{report.primary_query.suppression_threshold})
              </Link>
              <Link to="/pipeline#bad-input-tests" className="btn btn-secondary" style={{ textDecoration: "none" }}>
                Bad-Input Tests
              </Link>
            </div>
          </div>

          <div className="grid-4">
            <Link to="/pipeline" className="stat-link" title="Inspect source ingestion pipeline">
              <StatCard
                label="Total Records"
                value={<CountUp value={totals!.input_rows} />}
                hint="Across 4 synthetic CSV files →"
                icon={<Database size={16} />}
              />
            </Link>
            <Link to="/pipeline" className="stat-link" title="View Gold promotion details">
              <StatCard
                label="Accepted Records"
                value={<CountUp value={totals!.accepted_rows} />}
                hint={`${formatPercent(totals!.accepted_rows, totals!.input_rows)} promoted to Gold →`}
                icon={<CheckCircle2 size={16} />}
                badge={<StatusBadge tone="success">Clean</StatusBadge>}
              />
            </Link>
            <Link to="/quality" className="stat-link" title="Inspect rejection reasons ledger">
              <StatCard
                label="Rejected Records"
                value={<CountUp value={totals!.rejected_rows} />}
                hint={
                  prevDelta === null
                    ? "Quarantined with reason codes →"
                    : `${prevDelta >= 0 ? "+" : ""}${prevDelta} vs previous run →`
                }
                icon={<ShieldAlert size={16} />}
                badge={
                  <StatusBadge tone={totals!.rejected_rows > 0 ? "warning" : "success"}>
                    Audited
                  </StatusBadge>
                }
              />
            </Link>
            <Link to="/research" className="stat-link" title="Open Research Workspace">
              <StatCard
                label="Data Quality Status"
                value={`${acceptanceRate.toFixed(2)}%`}
                hint={`Primary cohort: ${report.primary_query.display_count} patients →`}
                icon={<Sparkles size={16} />}
                badge={
                  <StatusBadge tone={qualityTone}>
                    {qualityTone === "success" ? "Healthy" : qualityTone === "warning" ? "Review" : "Degraded"}
                  </StatusBadge>
                }
              />
            </Link>
          </div>

          <div className="grid-2">
            <ChartCard
              title="Source Records by CSV File"
              description="Bronze input row volume across the four source files."
            >
              <div style={{ width: "100%", height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={sourceChartData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                    <defs>
                      <linearGradient id="inputBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2563eb" stopOpacity={1} />
                        <stop offset="100%" stopColor="#0ea5e9" stopOpacity={0.85} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="file" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis
                      tickFormatter={(v: number) => (v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                      tick={{ fontSize: 12, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(v: number) => formatNumber(v)}
                      contentStyle={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8, color: "#f8fafc", fontSize: 12 }}
                      itemStyle={{ color: "#e2e8f0" }}
                      cursor={{ fill: "rgba(37, 99, 235, 0.06)" }}
                    />
                    <Bar dataKey="input" name="Input Rows" fill="url(#inputBarGrad)" radius={[7, 7, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>

            <ChartCard
              title="Accepted vs. Rejected Records"
              description="Per-file outcome after normalization and integrity validation."
            >
              <div style={{ width: "100%", height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={sourceChartData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="file" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis
                      tickFormatter={(v: number) => (v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                      tick={{ fontSize: 12, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip formatter={(v: number) => formatNumber(v)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="accepted" stackId="a" name="Accepted" fill="#16a34a" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="rejected" stackId="a" name="Rejected" fill="#d97706" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          </div>

          <div className="grid-2">
            <ChartCard
              title="Data-Quality Issue Distribution"
              description="Quarantined rows grouped by rejection reason."
            >
              {issueChartData.length === 0 ? (
                <EmptyState
                  title="Zero rejections recorded"
                  description="All input rows passed schema, date, foreign-key, and clinical unit checks."
                />
              ) : (
                <div style={{ width: "100%", height: 240 }}>
                  <ResponsiveContainer>
                    <BarChart
                      data={issueChartData}
                      layout="vertical"
                      margin={{ top: 8, right: 20, left: 16, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                      <YAxis
                        type="category"
                        dataKey="reason"
                        width={130}
                        tick={{ fontSize: 12, fill: "#0f172a" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip formatter={(v: number) => formatNumber(v)} />
                      <Bar dataKey="count" name="Rows" radius={[0, 6, 6, 0]}>
                        {issueChartData.map((_, i) => (
                          <Cell key={i} fill={i === 0 ? "#2563eb" : "#d97706"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Pipeline Execution History"
              description="Accepted records across completed pipeline runs."
            >
              {historyChartData.length === 0 ? (
                <EmptyState
                  title="No run history yet"
                  description="Execute additional pipeline runs to track quality changes over time."
                />
              ) : (
                <div style={{ width: "100%", height: 240 }}>
                  <ResponsiveContainer>
                    <LineChart data={historyChartData} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="run" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                      <YAxis
                        tickFormatter={(v: number) => (v >= 1000000 ? `${(v / 1000000).toFixed(2)}M` : formatNumber(v))}
                        tick={{ fontSize: 12, fill: "#64748b" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip formatter={(v: number) => formatNumber(v)} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line
                        type="monotone"
                        dataKey="accepted"
                        name="Accepted Rows"
                        stroke="#2563eb"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="rejected"
                        name="Rejected Rows"
                        stroke="#d97706"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>
          </div>

          <div className="callout" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
            <div>
              <strong>Research Ready:</strong> Adult Type 2 Diabetes patients on metformin with HbA1c &gt; 5.7%
              strictly after first metformin date ={" "}
              <strong className="tabular">{report.primary_query.display_count}</strong> distinct patients
              (threshold ≥ {report.primary_query.suppression_threshold}).
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link to="/assistant" className="btn btn-secondary" style={{ textDecoration: "none" }}>
                Ask AI Assistant
              </Link>
              <Link to="/settings" className="btn btn-secondary" style={{ textDecoration: "none" }}>
                Admin Automation
              </Link>
              <Link to="/research" className="btn btn-primary" style={{ textDecoration: "none" }}>
                Open Research Workspace
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
