import { useState } from "react";
import { FlaskConical, Play, RefreshCw, ShieldCheck } from "lucide-react";
import {
  executeResearchTemplate,
  fetchMetforminCohort,
  fetchQueryHistory,
  fetchTemplates,
} from "../services/research";
import { fetchQualitySummary } from "../services/quality";
import { useAsyncData } from "../hooks/useAsyncData";
import { useToast } from "../hooks/useToast";
import type { QueryAuditItem, ResearchQueryResponse } from "../types/api";
import { formatTimestamp } from "../utils/format";
import { DataTable, type ColumnDef } from "../components/common/DataTable";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  StatusBadge,
} from "../components/common/ui";

export default function ResearchWorkspace() {
  const { notify } = useToast();
  const primaryRes = useAsyncData((s) => fetchMetforminCohort(s), []);
  const templatesRes = useAsyncData((s) => fetchTemplates(s), []);
  const historyRes = useAsyncData((s) => fetchQueryHistory(30, s), []);
  const qualityRes = useAsyncData((s) => fetchQualitySummary(s), []);

  const [selectedTemplate, setSelectedTemplate] = useState("count_by_condition");
  const [codeParam, setCodeParam] = useState("44054006");
  const [drugParam, setDrugParam] = useState("metformin");
  const [loincParam, setLoincParam] = useState("4548-4");
  const [unitParam, setUnitParam] = useState("%");
  const [minValParam, setMinValParam] = useState("5.7");
  const [running, setRunning] = useState(false);
  const [customResult, setCustomResult] = useState<{
    data: ResearchQueryResponse;
    elapsedMs: number;
  } | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);

  const handleRunTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setCustomError(null);
    const params: Record<string, string | number> = {};
    if (selectedTemplate === "count_by_condition") {
      params.code = codeParam.trim();
    } else if (selectedTemplate === "count_by_generic_drug") {
      params.generic_name = drugParam.trim();
    } else if (selectedTemplate === "count_by_lab_threshold") {
      params.loinc_code = loincParam.trim();
      params.unit = unitParam.trim();
      params.min_value = Number(minValParam);
    }

    try {
      const res = await executeResearchTemplate(selectedTemplate, params);
      setCustomResult(res);
      historyRes.refetch();
      notify(
        "success",
        "Approved query executed",
        res.data.suppressed
          ? `Result suppressed (<${res.data.suppression_threshold})`
          : `Distinct patients: ${res.data.display_count}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Query execution failed.";
      setCustomError(msg);
      notify("error", "Query rejected", msg);
    } finally {
      setRunning(false);
    }
  };

  const auditColumns: ColumnDef<QueryAuditItem>[] = [
    { key: "qid", header: "Query ID", render: (r) => <span className="mono">{r.query_id}</span> },
    { key: "template", header: "Template", render: (r) => <span className="mono">{r.template_id}</span> },
    {
      key: "params",
      header: "Parameters",
      render: (r) => (
        <span className="mono" style={{ color: "var(--color-text-secondary)" }}>
          {Object.keys(r.parameters).length ? JSON.stringify(r.parameters) : "—"}
        </span>
      ),
    },
    {
      key: "result",
      header: "Result",
      align: "right",
      render: (r) => <strong className="tabular">{r.display_count}</strong>,
    },
    {
      key: "suppressed",
      header: "Suppression",
      render: (r) => (
        <StatusBadge tone={r.suppressed ? "warning" : "success"}>
          {r.suppressed ? "Suppressed" : "Released"}
        </StatusBadge>
      ),
    },
    { key: "time", header: "Executed", render: (r) => formatTimestamp(r.executed_at) },
  ];

  if (primaryRes.loading && !primaryRes.data) {
    return <LoadingSkeleton cards={3} height={112} />;
  }

  if (primaryRes.error) {
    return (
      <div className="stack-lg">
        <div className="page-header">
          <div>
            <h1 className="page-title">Clinical Research Workspace</h1>
            <p className="page-subtitle">Governed, aggregate-only cohort queries executed on Gold DuckDB.</p>
          </div>
        </div>
        <ErrorState message={primaryRes.error} onRetry={primaryRes.refetch} />
      </div>
    );
  }

  const cohort = primaryRes.data!;
  const funnel = cohort.funnel;
  const maxFunnel = funnel?.total_patients.count ?? 1;
  const funnelSteps = funnel
    ? [
        { label: "Total valid patients", item: funnel.total_patients },
        { label: "Diabetes (SNOMED 44054006)", item: funnel.diabetes_44054006 },
        { label: "Any metformin prescription", item: funnel.metformin_any },
        { label: "Adult (≥18) + Diabetes + Metformin", item: funnel.adult_diabetes_and_metformin },
        { label: "HbA1c > 5.7% after first metformin", item: funnel.qualifying_post_metformin_hba1c_gt_5_7 },
      ]
    : [];

  const secondaryTemplates = (templatesRes.data?.templates ?? []).filter(
    (t) => t.template_id !== "metformin_hba1c"
  );

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Clinical Research Workspace</h1>
          <p className="page-subtitle">
            Deterministic SQL templates executed server-side. No arbitrary SQL and no row-level outputs.
          </p>
        </div>
        <div className="page-meta">
          <Button
            variant="secondary"
            onClick={() => {
              primaryRes.refetch();
              historyRes.refetch();
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            Re-run Query
          </Button>
        </div>
      </div>

      {/* Primary Research Question Card */}
      <section className="card stack-md">
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div style={{ maxWidth: 760 }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 600, color: "var(--color-primary-dark)", marginBottom: 8 }}>
              <FlaskConical size={14} aria-hidden="true" />
              PRIMARY COHORT QUESTION
            </div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, lineHeight: 1.4, color: "var(--color-text)" }}>
              &ldquo;How many patients aged 18 or over when they started metformin, with type 2 diabetes,
              had at least one HbA1c above 5.7% after their first metformin date?&rdquo;
            </h2>
          </div>
          <div
            style={{
              minWidth: 180,
              padding: "14px 18px",
              borderRadius: 10,
              background: "var(--color-bg)",
              border: "1px solid var(--color-border)",
              textAlign: "right",
            }}
          >
            <div className="stat-label">Qualifying Patients</div>
            <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: "-0.03em", color: cohort.suppressed ? "var(--color-warning)" : "var(--color-text)" }} className="tabular">
              {cohort.display_count}
            </div>
            <StatusBadge tone={cohort.suppressed ? "warning" : "success"} dot>
              {cohort.suppressed ? `Suppressed (<${cohort.suppression_threshold})` : `Threshold ≥ ${cohort.suppression_threshold}`}
            </StatusBadge>
          </div>
        </div>

        <div className="grid-3" style={{ paddingTop: 6, borderTop: "1px solid var(--color-border)" }}>
          <div>
            <div className="stat-label">Pipeline Run ID</div>
            <div className="mono" style={{ fontWeight: 600 }}>
              {qualityRes.data?.latest.run_id ?? "—"}
            </div>
          </div>
          <div>
            <div className="stat-label">Round-Trip Time (measured)</div>
            <div className="tabular" style={{ fontWeight: 600 }}>
              {primaryRes.elapsedMs !== null ? `${primaryRes.elapsedMs} ms` : "—"}
            </div>
          </div>
          <div>
            <div className="stat-label">Executed At</div>
            <div style={{ fontSize: 13 }}>{formatTimestamp(cohort.executed_at)}</div>
          </div>
        </div>

        {cohort.suppressed && (
          <div className="callout callout-warning" role="status">
            <strong>Privacy suppression active:</strong> Fewer than {cohort.suppression_threshold} distinct patients
            matched this cohort, so the exact count is withheld server-side to protect patient identity.
          </div>
        )}
      </section>

      <div className="grid-2">
        {/* Cohort Definition */}
        <section className="card stack-md">
          <div>
            <h3 className="card-title">Cohort Definition Rules</h3>
            <p className="card-description">Applied deterministically in DuckDB SQL (never computed in React or by an LLM).</p>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8, fontSize: 13.5 }}>
            <li><strong>Age at first metformin start:</strong> ≥ 18 years (exact calendar birthday & leap-year safe).</li>
            <li><strong>Type 2 diabetes:</strong> SNOMED <span className="mono">44054006</span> with description <span className="mono">&quot;Diabetes&quot;</span> on any date.</li>
            <li><strong>Index medication:</strong> Earliest <span className="mono">START</span> calendar date across normalized <span className="mono">metformin</span> rows.</li>
            <li><strong>HbA1c lab:</strong> LOINC <span className="mono">4548-4</span>, unit <span className="mono">%</span>, strictly <span className="mono">&gt; 5.7</span>.</li>
            <li><strong>Temporal rule:</strong> Observation calendar date strictly later (<span className="mono">&gt;</span>) than first metformin date.</li>
            <li><strong>Counting unit:</strong> Distinct patient (multiple qualifying labs counted once).</li>
          </ul>
          <div className="callout" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <span>
              <strong>Data-quality caveats:</strong> Exact duplicate observations (incl. HbA1c duplicates),
              inverted medication date ranges, and non-% HbA1c units are excluded prior to cohort evaluation.
            </span>
          </div>
        </section>

        {/* Cohort Funnel */}
        <section className="card stack-md">
          <div>
            <h3 className="card-title">Cohort Funnel Breakdown</h3>
            <p className="card-description">Step-by-step distinct patient counts (each step respects server-side &lt;10 suppression).</p>
          </div>
          <div>
            {funnelSteps.map((step) => {
              const pct =
                step.item.count !== null && maxFunnel > 0
                  ? Math.max((step.item.count / maxFunnel) * 100, step.item.count > 0 ? 2 : 0)
                  : 0;
              return (
                <div className="funnel-row" key={step.label}>
                  <span style={{ fontSize: 13 }}>{step.label}</span>
                  <div className="funnel-bar-track" aria-hidden="true">
                    <div className="funnel-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <strong className="tabular" style={{ textAlign: "right", fontSize: 13.5 }}>
                    {step.item.display_count}
                  </strong>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Approved Template Runner */}
      <section className="card stack-md">
        <div>
          <h3 className="card-title">Approved Aggregate Query Runner</h3>
          <p className="card-description">
            Execute parameterized backend templates via <span className="mono">POST /api/research/query</span>. Arbitrary SQL is rejected with HTTP 400.
          </p>
        </div>

        <form onSubmit={handleRunTemplate} className="stack-md">
          <div className="grid-4">
            <label className="field" style={{ gridColumn: "span 2" }}>
              <span className="field-label">Approved Query Template</span>
              <select
                className="select"
                value={selectedTemplate}
                onChange={(e) => {
                  setSelectedTemplate(e.target.value);
                  setCustomResult(null);
                  setCustomError(null);
                }}
              >
                {secondaryTemplates.map((t) => (
                  <option key={t.template_id} value={t.template_id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>

            {selectedTemplate === "count_by_condition" && (
              <label className="field" style={{ gridColumn: "span 2" }}>
                <span className="field-label">SNOMED Code (digits only)</span>
                <input className="input mono" value={codeParam} onChange={(e) => setCodeParam(e.target.value)} required />
              </label>
            )}

            {selectedTemplate === "count_by_generic_drug" && (
              <label className="field" style={{ gridColumn: "span 2" }}>
                <span className="field-label">Generic Drug Name</span>
                <input className="input" value={drugParam} onChange={(e) => setDrugParam(e.target.value)} required />
              </label>
            )}

            {selectedTemplate === "count_by_lab_threshold" && (
              <>
                <label className="field">
                  <span className="field-label">LOINC Code</span>
                  <input className="input mono" value={loincParam} onChange={(e) => setLoincParam(e.target.value)} required />
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label className="field">
                    <span className="field-label">Unit</span>
                    <input className="input" value={unitParam} onChange={(e) => setUnitParam(e.target.value)} required />
                  </label>
                  <label className="field">
                    <span className="field-label">&gt; Value</span>
                    <input className="input" type="number" step="0.1" value={minValParam} onChange={(e) => setMinValParam(e.target.value)} required />
                  </label>
                </div>
              </>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)" }}>
              Counts strictly below {templatesRes.data?.min_cohort_size ?? 10} are suppressed server-side.
            </div>
            <Button type="submit" variant="primary" loading={running}>
              <Play size={14} aria-hidden="true" />
              Run Approved Query
            </Button>
          </div>
        </form>

        {customError && <ErrorState title="Query rejected by server" message={customError} />}

        {customResult && (
          <div className="callout" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
            <div>
              <strong>Template Result:</strong>{" "}
              <span className="tabular" style={{ fontSize: 20, fontWeight: 700 }}>
                {customResult.data.display_count}
              </span>{" "}
              distinct patients{" "}
              <span style={{ fontSize: 12.5, opacity: 0.85 }}>
                ({customResult.elapsedMs} ms · query <span className="mono">{customResult.data.query_id}</span>)
              </span>
            </div>
            <StatusBadge tone={customResult.data.suppressed ? "warning" : "success"}>
              {customResult.data.suppressed ? "Suppressed (<10)" : "Released"}
            </StatusBadge>
          </div>
        )}
      </section>

      {/* Audit History */}
      <section className="stack-md">
        <h2 className="section-title" style={{ margin: 0 }}>Query Audit History</h2>
        {historyRes.error ? (
          <ErrorState message={historyRes.error} onRetry={historyRes.refetch} />
        ) : historyRes.data?.items.length ? (
          <DataTable
            columns={auditColumns}
            rows={historyRes.data.items}
            rowKey={(r) => r.query_id}
            pageSize={8}
          />
        ) : (
          <EmptyState
            title="No query history logged"
            description="Executed approved queries are logged here without exposing any patient identifiers."
          />
        )}
      </section>
    </div>
  );
}
