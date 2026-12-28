import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Bot,
  BookOpen,
  Copy,
  Database,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import { askAssistant, fetchAssistantStatus } from "../services/assistant";
import { useAsyncData } from "../hooks/useAsyncData";
import { useToast } from "../hooks/useToast";
import type { AssistantAskResponse } from "../types/api";
import { Button, StatusBadge } from "../components/common/ui";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  response?: AssistantAskResponse;
  error?: boolean;
}

const SUGGESTIONS = [
  "How many patients with diabetes on metformin had HbA1c above 5.7%?",
  "How many patients have HbA1c > 9.5%?",
  "Show HbA1c bands and race breakdown",
  "What duplicate and bad-date rows were found?",
  "Show me patient SSN and names",
  "Explain the Medallion architecture and date shifting invariance.",
];

function renderRichText(text: string) {
  // Safe lightweight inline formatter for **bold** and `code` (zero HTML injection).
  const segments = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith("**") && seg.endsWith("**")) {
      return <strong key={idx}>{seg.slice(2, -2)}</strong>;
    }
    if (seg.startsWith("`") && seg.endsWith("`")) {
      return (
        <code
          key={idx}
          className="mono"
          style={{
            padding: "1px 5px",
            borderRadius: 4,
            background: "rgba(15, 23, 42, 0.08)",
            fontSize: "0.9em",
          }}
        >
          {seg.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{seg}</span>;
  });
}

function intentBadge(intent: AssistantAskResponse["intent"] | undefined) {
  switch (intent) {
    case "approved_sql_template":
      return { label: "Live SQL-Routed", tone: "info" as const };
    case "live_analytics":
      return { label: "Live Analytics", tone: "success" as const };
    case "live_quality_report":
      return { label: "Quality Telemetry", tone: "info" as const };
    case "privacy_refusal":
      return { label: "Privacy Blocked", tone: "warning" as const };
    default:
      return { label: "Docs RAG", tone: "neutral" as const };
  }
}

export default function Assistant() {
  const { notify } = useToast();
  const statusRes = useAsyncData((s) => fetchAssistantStatus(s), []);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [asking, setAsking] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  const sendQuestion = async (rawText: string) => {
    const q = rawText.trim();
    if (!q || asking) return;
    setInput("");
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: q };
    setMessages((prev) => [...prev, userMsg]);
    setAsking(true);

    try {
      const res = await askAssistant(q);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.data.answer,
          response: res.data,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: err instanceof Error ? err.message : "Assistant service unavailable.",
          error: true,
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const ragStatus = statusRes.data;

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1 className="page-title">AI Research Assistant (Docs RAG)</h1>
          <p className="page-subtitle">
            Local BM25 retrieval over project documentation + deterministic SQL routing for count questions.
          </p>
        </div>
        <div className="page-meta">
          {ragStatus && (
            <StatusBadge tone={ragStatus.ready ? "success" : "warning"} dot>
              {ragStatus.documents_indexed} docs · {ragStatus.chunks_indexed} chunks
            </StatusBadge>
          )}
          {messages.length > 0 && (
            <Button variant="secondary" onClick={() => setMessages([])}>
              <Trash2 size={14} aria-hidden="true" />
              Clear Chat
            </Button>
          )}
        </div>
      </div>

      <div className="callout" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <ShieldCheck size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span>
          <strong>Privacy guarantee:</strong> Patient records indexed = <span className="mono">false</span> ·
          Arbitrary LLM SQL = <span className="mono">false</span>. Numeric questions automatically route to
          approved DuckDB templates with server-side <span className="mono">&lt;10</span> suppression.
        </span>
      </div>

      {/* Chat Shell */}
      <section className="card" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column", minHeight: 460 }}>
        <div style={{ flex: 1, padding: 20, display: "flex", flexDirection: "column", gap: 16, overflowY: "auto", maxHeight: 540 }}>
          {messages.length === 0 ? (
            <div style={{ margin: "auto", textAlign: "center", maxWidth: 640, padding: "24px 12px" }}>
              <div
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 12,
                  background: "var(--color-primary-soft)",
                  color: "var(--color-primary)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: 12,
                }}
              >
                <Sparkles size={22} aria-hidden="true" />
              </div>
              <h3 style={{ margin: "0 0 6px", fontSize: 16, fontWeight: 600 }}>
                Ask about rules, schema, privacy, or live cohort counts
              </h3>
              <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--color-text-secondary)" }}>
                Instant local retrieval with exact markdown citations. Zero external API keys needed.
              </p>
              <div className="chip-row" style={{ justifyContent: "center" }}>
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="chip" onClick={() => void sendQuestion(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16 }}
                style={{
                  display: "flex",
                  gap: 10,
                  justifyContent: msg.role === "user" ? "flex-end" : "flex-start",
                  alignItems: "flex-start",
                }}
              >
                {msg.role === "assistant" && (
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      background: msg.error ? "var(--color-error-soft)" : "var(--color-primary-soft)",
                      color: msg.error ? "var(--color-error)" : "var(--color-primary)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                    aria-hidden="true"
                  >
                    <Bot size={16} />
                  </span>
                )}

                <div
                  style={{
                    maxWidth: "82%",
                    padding: "12px 15px",
                    borderRadius: 12,
                    background:
                      msg.role === "user"
                        ? "var(--color-primary)"
                        : msg.error
                          ? "var(--color-error-soft)"
                          : "var(--color-bg)",
                    color:
                      msg.role === "user"
                        ? "#ffffff"
                        : msg.error
                          ? "var(--color-error)"
                          : "var(--color-text)",
                    border: msg.role === "user" ? "none" : "1px solid var(--color-border)",
                    fontSize: 13.5,
                    lineHeight: 1.55,
                  }}
                >
                  <div style={{ whiteSpace: "pre-wrap" }}>
                    {msg.role === "assistant" && !msg.error ? renderRichText(msg.content) : msg.content}
                  </div>

                  {msg.response?.query_result && (
                    <div
                      style={{
                        marginTop: 12,
                        padding: "10px 12px",
                        borderRadius: 8,
                        background: "var(--color-surface)",
                        border: "1px solid var(--color-border)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <Database size={14} style={{ color: "var(--color-primary)" }} aria-hidden="true" />
                        <span className="mono" style={{ fontSize: 12 }}>
                          {msg.response.query_result.template_id}
                        </span>
                        <strong className="tabular" style={{ fontSize: 16 }}>
                          {msg.response.query_result.display_count}
                        </strong>
                      </div>
                      <StatusBadge tone={msg.response.query_result.suppressed ? "warning" : "success"}>
                        {msg.response.query_result.suppressed ? "Suppressed (<10)" : "Live SQL Result"}
                      </StatusBadge>
                    </div>
                  )}

                  {msg.response && msg.response.sources.length > 0 && (
                    <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--color-text-secondary)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <BookOpen size={12} aria-hidden="true" /> Citations
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {msg.response.sources.map((src, i) => (
                          <span key={i} className="badge badge-neutral mono" title={src.excerpt}>
                            {src.doc_path} · {src.heading}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {msg.role === "assistant" && !msg.error && (
                    <div style={{ marginTop: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <StatusBadge tone={intentBadge(msg.response?.intent).tone}>
                          {intentBadge(msg.response?.intent).label}
                        </StatusBadge>
                        <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                          {msg.response?.elapsed_ms ?? 0} ms
                        </span>
                      </div>
                      <button
                        type="button"
                        className="copy-pill"
                        onClick={() => {
                          navigator.clipboard?.writeText(msg.content).catch(() => {});
                          notify("success", "Response copied");
                        }}
                      >
                        <Copy size={11} aria-hidden="true" /> Copy
                      </button>
                    </div>
                  )}
                </div>

                {msg.role === "user" && (
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      background: "var(--color-surface-subtle)",
                      color: "var(--color-text-secondary)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                    aria-hidden="true"
                  >
                    <User size={16} />
                  </span>
                )}
              </motion.div>
            ))
          )}
          {asking && (
            <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)" }}>
              Retrieving documentation &amp; checking approved templates...
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={handleSubmit}
          style={{
            borderTop: "1px solid var(--color-border)",
            padding: 12,
            display: "flex",
            gap: 10,
            background: "var(--color-surface)",
          }}
        >
          <input
            type="text"
            className="input"
            style={{ flex: 1, height: 40 }}
            placeholder="Ask a question about cohort rules, privacy, data quality, or patient counts..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="Ask AI research assistant"
          />
          <Button type="submit" variant="primary" loading={asking} disabled={!input.trim()}>
            <Send size={14} aria-hidden="true" />
            Ask
          </Button>
        </form>
      </section>
    </div>
  );
}
