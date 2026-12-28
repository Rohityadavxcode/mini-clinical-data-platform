import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  BarChart3,
  Bot,
  ChevronRight,
  FlaskConical,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { subscribeSnapshotMode } from "../../services/api";
import { fetchPipelineStatus } from "../../services/pipeline";
import { useAsyncData } from "../../hooks/useAsyncData";
import { formatTimestamp } from "../../utils/format";
import { CommandPalette } from "../common/CommandPalette";
import { IconButton, StatusBadge } from "../common/ui";

interface NavItemConfig {
  to: string;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  end?: boolean;
}

const NAV_ITEMS: NavItemConfig[] = [
  { to: "/overview", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/pipeline", label: "Data Pipeline", icon: Activity },
  { to: "/quality", label: "Data Quality", icon: SlidersHorizontal },
  { to: "/research", label: "Research Workspace", icon: FlaskConical },
  { to: "/analytics", label: "Patient Analytics", icon: BarChart3 },
  { to: "/privacy", label: "Privacy & Governance", icon: ShieldCheck },
  { to: "/assistant", label: "AI Assistant", icon: Bot },
  { to: "/", label: "Interactive Tour", icon: Sparkles, end: true },
  { to: "/settings", label: "Settings", icon: Settings },
];

const ROUTE_LABELS: Record<string, string> = {
  "/": "Interactive Tour",
  "/overview": "Overview",
  "/pipeline": "Data Pipeline",
  "/quality": "Data Quality",
  "/research": "Research Workspace",
  "/analytics": "Patient Analytics",
  "/privacy": "Privacy & Governance",
  "/assistant": "AI Assistant",
  "/showcase": "Interactive Tour",
  "/settings": "Settings",
};

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [snapshotInfo, setSnapshotInfo] = useState<{ active: boolean; runId: string | null }>({
    active: false,
    runId: null,
  });
  const location = useLocation();

  const statusQuery = useAsyncData((signal) => fetchPipelineStatus(signal), []);

  useEffect(() => subscribeSnapshotMode((active, runId) => setSnapshotInfo({ active, runId })), []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentLabel = ROUTE_LABELS[location.pathname] ?? "Overview";
  const latest = statusQuery.data?.latest;
  const statusTone =
    statusQuery.error
      ? "error"
      : latest?.status === "succeeded"
        ? "success"
        : latest?.status === "running"
          ? "info"
          : latest?.status === "failed"
            ? "error"
            : "neutral";
  const statusLabel =
    statusQuery.error
      ? "API Offline"
      : latest?.status === "succeeded"
        ? "Research Ready"
        : latest?.status === "running"
          ? "Pipeline Running"
          : latest?.status === "failed"
            ? "Run Failed"
            : "Idle";

  return (
    <div className="app-shell">
      <div
        className={`sidebar-overlay ${mobileOpen ? "mobile-open" : ""}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`sidebar ${collapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`}
        aria-label="Primary navigation"
      >
        <div className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true">
            C
          </span>
          {(!collapsed || mobileOpen) && (
            <div className="brand-text">
              <span className="brand-name">CLINIQ DATA</span>
              <span className="brand-tag">Privacy-First Research</span>
            </div>
          )}
          {mobileOpen && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              style={{ marginLeft: "auto" }}
            >
              <X size={16} />
            </button>
          )}
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={collapsed && !mobileOpen ? item.label : undefined}
                className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
                style={{ justifyContent: collapsed && !mobileOpen ? "center" : "flex-start" }}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span
                        layoutId="nav-active-pill"
                        className="nav-active-pill"
                        transition={{ duration: 0.2 }}
                      />
                    )}
                    <Icon size={17} aria-hidden="true" />
                    {(!collapsed || mobileOpen) && <span>{item.label}</span>}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          {(!collapsed || mobileOpen) && (
            <div style={{ fontSize: 11.5, color: "var(--color-text-secondary)", padding: "0 4px" }}>
              Aggregate-only · Cohort floor ≥ 10
            </div>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            style={{ justifyContent: collapsed ? "center" : "flex-start", padding: "7px 10px" }}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      <div className={`main-column ${collapsed ? "collapsed" : ""}`}>
        <header className="topbar">
          <div className="topbar-left">
            <IconButton
              label="Open navigation menu"
              className="mobile-menu-btn"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={18} />
            </IconButton>
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <span>CLINIQ DATA</span>
              <ChevronRight size={14} aria-hidden="true" />
              <strong>{currentLabel}</strong>
            </nav>
          </div>
          <div className="topbar-right">
            <button
              type="button"
              className="cmd-trigger"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command palette"
            >
              <Search size={14} aria-hidden="true" />
              <span className="cmd-trigger-text">Quick jump...</span>
              <kbd className="kbd">⌘K</kbd>
            </button>
            <StatusBadge tone={statusTone} dot>
              <span className={latest?.status === "running" ? "pulse-text" : undefined}>{statusLabel}</span>
            </StatusBadge>
            {snapshotInfo.active && (
              <span
                className="badge badge-info"
                title={`Verified non-PII aggregate outputs from DuckDB run ${snapshotInfo.runId} (zero patient records uploaded). Connect a live FastAPI backend in Settings to run new ETL jobs.`}
                style={{ fontSize: 11.5, cursor: "help" }}
              >
                Verified Snapshot · <span className="mono">{snapshotInfo.runId?.slice(0, 8)}</span>
              </span>
            )}
            <span className="topbar-timestamp" style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>
              Updated: {formatTimestamp(latest?.completed_at ?? statusQuery.lastUpdated)}
            </span>
          </div>
        </header>

        <main className="content-container">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onRefreshStatus={statusQuery.refetch}
      />
    </div>
  );
}
