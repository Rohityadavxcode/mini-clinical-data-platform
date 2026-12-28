import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Copy,
  FlaskConical,
  LayoutDashboard,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useToast } from "../../hooks/useToast";

interface CommandItem {
  id: string;
  group: "Navigate" | "Actions";
  label: string;
  hint: string;
  icon: React.ComponentType<{ size?: number }>;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onRefreshStatus: () => void;
}

export function CommandPalette({ open, onClose, onRefreshStatus }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo<CommandItem[]>(
    () => [
      {
        id: "nav-overview",
        group: "Navigate",
        label: "Overview",
        hint: "KPIs, volume & quality charts",
        icon: LayoutDashboard,
        run: () => navigate("/overview"),
      },
      {
        id: "nav-pipeline",
        group: "Navigate",
        label: "Data Pipeline",
        hint: "7-stage Medallion workflow & run trigger",
        icon: Activity,
        run: () => navigate("/pipeline"),
      },
      {
        id: "nav-quality",
        group: "Navigate",
        label: "Data Quality",
        hint: "Rejections, blanks & normalization",
        icon: SlidersHorizontal,
        run: () => navigate("/quality"),
      },
      {
        id: "nav-research",
        group: "Navigate",
        label: "Research Workspace",
        hint: "Primary cohort & approved SQL templates",
        icon: FlaskConical,
        run: () => navigate("/research"),
      },
      {
        id: "nav-analytics",
        group: "Navigate",
        label: "Patient Analytics",
        hint: "Population cohorts, HbA1c bands & polypharmacy",
        icon: BarChart3,
        run: () => navigate("/analytics"),
      },
      {
        id: "nav-privacy",
        group: "Navigate",
        label: "Privacy & Governance",
        hint: "HMAC, PII stripping & <10 suppression",
        icon: ShieldCheck,
        run: () => navigate("/privacy"),
      },
      {
        id: "nav-assistant",
        group: "Navigate",
        label: "AI Assistant (Docs RAG)",
        hint: "Cited docs answers & SQL-routed counts",
        icon: Bot,
        run: () => navigate("/assistant"),
      },
      {
        id: "nav-settings",
        group: "Navigate",
        label: "Settings & Automation",
        hint: "Quick run, export report & health probe",
        icon: Settings,
        run: () => navigate("/settings"),
      },
      {
        id: "act-refresh",
        group: "Actions",
        label: "Refresh Live Status",
        hint: "Re-poll /api/pipeline/status",
        icon: RefreshCw,
        run: () => {
          onRefreshStatus();
          notify("info", "Status refreshed", "Checked live backend pipeline state.");
        },
      },
      {
        id: "act-copy-api",
        group: "Actions",
        label: "Copy Primary API Endpoint",
        hint: "/api/research/metformin-hba1c",
        icon: Copy,
        run: () => {
          navigator.clipboard?.writeText(`${window.location.origin}/api/research/metformin-hba1c`).catch(() => {});
          notify("success", "Copied endpoint", "/api/research/metformin-hba1c");
        },
      },
    ],
    [navigate, notify, onRefreshStatus]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.label.toLowerCase().includes(q) || i.hint.toLowerCase().includes(q) || i.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((idx) => (filtered.length ? (idx + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((idx) => (filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === "Enter" && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].run();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="backdrop cmd-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
        >
          <motion.div
            className="cmd-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cmd-input-row">
              <Search size={16} style={{ color: "var(--color-text-muted)", flexShrink: 0 }} aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                className="cmd-input"
                placeholder="Jump to page or run quick action..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search pages and actions"
              />
              <kbd className="kbd">Esc</kbd>
            </div>
            <div className="cmd-list" role="listbox">
              {filtered.length === 0 ? (
                <div className="cmd-empty">No matching commands found.</div>
              ) : (
                filtered.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`cmd-item ${active ? "active" : ""}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        item.run();
                        onClose();
                      }}
                    >
                      <span className="cmd-item-icon" aria-hidden="true">
                        <Icon size={15} />
                      </span>
                      <span className="cmd-item-copy">
                        <span className="cmd-item-label">{item.label}</span>
                        <span className="cmd-item-hint">{item.hint}</span>
                      </span>
                      <ArrowRight size={14} className="cmd-item-arrow" aria-hidden="true" />
                    </button>
                  );
                })
              )}
            </div>
            <div className="cmd-footer">
              <span><kbd className="kbd">↑↓</kbd> navigate</span>
              <span><kbd className="kbd">↵</kbd> select</span>
              <span><kbd className="kbd">Ctrl+K</kbd> toggle</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
