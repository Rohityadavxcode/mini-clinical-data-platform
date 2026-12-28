import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Code2, Copy, FlaskConical, Play, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { getSnapshotCatalog, isSnapshotModeActive } from "../services/api";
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
import { CountUp } from "../components/common/CountUp";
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
  const [searchParams, setSearchParams] = useSearchParams();
  const autoPresetRan = useRef(false);
  const primaryRes = useAsyncData((s) => fetchMetforminCohort(s), []);
  const templatesRes = useAsyncData((s) => fetchTemplates(s), []);
  const historyRes = useAsyncData((s) => fetchQueryHistory(30, s), []);
  const qualityRes = useAsyncData((s) => fetchQualitySummary(s), []);
  const catalog = getSnapshotCatalog();
  const snapshotMode = isSnapshotModeActive();

  const [selectedTemplate, setSelectedTemplate] = useState("count_by_condition");
  const [codeParam, setCodeParam] = useState("44054006");
  const [drugParam, setDrugParam] = useState("metformin");
  const [loincParam, setLoincParam] = useState("4548-4");
  const [unitParam, setUnitParam] = useState("%");
  const [minValParam, setMinValParam] = useState("5.7");
  const [running, setRunning] = useState(false);
  const [selectedFunnelIdx, setSelectedFunnelIdx] = useState(4);
  const [showSql, setShowSql] = useState(false);
  const [customResult, setCustomResult] = useState<{
    data: ResearchQueryResponse;
    elapsedMs: number;
  } | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);

  const runTemplateCall = async (templateId: string, params: Record<string, string | number>) => {
    setRunning(true);
    setCustomError(null);
    try {
      const res = await executeResearchTemplate(templateId, params);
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

  const handleRunTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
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
    await runTemplateCall(selectedTemplate, params);
  };

  const applyPreset = async (
    label: string,
    templateId: string,
    params: Record<string, string | number>
  ) => {
    setSelectedTemplate(templateId);
    if (templateId === "count_by_condition" && typeof params.code === "string") setCodeParam(params.code);
    if (templateId === "count_by_generic_drug" && typeof params.generic_name === "string") setDrugParam(params.generic_name);
    if (templateId === "count_by_lab_threshold") {
      setLoincParam(String(params.loinc_code ?? "4548-4"));
      setUnitParam(String(params.unit ?? "%"));
      setMinValParam(String(params.min_value ?? "5.7"));
    }
    notify("info", `Running preset: ${label}`);
    await runTemplateCall(templateId, params);
  };

  useEffect(() => {
    if (autoPresetRan.current || primaryRes.loading || !primaryRes.data) return;
    if (searchParams.get("preset") === "suppression") {
      autoPresetRan.current = true;
      setSearchParams({}, { replace: true });
      void applyPreset("HbA1c > 9.5% (<10 test)", "count_by_lab_threshold", {
        loinc_code: "4548-4",
        unit: "%",
        min_value: 9.5,
      });
    }
  }, [primaryRes.loading, primaryRes.data, searchParams, setSearchParams]);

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
        {
          label: "Total valid patients",
          rule: "All unique accepted rows in Gold patients table (zero duplicate IDs, valid BIRTHDATE).",
          item: funnel.total_patients,
        },
        {
          label: "Diabetes (SNOMED 44054006)",
          rule: "Exact match on conditions.code = '44054006' AND description = 'Diabetes' on any date.",
          item: funnel.diabetes_44054006,
        },
        {
          label: "Any metformin prescription",
          rule: "At least one medication row normalized to generic_name = 'metformin' (RxNorm 860975).",
          item: funnel.metformin_any,
        },
        {
          label: "Adult (≥18) + Diabetes + Metformin",
          rule: "Exact calendar age ≥ 18 on earliest metformin START date (leap-year birthday safe).",
          item: funnel.adult_diabetes_and_metformin,
        },
        {
          label: "HbA1c > 5.7% after first metformin",
          rule: "At least one LOINC 4548-4 (%) > 5.7 strictly after the first metformin calendar date.",
          item: funnel.qualifying_post_metformin_hba1c_gt_5_7,
        },
      ]
    : [];

  const handleCopySummary = () => {
    const text = `CLINIQ DATA — Primary Research Result\nQuestion: Patients >=18 at first metformin, Diabetes (44054006), HbA1c > 5.7% strictly after first metformin date.\nResult: ${cohort.display_count} distinct patients (suppressed=${cohort.suppressed}, threshold>=${cohort.suppression_threshold})\nRun ID: ${qualityRes.data?.latest.run_id ?? "n/a"} | Executed: ${cohort.executed_at}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    notify("success", "Research summary copied", "Ready to paste into your demo notes.");
  };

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
          <Button variant="secondary" onClick={handleCopySummary}>
            <Copy size={14} aria-hidden="true" />
            Copy Summary
          </Button>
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

      {/* Executive Hero Research Card */}
      <section className="hero-cohort stack-md">
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 20, flexWrap: "wrap" }}>
          <div style={{ maxWidth: 740 }}>
            <div className="hero-cohort-label" style={{ marginBottom: 12 }}>
              <FlaskConical size={13} aria-hidden="true" />
              PRIMARY COHORT QUESTION · DETERMINISTIC DUCKDB SQL
            </div>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 600, lineHeight: 1.45, color: "#f8fafc" }}>
              &ldquo;How many patients aged 18 or over when they started metformin, with type 2 diabetes,
              had at least one HbA1c above 5.7% after their first metformin date?&rdquo;
            </h2>
          </div>
          <div className="hero-cohort-kpi">
            <div style={{ fontSize: 12, color: "#cbd5e1", fontWeight: 500 }}>Qualifying Distinct Patients</div>
            <div
              style={{
                fontSize: 40,
                fontWeight: 700,
                letterSpacing: "-0.04em",
                lineHeight: 1.15,
                margin: "4px 0 8px",
                color: cohort.suppressed ? "#fde68a" : "#ffffff",
              }}
              className="tabular"
            >
              {cohort.count !== null ? <CountUp value={cohort.count} /> : cohort.display_count}
            </div>
            <span
              className="badge"
              style={{
                background: cohort.suppressed ? "rgba(217, 119, 6, 0.25)" : "rgba(22, 163, 74, 0.25)",
                color: cohort.suppressed ? "#fde68a" : "#bbf7d0",
                borderColor: cohort.suppressed ? "rgba(253, 230, 138, 0.35)" : "rgba(187, 247, 208, 0.35)",
              }}
            >
              <span className="badge-dot" aria-hidden="true" />
              {cohort.suppressed ? `Suppressed (<${cohort.suppression_threshold})` : `Threshold ≥ ${cohort.suppression_threshold}`}
            </span>
          </div>
        </div>

        <div className="hero-cohort-meta">
          <div>
            <div style={{ fontSize: 11.5, color: "#94a3b8" }}>Pipeline Run ID</div>
            <div className="mono" style={{ fontWeight: 600, color: "#f8fafc", marginTop: 2 }}>
              {qualityRes.data?.latest.run_id ?? "—"}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11.5, color: "#94a3b8" }}>Round-Trip Latency (measured)</div>
            <div className="tabular" style={{ fontWeight: 600, color: "#f8fafc", marginTop: 2 }}>
              {primaryRes.elapsedMs !== null ? `${primaryRes.elapsedMs} ms` : "—"}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 11.5, color: "#94a3b8" }}>Executed At</div>
              <div style={{ fontSize: 13, color: "#e2e8f0", marginTop: 2 }}>{formatTimestamp(cohort.executed_at)}</div>
            </div>
            <button
              type="button"
              onClick={() => setShowSql((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 11px",
                borderRadius: 8,
                background: showSql ? "rgba(56, 189, 248, 0.25)" : "rgba(255, 255, 255, 0.08)",
                border: "1px solid rgba(148, 163, 184, 0.3)",
                color: "#f8fafc",
                fontSize: 12,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              <Code2 size={14} aria-hidden="true" />
              {showSql ? "Hide SQL" : "Inspect DuckDB SQL"}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {showSql && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              style={{ overflow: "hidden" }}
            >
              <pre className="code-panel" style={{ background: "rgba(2, 6, 23, 0.72)", borderColor: "rgba(148, 163, 184, 0.22)" }}>
{`-- Parameterized DuckDB SQL executed server-side (queries/templates.py)
WITH diabetes_patients AS (
  SELECT DISTINCT patient_pid FROM conditions
  WHERE code = ? AND description = ?               -- '44054006', 'Diabetes'
),
first_metformin AS (
  SELECT patient_pid, MIN(start_date) AS first_metformin_date
  FROM medications WHERE generic_name = 'metformin'
  GROUP BY patient_pid
),
metformin_with_age AS (
  SELECT fm.patient_pid, fm.first_metformin_date,
    date_diff('year', p.birth_date, fm.first_metformin_date)
    - CASE WHEN (month(fm.first_metformin_date), day(fm.first_metformin_date))
              < (month(p.birth_date), day(p.birth_date)) THEN 1 ELSE 0 END AS age
  FROM first_metformin fm INNER JOIN patients p ON p.patient_pid = fm.patient_pid
)
SELECT COUNT(DISTINCT qc.patient_pid)
FROM metformin_with_age qc
INNER JOIN diabetes_patients dp ON dp.patient_pid = qc.patient_pid
INNER JOIN observations o ON o.patient_pid = qc.patient_pid
WHERE qc.age >= ?                                  -- 18
  AND o.loinc_code = ? AND o.unit = ?              -- '4548-4', '%'
  AND o.value_num > ?                              -- 5.7
  AND o.obs_date > qc.first_metformin_date;        -- strictly later calendar day`}
              </pre>
            </motion.div>
          )}
        </AnimatePresence>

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

        {/* Interactive Cohort Funnel */}
        <section className="card stack-md">
          <div>
            <h3 className="card-title">Interactive Cohort Funnel</h3>
            <p className="card-description">Click any step to inspect the exact inclusion rule applied.</p>
          </div>
          <div>
            {funnelSteps.map((step, idx) => {
              const pct =
                step.item.count !== null && maxFunnel > 0
                  ? Math.max((step.item.count / maxFunnel) * 100, step.item.count > 0 ? 2 : 0)
                  : 0;
              return (
                <button
                  key={step.label}
                  type="button"
                  className={`funnel-step-btn ${selectedFunnelIdx === idx ? "active" : ""}`}
                  onClick={() => setSelectedFunnelIdx(idx)}
                >
                  <div className="funnel-row" style={{ padding: 0 }}>
                    <span style={{ fontSize: 13, fontWeight: selectedFunnelIdx === idx ? 600 : 400 }}>{step.label}</span>
                    <div className="funnel-bar-track" aria-hidden="true">
                      <motion.div
                        className="funnel-bar-fill"
                        initial={{ width: 0 }}
                        animate={{ width: `${pct}%` }}
                        transition={{ duration: 0.45, delay: idx * 0.04, ease: "easeOut" }}
                      />
                    </div>
                    <strong className="tabular" style={{ textAlign: "right", fontSize: 13.5 }}>
                      {step.item.display_count}
                    </strong>
                  </div>
                </button>
              );
            })}
          </div>
          {funnelSteps[selectedFunnelIdx] && (
            <div style={{ padding: "10px 12px", borderRadius: 8, background: "var(--color-bg)", border: "1px solid var(--color-border)", fontSize: 12.5, color: "var(--color-text-secondary)" }}>
              <strong style={{ color: "var(--color-text)" }}>{funnelSteps[selectedFunnelIdx].label}:</strong>{" "}
              {funnelSteps[selectedFunnelIdx].rule}
            </div>
          )}
        </section>
      </div>

      {/* Approved Template Runner */}
      <section className="card stack-md">
        <div>
          <h3 className="card-title">Approved Aggregate Query Runner</h3>
          <p className="card-description">
            Try a one-click preset or run parameterized templates via <span className="mono">POST /api/research/query</span>. Arbitrary SQL returns HTTP 400.
          </p>
        </div>

        <div className="chip-row" aria-label="Quick query presets">
          <span style={{ fontSize: 12, color: "var(--color-text-secondary)", display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Sparkles size={13} aria-hidden="true" /> Presets:
          </span>
          <button type="button" className="chip" disabled={running} onClick={() => applyPreset("Diabetes 44054006", "count_by_condition", { code: "44054006" })}>
            Diabetes (44054006)
          </button>
          <button type="button" className="chip" disabled={running} onClick={() => applyPreset("Prediabetes 15777000", "count_by_condition", { code: "15777000" })}>
            Prediabetes (15777000)
          </button>
          <button type="button" className="chip" disabled={running} onClick={() => applyPreset("Metformin", "count_by_generic_drug", { generic_name: "metformin" })}>
            Metformin
          </button>
          <button type="button" className="chip" disabled={running} onClick={() => applyPreset("HbA1c > 6.5%", "count_by_lab_threshold", { loinc_code: "4548-4", unit: "%", min_value: 6.5 })}>
            HbA1c &gt; 6.5%
          </button>
          <button type="button" className="chip" disabled={running} onClick={() => applyPreset("HbA1c > 9.5% (<10 test)", "count_by_lab_threshold", { loinc_code: "4548-4", unit: "%", min_value: 9.5 })}>
            HbA1c &gt; 9.5% (suppression test)
          </button>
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
                <span className="field-label">SNOMED Code (digits only — pick or type)</span>
                <input
                  className="input mono"
                  list="snomed-code-suggestions"
                  value={codeParam}
                  onChange={(e) => setCodeParam(e.target.value)}
                  required
                />
                <datalist id="snomed-code-suggestions">
                  {(catalog?.conditions ?? [
                    { code: "44054006", label: "Diabetes", patient_count: 0 },
                    { code: "15777000", label: "Prediabetes", patient_count: 0 },
                  ]).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </datalist>
              </label>
            )}

            {selectedTemplate === "count_by_generic_drug" && (
              <label className="field" style={{ gridColumn: "span 2" }}>
                <span className="field-label">Generic Drug Name (pick or type)</span>
                <input
                  className="input"
                  list="generic-drug-suggestions"
                  value={drugParam}
                  onChange={(e) => setDrugParam(e.target.value)}
                  required
                />
                <datalist id="generic-drug-suggestions">
                  {(catalog?.drugs ?? [{ generic_name: "metformin", patient_count: 0 }]).map((d) => (
                    <option key={d.generic_name} value={d.generic_name} />
                  ))}
                </datalist>
              </label>
            )}

            {selectedTemplate === "count_by_lab_threshold" && (
              <>
                <label className="field">
                  <span className="field-label">LOINC Code (pick or type)</span>
                  <input
                    className="input mono"
                    list="loinc-code-suggestions"
                    value={loincParam}
                    onChange={(e) => {
                      const next = e.target.value;
                      setLoincParam(next);
                      const matched = catalog?.labs.find((l) => l.loinc_code === next.trim());
                      if (matched) setUnitParam(matched.unit);
                    }}
                    required
                  />
                  <datalist id="loinc-code-suggestions">
                    <option value="4548-4">Hemoglobin A1c (%)</option>
                    {(catalog?.labs ?? [])
                      .filter((l) => l.loinc_code !== "4548-4")
                      .map((l) => (
                        <option key={`${l.loinc_code}-${l.unit}`} value={l.loinc_code}>
                          {l.label} ({l.unit})
                        </option>
                      ))}
                  </datalist>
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
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {snapshotMode && <StatusBadge tone="info">Verified Snapshot</StatusBadge>}
              <StatusBadge tone={customResult.data.suppressed ? "warning" : "success"}>
                {customResult.data.suppressed ? "Suppressed (<10)" : "Released"}
              </StatusBadge>
            </div>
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
