import { useState } from "react";
import { motion } from "framer-motion";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity as ActivityIcon,
  HeartPulse,
  Lock,
  Pill,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { fetchPopulationAnalytics } from "../services/analytics";
import { useAsyncData } from "../hooks/useAsyncData";
import type { AnalyticsBucket, AnalyticsCohortScope } from "../types/api";
import { formatNumber, formatPercent } from "../utils/format";
import { CountUp } from "../components/common/CountUp";
import {
  Button,
  ChartCard,
  ErrorState,
  LoadingSkeleton,
  StatCard,
  StatusBadge,
} from "../components/common/ui";

const COHORT_OPTIONS: Array<{ id: AnalyticsCohortScope; label: string; hint: string }> = [
  { id: "all", label: "All Patients", hint: "Full Gold population" },
  { id: "diabetes_metformin", label: "Adult DM + Metformin", hint: "Age ≥18 + Diabetes 44054006 + metformin" },
  { id: "qualifying_hba1c", label: "Qualifying HbA1c > 5.7%", hint: "Primary hackathon cohort" },
];

const PIE_COLORS = ["#2563eb", "#0ea5e9", "#6366f1", "#14b8a6", "#f59e0b"];
const TOOLTIP_STYLE = {
  background: "#0f172a",
  border: "1px solid #1e293b",
  borderRadius: 8,
  color: "#f8fafc",
  fontSize: 12,
};

function SuppressedBadges({ buckets }: { buckets: AnalyticsBucket[] }) {
  const hidden = buckets.filter((b) => b.suppressed);
  if (hidden.length === 0) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
      {hidden.map((b) => (
        <StatusBadge key={b.label} tone="warning">
          <Lock size={11} aria-hidden="true" />
          {b.label}: {b.display_count} (suppressed)
        </StatusBadge>
      ))}
    </div>
  );
}

function DemographicTableCard({ title, rows }: { title: string; rows: AnalyticsBucket[] }) {
  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 10 }}>{title}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {rows.map((row) => (
          <div
            key={row.label}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              fontSize: 13,
              paddingBottom: 7,
              borderBottom: "1px solid var(--color-border)",
            }}
          >
            <span style={{ color: "var(--color-text)" }}>{row.label}</span>
            {row.suppressed ? (
              <StatusBadge tone="warning">
                <Lock size={11} aria-hidden="true" />
                {row.display_count}
              </StatusBadge>
            ) : (
              <strong className="tabular">{formatNumber(row.count)}</strong>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PatientAnalytics() {
  const [cohort, setCohort] = useState<AnalyticsCohortScope>("all");
  const analyticsRes = useAsyncData((signal) => fetchPopulationAnalytics(cohort, signal), [cohort]);

  const data = analyticsRes.data;

  const released = (buckets: AnalyticsBucket[]) =>
    buckets
      .filter((b) => !b.suppressed && b.count !== null)
      .map((b) => ({
        name: b.label.length > 30 ? `${b.label.slice(0, 29)}…` : b.label,
        fullName: b.label,
        count: b.count as number,
      }));

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">Patient Population Analytics</h1>
          <p className="page-subtitle">
            Analyze demographics, HbA1c control, comorbidities, and polypharmacy across cohorts — zero individual records exposed.
          </p>
        </div>
        <div className="page-meta">
          <StatusBadge tone="success" dot>
            Aggregate-Only · Floor ≥ {data?.suppression_threshold ?? 10}
          </StatusBadge>
          <Button variant="secondary" onClick={analyticsRes.refetch}>
            <RefreshCw size={14} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Privacy Guarantee Strip */}
      <div className="judge-banner">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10, maxWidth: 680 }}>
          <ShieldCheck size={18} style={{ color: "var(--color-primary-dark)", flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div style={{ fontSize: 13 }}>
            <strong>Privacy-by-Design Analytics:</strong> Individual patient profiles are blocked per hackathon rules.
            Every demographic, lab, diagnosis, and medication bucket with fewer than{" "}
            <strong>{data?.suppression_threshold ?? 10}</strong> patients is automatically suppressed server-side as{" "}
            <span className="mono">&lt;{data?.suppression_threshold ?? 10}</span>.
          </div>
        </div>
        <div className="chip-row" role="tablist" aria-label="Select patient cohort scope">
          {COHORT_OPTIONS.map((opt) => {
            const active = cohort === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={opt.hint}
                className={`pill-tab ${active ? "active" : ""}`}
                onClick={() => setCohort(opt.id)}
              >
                {active && (
                  <motion.span
                    layoutId="analytics-cohort-pill"
                    className="pill-tab-bg"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  />
                )}
                <span className="pill-tab-label">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {analyticsRes.loading && !data ? (
        <LoadingSkeleton cards={4} />
      ) : analyticsRes.error ? (
        <ErrorState message={analyticsRes.error} onRetry={analyticsRes.refetch} />
      ) : data ? (
        <>
          {/* KPI Summary */}
          <div className="grid-4">
            <StatCard
              label="Distinct Patients"
              value={
                data.summary.total_patients.count !== null ? (
                  <CountUp value={data.summary.total_patients.count} />
                ) : (
                  data.summary.total_patients.display_count
                )
              }
              hint={COHORT_OPTIONS.find((o) => o.id === cohort)?.hint ?? ""}
              icon={<Users size={16} />}
            />
            <StatCard
              label="HbA1c Tested"
              value={
                data.summary.hba1c_tested_patients.count !== null &&
                data.summary.total_patients.count
                  ? formatPercent(
                      data.summary.hba1c_tested_patients.count,
                      data.summary.total_patients.count
                    )
                  : data.summary.hba1c_tested_patients.display_count
              }
              hint={`${data.summary.hba1c_tested_patients.display_count} patients with LOINC 4548-4`}
              icon={<ActivityIcon size={16} />}
            />
            <StatCard
              label="Avg Distinct Drugs"
              value={
                data.summary.avg_distinct_drugs !== null
                  ? data.summary.avg_distinct_drugs.toFixed(1)
                  : "—"
              }
              hint="Normalized generic ingredients / patient"
              icon={<Pill size={16} />}
            />
            <StatCard
              label="Avg Diagnoses / Patient"
              value={
                data.summary.avg_conditions !== null
                  ? data.summary.avg_conditions.toFixed(1)
                  : "—"
              }
              hint={
                data.summary.avg_hba1c_pct !== null
                  ? `Mean HbA1c: ${data.summary.avg_hba1c_pct.toFixed(2)}%`
                  : "Mean HbA1c suppressed"
              }
              icon={<HeartPulse size={16} />}
            />
          </div>

          {/* Age Distribution + Gender & Vital Status */}
          <div className="grid-2">
            <ChartCard
              title="Age Band Distribution"
              description={
                data.date_shift_enabled
                  ? "Computed from Gold dates (date shift ON: ±0.5 yr jitter possible for alive patients)."
                  : "Computed from exact calendar birth/death dates."
              }
            >
              <div style={{ width: "100%", height: 250 }}>
                <ResponsiveContainer>
                  <BarChart data={released(data.demographics.age_bands)} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                    <defs>
                      <linearGradient id="ageBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2563eb" stopOpacity={1} />
                        <stop offset="100%" stopColor="#0ea5e9" stopOpacity={0.85} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(v: number) => formatNumber(v)} contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "#e2e8f0" }} />
                    <Bar dataKey="count" name="Patients" fill="url(#ageBarGrad)" radius={[7, 7, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <SuppressedBadges buckets={data.demographics.age_bands} />
            </ChartCard>

            <ChartCard
              title="Gender & Vital Status"
              description="Aggregate splits inside the selected cohort (suppressed if <10)."
            >
              <div className="grid-2" style={{ gap: 8 }}>
                <div style={{ height: 220 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--color-text-secondary)", textAlign: "center" }}>
                    Gender
                  </div>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie
                        data={released(data.demographics.gender)}
                        dataKey="count"
                        nameKey="name"
                        innerRadius={46}
                        outerRadius={72}
                        paddingAngle={3}
                      >
                        {released(data.demographics.gender).map((_, i) => (
                          <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v: number) => formatNumber(v)} contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "#e2e8f0" }} />
                      <Legend wrapperStyle={{ fontSize: 11.5 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div style={{ height: 220 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--color-text-secondary)", textAlign: "center" }}>
                    Vital Status
                  </div>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie
                        data={released(data.demographics.vital_status)}
                        dataKey="count"
                        nameKey="name"
                        innerRadius={46}
                        outerRadius={72}
                        paddingAngle={3}
                      >
                        {released(data.demographics.vital_status).map((entry, i) => (
                          <Cell key={i} fill={entry.name === "Alive" ? "#16a34a" : "#64748b"} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v: number) => formatNumber(v)} contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "#e2e8f0" }} />
                      <Legend wrapperStyle={{ fontSize: 11.5 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <SuppressedBadges buckets={[...data.demographics.gender, ...data.demographics.vital_status]} />
            </ChartCard>
          </div>

          {/* HbA1c Control Bands + Polypharmacy */}
          <div className="grid-2">
            <ChartCard
              title="HbA1c Clinical Control Bands (LOINC 4548-4, %)"
              description="Distinct patients ever reaching each glycemic range. Small bands show live <10 suppression."
            >
              <div style={{ width: "100%", height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={released(data.clinical.hba1c_bands)} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(v: number) => formatNumber(v)} contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "#e2e8f0" }} />
                    <Bar dataKey="count" name="Distinct Patients" radius={[7, 7, 0, 0]}>
                      {released(data.clinical.hba1c_bands).map((entry, i) => (
                        <Cell
                          key={i}
                          fill={
                            entry.fullName.startsWith("<5.7")
                              ? "#16a34a"
                              : entry.fullName.startsWith("5.7")
                                ? "#f59e0b"
                                : "#dc2626"
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <SuppressedBadges buckets={data.clinical.hba1c_bands} />
            </ChartCard>

            <ChartCard
              title="Polypharmacy Load (Distinct Generic Drugs / Patient)"
              description="Distribution of unique normalized medications prescribed per patient."
            >
              <div style={{ width: "100%", height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={released(data.clinical.polypharmacy)} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                    <defs>
                      <linearGradient id="polyGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#6366f1" stopOpacity={1} />
                        <stop offset="100%" stopColor="#2563eb" stopOpacity={0.85} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(v: number) => formatNumber(v)} contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "#e2e8f0" }} />
                    <Bar dataKey="count" name="Patients" fill="url(#polyGrad)" radius={[7, 7, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <SuppressedBadges buckets={data.clinical.polypharmacy} />
            </ChartCard>
          </div>

          {/* Top Comorbidities + Top Generic Meds */}
          <div className="grid-2">
            <ChartCard
              title="Top Comorbidities & Diagnoses"
              description="Distinct patients per SNOMED condition code inside selected cohort."
            >
              <div style={{ width: "100%", height: 300 }}>
                <ResponsiveContainer>
                  <BarChart
                    data={released(data.clinical.top_conditions)}
                    layout="vertical"
                    margin={{ top: 4, right: 18, left: 8, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 11.5, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={165}
                      tick={{ fontSize: 11.5, fill: "#0f172a" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(v: number) => formatNumber(v)}
                      labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName ?? ""}
                      contentStyle={TOOLTIP_STYLE}
                      itemStyle={{ color: "#e2e8f0" }}
                    />
                    <Bar dataKey="count" name="Patients" fill="#2563eb" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <SuppressedBadges buckets={data.clinical.top_conditions} />
            </ChartCard>

            <ChartCard
              title="Top Normalized Generic Medications"
              description="Distinct patients prescribed each normalized generic ingredient."
            >
              <div style={{ width: "100%", height: 300 }}>
                <ResponsiveContainer>
                  <BarChart
                    data={released(data.clinical.top_medications)}
                    layout="vertical"
                    margin={{ top: 4, right: 18, left: 8, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 11.5, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={150}
                      tick={{ fontSize: 11.5, fill: "#0f172a" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(v: number) => formatNumber(v)}
                      labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName ?? ""}
                      contentStyle={TOOLTIP_STYLE}
                      itemStyle={{ color: "#e2e8f0" }}
                    />
                    <Bar dataKey="count" name="Patients" fill="#0ea5e9" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <SuppressedBadges buckets={data.clinical.top_medications} />
            </ChartCard>
          </div>

          {/* Privacy-Safe Demographics Breakdown */}
          <section className="stack-md">
            <h2 className="section-title" style={{ margin: 0 }}>
              Demographics Summary (Live &lt;{data.suppression_threshold} Suppression)
            </h2>
            <div className="grid-3">
              <DemographicTableCard title="Race" rows={data.demographics.race} />
              <DemographicTableCard title="Ethnicity" rows={data.demographics.ethnicity} />
              <DemographicTableCard title="Marital Status" rows={data.demographics.marital} />
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
