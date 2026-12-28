import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  FlaskConical,
  LayoutDashboard,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { mountShowcaseEngine } from "../components/showcase/showcaseEngine";
import { useAsyncData } from "../hooks/useAsyncData";
import { fetchPipelineStatus } from "../services/pipeline";
import { fetchQualitySummary } from "../services/quality";
import { formatTimestamp } from "../utils/format";
import "../styles/showcase.css";

const PHONE_QUERY = "(max-width: 759px), (pointer: coarse)";

function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function FlipStat({ value, label, delay = 0 }: { value: string; label: string; delay?: number }) {
  return (
    <div>
      <b>
        {value.split("").map((ch, idx) => (
          <i key={`${idx}-${ch}`} style={{ animationDelay: `${delay + idx * 0.055}s` }}>
            {ch}
          </i>
        ))}
      </b>
      <small>{label}</small>
    </div>
  );
}

const SECTION_LABELS = [
  "Hero",
  "Medallion Architecture",
  "RxNorm Normalization",
  "Quality Gate",
  "Clinical SQL & Cohorts",
  "Privacy Guarantees",
  "Live Run Hub",
];

const QUICK_ROUTES = [
  { to: "/overview", label: "Overview", icon: LayoutDashboard },
  { to: "/pipeline", label: "Data Pipeline", icon: Activity },
  { to: "/quality", label: "Data Quality", icon: SlidersHorizontal },
  { to: "/research", label: "Research SQL", icon: FlaskConical },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/privacy", label: "Privacy", icon: ShieldCheck },
  { to: "/assistant", label: "AI Assistant", icon: Bot },
];

export default function Showcase() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [isPhone, setIsPhone] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(PHONE_QUERY).matches : false
  );
  const [showIntro, setShowIntro] = useState(
    () =>
      typeof window !== "undefined" &&
      !window.location.hash &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const [boardTab, setBoardTab] = useState<"tables" | "meds">("tables");

  const statusQuery = useAsyncData((signal) => fetchPipelineStatus(signal), []);
  const qualityQuery = useAsyncData((signal) => fetchQualitySummary(signal), []);

  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const onChange = () => setIsPhone(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!showIntro) return;
    const timer = window.setTimeout(() => setShowIntro(false), 1450);
    return () => window.clearTimeout(timer);
  }, [showIntro]);

  useEffect(() => {
    if (!rootRef.current) return;
    return mountShowcaseEngine({
      root: rootRef.current,
      isPhone,
      introActive: showIntro,
    });
    // Mount once per viewport-class change; introActive intentionally captured on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPhone]);

  useEffect(() => {
    document.documentElement.classList.add("cq-html-mode");
    document.body.classList.add("cq-html-mode");
    return () => {
      document.documentElement.classList.remove("cq-html-mode");
      document.body.classList.remove("cq-html-mode");
    };
  }, []);

  useEffect(() => {
    if (window.location.hash.startsWith("#cq-s")) {
      const id = window.location.hash.slice(1);
      requestAnimationFrame(() => {
        rootRef.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: "instant" as ScrollBehavior });
      });
    }
  }, []);

  // Derive live verified metrics (with graceful verified defaults while loading)
  const latestQuality = qualityQuery.data?.latest;
  const totals = latestQuality?.totals;
  const tables = latestQuality?.gold_row_counts ?? statusQuery.data?.gold_database?.tables ?? {};
  const topMeds = statusQuery.data?.gold_database?.top_generic_medications ?? [];
  const funnel = latestQuality?.primary_query?.funnel;
  const medNorm = latestQuality?.tables?.medications?.drug_normalization;
  const hba1cRows = latestQuality?.tables?.observations?.hba1c_accepted_rows;

  const inputRows = totals?.input_rows ?? 1_891_032;
  const acceptedRows = totals?.accepted_rows ?? 1_889_713;
  const rejectedRows = totals?.rejected_rows ?? 1_319;
  const duplicateRows = totals?.duplicate_rows ?? 1_249;
  const invertedDates = totals?.inverted_dates ?? 70;
  const patientsCount = tables.patients ?? 3_539;
  const rxMapped = medNorm?.rxnorm_map ?? 363_087;
  const cleanPct = inputRows > 0 ? ((acceptedRows / inputRows) * 100).toFixed(2) : "99.93";
  const cohortCount = funnel?.qualifying_post_metformin_hba1c_gt_5_7?.display_count ?? "66";
  const runId = latestQuality?.run_id ?? statusQuery.data?.latest?.run_id ?? "fd9923a18950";
  const dateShiftDays = latestQuality?.date_shift_max_days ?? 180;
  const dateShiftOn = latestQuality?.date_shift_enabled ?? true;
  const threshold = latestQuality?.primary_query?.suppression_threshold ?? 10;

  const orbitCards = useMemo(
    () => [
      { tag: "Floor", value: `≥${threshold}`, label: "Small-cell privacy suppression" },
      { tag: "Gold", value: compact(acceptedRows), label: "Verified clean rows" },
      { tag: "Patients", value: patientsCount.toLocaleString(), label: "HMAC pseudonymized" },
      { tag: "RxNorm", value: compact(rxMapped), label: "Medications normalized" },
      { tag: "Shift", value: `±${dateShiftDays}d`, label: "Per-patient date shift" },
      { tag: "Caught", value: duplicateRows.toLocaleString(), label: "Duplicate rows blocked" },
      { tag: "Dates", value: String(invertedDates), label: "Inverted dates rejected" },
      { tag: "Diabetes", value: funnel?.diabetes_44054006?.display_count ?? "382", label: "SNOMED 44054006" },
      { tag: "HbA1c", value: compact(hba1cRows ?? 31_233), label: "Accepted lab rows" },
      { tag: "Cohort", value: cohortCount, label: "Post-metformin > 5.7%" },
    ],
    [
      threshold,
      acceptedRows,
      patientsCount,
      rxMapped,
      dateShiftDays,
      duplicateRows,
      invertedDates,
      funnel,
      hba1cRows,
      cohortCount,
    ]
  );

  const funnelSteps = useMemo(() => {
    const total = funnel?.total_patients?.count ?? patientsCount;
    const rows = [
      { label: "Total pseudonymized patients", count: total, gold: false },
      {
        label: "Diabetes diagnosis (SNOMED 44054006)",
        count: funnel?.diabetes_44054006?.count ?? 382,
        gold: false,
      },
      {
        label: "Adult Diabetes + Metformin (≥18y)",
        count: funnel?.adult_diabetes_and_metformin?.count ?? 215,
        gold: false,
      },
      {
        label: "Post-start HbA1c > 5.7% (LOINC 4548-4)",
        count: funnel?.qualifying_post_metformin_hba1c_gt_5_7?.count ?? 66,
        gold: true,
      },
    ];
    return rows.map((r) => ({
      ...r,
      pct: total > 0 ? Math.max(4, Math.min(100, (r.count / total) * 100)) : 4,
    }));
  }, [funnel, patientsCount]);

  const tableRows = useMemo(() => {
    const entries = Object.entries(tables);
    if (entries.length === 0) {
      return [
        { name: "observations", badge: "OB", rows: 1_479_160 },
        { name: "medications", badge: "MD", rows: 371_140 },
        { name: "conditions", badge: "CN", rows: 35_874 },
        { name: "patients", badge: "PT", rows: 3_539 },
      ];
    }
    return entries
      .sort((a, b) => b[1] - a[1])
      .map(([name, rows]) => ({
        name,
        badge: name.slice(0, 2).toUpperCase(),
        rows,
      }));
  }, [tables]);

  const medRows = useMemo(
    () =>
      topMeds.slice(0, 8).map((m) => ({
        name: m.generic_name,
        badge: m.generic_name
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() ?? "")
          .join(""),
        rows: m.rows,
      })),
    [topMeds]
  );

  const jumpTo = (index: number) => {
    const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth";
    rootRef.current?.querySelector(`#cq-s${index}`)?.scrollIntoView({ behavior });
  };

  return (
    <div
      ref={rootRef}
      className={["cq-showcase", showIntro ? "cq-intro" : "", isPhone ? "cq-lite" : ""].filter(Boolean).join(" ")}
    >
      {/* Intro reveal */}
      {showIntro && (
        <>
          <div id="cq-intro" aria-hidden="true">
            <div className="cq-intro-card">
              <div className="cq-intro-badge">C</div>
              <h2>CLINIQ DATA</h2>
              <p>Privacy-first clinical intelligence</p>
            </div>
          </div>
          <button id="cq-skip" type="button" onClick={() => setShowIntro(false)}>
            Skip intro
          </button>
        </>
      )}

      {/* Dual canvas background layers */}
      <div className="cq-bg-layer" aria-hidden="true" />
      <canvas id="cq-gl" className="cq-layer" aria-hidden="true" />
      <canvas id="cq-suck" className="cq-layer" aria-hidden="true" />

      {/* Top Glass Navbar */}
      <nav className="cq-top" id="cq-nav" aria-label="Showcase navigation">
        <div className="cq-in">
          <Link className="cq-brand" to="/">
            <span className="cq-brand-mark" aria-hidden="true">
              C
            </span>
            <span>CLINIQ DATA</span>
            <span className="cq-brand-sub">Interactive Tour</span>
          </Link>

          <div className="cq-nav-right">
            <Link className="cq-reg" to="/overview">
              <span>Open Dashboard</span>
              <small>{cleanPct}% clean</small>
            </Link>
          </div>
        </div>
      </nav>

      {/* Right-side Dot Navigator */}
      <div className="cq-dots" id="cq-dots" aria-label="Section navigation">
        {SECTION_LABELS.map((label, idx) => (
          <button key={label} type="button" aria-label={`Go to ${label}`} onClick={() => jumpTo(idx)} />
        ))}
      </div>

      <main>
        {/* S0: Hero — Spiral Galaxy */}
        <section id="cq-s0" className="cq-sec on">
          <div>
            <span className="cq-pre">
              <b>Run {runId.slice(0, 8)}</b> Aggregate-only{!isPhone && " · Zero PII exposed"}
            </span>
            <h1>
              CLINIQ
              <br />
              <span className="cq-hk">DATA</span>
            </h1>
            <p className="cq-sub">
              Raw clinical records transformed into research-ready cohorts.{" "}
              <strong>Every number guarded by a ≥{threshold} privacy floor.</strong>
            </p>

            <div className="cq-stats" aria-label="Key verified metrics">
              <FlipStat value={compact(inputRows)} label="raw rows" delay={0.1} />
              <FlipStat value={patientsCount.toLocaleString()} label="patients" delay={0.22} />
              <FlipStat value={`${cleanPct}%`} label="clean rate" delay={0.34} />
              <FlipStat value={cohortCount} label="study cohort" delay={0.46} />
            </div>

            <div className="cq-row">
              <button type="button" className="cq-btn" onClick={() => jumpTo(6)}>
                Inspect Live Run <ArrowRight size={17} aria-hidden="true" />
              </button>
              <Link className="cq-btn ghost" to="/overview">
                Open Full Dashboard
              </Link>
            </div>
            <p className="cq-hint">
              {isPhone ? "Scroll to explore the platform ↓" : "Scroll to morph the data engine ↓ · Click anywhere for a ripple"}
            </p>
          </div>
        </section>

        {/* S1: Medallion Layers */}
        <section id="cq-s1" className="cq-sec cq-side">
          <div>
            <h2>
              {compact(inputRows)} rows.
              <br />
              <em>Zero guesswork.</em>
            </h2>
            <p className="cq-sub">
              Four clinical CSV sources stream through <strong>Bronze → Silver → Gold</strong> Parquet layers
              directly into an audited DuckDB warehouse.
            </p>
          </div>
        </section>

        {/* S2: RxNorm Microchip */}
        <section id="cq-s2" className="cq-sec cq-side">
          <div>
            <h2>
              Raw chaos.
              <br />
              <em>Clean gold.</em>
            </h2>
            <p className="cq-sub">
              <strong>{rxMapped.toLocaleString()} medication rows</strong> mapped to standardized RxNorm generic
              ingredients automatically—no manual cleanup scripts.
            </p>
          </div>
        </section>

        {/* S3: Privacy Shield + 5-step Timeline */}
        <section id="cq-s3" className="cq-sec cq-side">
          <div>
            <h2>
              <em>{rejectedRows.toLocaleString()} anomalies</em>
              <br />
              caught &amp; logged.
            </h2>
            <div className="cq-tl">
              <div data-step="01">
                <b>Ingest</b>
                Bronze Parquet snapshots
              </div>
              <div data-step="02">
                <b>Dedupe</b>
                {duplicateRows.toLocaleString()} duplicate rows dropped
              </div>
              <div data-step="03">
                <b>Validate</b>
                {invertedDates} inverted dates flagged
              </div>
              <div data-step="04">
                <b>De-Identify</b>
                HMAC IDs + ±{dateShiftDays}d shift
              </div>
              <div data-step="05">
                <b>Publish</b>
                Gold DuckDB + audit log
              </div>
            </div>
          </div>
        </section>

        {/* S4: DNA Double Helix */}
        <section id="cq-s4" className="cq-sec cq-side">
          <div>
            <h2>
              Sub-second
              <br />
              <em>cohort queries.</em>
            </h2>
            <p className="cq-sub">
              Parameterized SQL templates run against DuckDB for conditions, generics, and HbA1c lab thresholds—with{" "}
              <strong>zero raw SQL injection surface</strong>.
            </p>
          </div>
        </section>

        {/* S5: 3D Orbit Carousel */}
        <section id="cq-s5" className="cq-sec">
          <div>
            <h2>
              Privacy built into
              <br />
              <em>every query.</em>
            </h2>
            <p className="cq-sub">
              Ten verified metrics from the latest run. {!isPhone && "Drag to spin the orbit."}
            </p>
            <div className="cq-orbit" id="cq-orbit" aria-label="Platform metrics carousel">
              <div className="cq-ring3" id="cq-ring3">
                {orbitCards.map((card, i) => (
                  <div
                    key={card.tag}
                    className="cq-card3"
                    style={{ "--i": i, animationDelay: `${i * 0.05}s` } as React.CSSProperties}
                  >
                    <small>{card.tag}</small>
                    <b>{card.value}</b>
                    <span>{card.label}</span>
                  </div>
                ))}
                <div className="cq-core">
                  <b>≥{threshold}</b>
                  <span>Cohort privacy floor</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* S6: Interactive Live Run Hub + Sticky Pill Board */}
        <section id="cq-s6" className="cq-sec">
          <div className="cq-with-list">
            <div className="cq-s6-head">
              <h2>
                Inside the <em>live run.</em>
              </h2>
              <p className="cq-sub">
                Real verified aggregate telemetry from your local DuckDB run—click any module below to open the
                workspace.
              </p>
            </div>

            <div className="cq-s6-main">
              <div className="cq-track-card cq-interactive">
                <div className="cq-track-head">
                  <div>
                    <small>Active Pipeline Run ID</small>
                    <b>{runId}</b>
                  </div>
                  <div>
                    <small>Status</small>
                    <b>
                      {latestQuality?.completed_at || statusQuery.data?.latest?.completed_at
                        ? formatTimestamp(latestQuality?.completed_at ?? statusQuery.data?.latest?.completed_at)
                        : "Verified Snapshot"}
                    </b>
                  </div>
                  <span className="cq-phase-pill">
                    <i aria-hidden="true" />
                    {dateShiftOn ? `Date Shift ±${dateShiftDays}d` : "Research Ready"}
                  </span>
                </div>

                {/* Vertical animated tracker (.cq-tk) */}
                <ol className="cq-tk">
                  <li>
                    <i>
                      <Check size={16} aria-hidden="true" />
                    </i>
                    <div>
                      <b>Bronze Ingestion</b>
                      <span>CSV clinical exports materialized to immutable Parquet</span>
                    </div>
                    <span className="cq-tk-chip">{inputRows.toLocaleString()}</span>
                  </li>
                  <li>
                    <i>
                      <Check size={16} aria-hidden="true" />
                    </i>
                    <div>
                      <b>Silver Quality Gate</b>
                      <span>Deduplication, date-order checks &amp; unit validation</span>
                    </div>
                    <span className="cq-tk-chip">-{rejectedRows.toLocaleString()}</span>
                  </li>
                  <li>
                    <i>
                      <Check size={16} aria-hidden="true" />
                    </i>
                    <div>
                      <b>RxNorm Normalization</b>
                      <span>Drug descriptions mapped to canonical generic ingredients</span>
                    </div>
                    <span className="cq-tk-chip">{compact(rxMapped)}</span>
                  </li>
                  <li className="is-now">
                    <i>4</i>
                    <div>
                      <b>Gold Warehouse Ready</b>
                      <span>Aggregate DuckDB tables live with ≥{threshold} cohort suppression</span>
                    </div>
                    <span className="cq-tk-chip">{cleanPct}%</span>
                  </li>
                </ol>

                {/* Cohort Funnel */}
                <div className="cq-funnel">
                  <div className="cq-funnel-head">
                    <h3>Primary Study Cohort Funnel</h3>
                    <span className="cq-tk-chip">Diabetes + Metformin + HbA1c &gt; 5.7%</span>
                  </div>
                  {funnelSteps.map((step) => (
                    <div key={step.label} className="cq-funnel-row">
                      <div className="cq-funnel-meta">
                        <span>{step.label}</span>
                        <b>{step.count.toLocaleString()}</b>
                      </div>
                      <div className="cq-bar-track">
                        <div
                          className={`cq-bar-fill ${step.gold ? "gold" : ""}`}
                          style={{ width: `${step.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Quick Launch into App Modules */}
                <div className="cq-launch-grid">
                  {QUICK_ROUTES.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link key={item.to} to={item.to} className="cq-launch-link">
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <Icon size={15} aria-hidden="true" />
                          {item.label}
                        </span>
                        <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Sticky Right Pill Board */}
            <aside className="cq-board cq-interactive" aria-label="Gold warehouse breakdown">
              <h3>Warehouse Board</h3>
              <p>Verified aggregate counts. Zero patient records exposed.</p>

              <div className="cq-seg" role="tablist" aria-label="Board dataset toggle">
                <button
                  type="button"
                  role="tab"
                  aria-selected={boardTab === "tables"}
                  className={boardTab === "tables" ? "active" : ""}
                  onClick={() => setBoardTab("tables")}
                >
                  Gold Tables
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={boardTab === "meds"}
                  className={boardTab === "meds" ? "active" : ""}
                  onClick={() => setBoardTab("meds")}
                >
                  Top Meds
                </button>
              </div>

              <ul className="cq-board-rows">
                {(boardTab === "tables" ? tableRows : medRows).map((row) => (
                  <li key={row.name}>
                    <i aria-hidden="true">{row.badge}</i>
                    <b title={row.name}>{row.name}</b>
                    <span>{row.rows.toLocaleString()}</span>
                  </li>
                ))}
              </ul>

              <div className="cq-board-stats">
                <span>
                  <b>{cleanPct}%</b> accepted
                </span>
                <span>
                  <b>≥{threshold}</b> floor
                </span>
                <span>
                  <b>{rejectedRows.toLocaleString()}</b> logged
                </span>
              </div>

              <div className="cq-row" style={{ marginTop: 18 }}>
                <Link className="cq-btn gold" to="/research" style={{ width: "100%" }}>
                  Run Cohort Queries <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </aside>
          </div>
        </section>
      </main>
    </div>
  );
}
