import React, { useState, useCallback, useEffect } from "react";
import { Search, X, Brain, Sparkles, ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../api.js";

export default function RagSearch({ challengeId = null }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [err, setErr] = useState("");

  const search = useCallback(async () => {
    if (!query.trim()) return;
    setLoading(true);
    setErr("");
    try {
      const res = await api("/rag/search", {
        method: "POST",
        body: { query: query.trim(), k: 10 },
      });
      setResults(res.results || []);
    } catch (e) {
      setErr(String(e.message || e));
      setResults([]);
    }
    setLoading(false);
  }, [query]);

  useEffect(() => {
    if (challengeId) {
      // pre-fill with challenge context terms
      api(`/rag/context/${challengeId}`)
        .then((r) => {
          if (r.context?.length) {
            // use first result's terms as starter query
            const terms = r.context[0].metadata?.title || "";
            setQuery(terms.slice(0, 100));
          }
        })
        .catch(() => {});
    }
  }, [challengeId]);

  const toAI = (r) => {
    const prompt = `# RAG hit — ${r.metadata?.table} #${r.source_id}\n\n${r.content.slice(0, 3000)}`;
    window.dispatchEvent(new CustomEvent("ctf:ai-prompt", { detail: { prompt } }));
  };

  const autoFill = (r) => {
    const prompt = `# RAG hit — ${r.metadata?.table} #${r.source_id}\n\n${r.content.slice(0, 3000)}`;
    window.dispatchEvent(new CustomEvent("ctf:recon-prompt", { detail: { prompt, auto: true } }));
  };

  return (
    <div className="card p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="label flex items-center gap-1.5">
          <Brain size={12} /> Knowledge search
        </span>
      </div>

      <div className="mb-2 flex gap-1.5">
        <input
          className="input !py-1.5 flex-1 font-mono text-xs"
          placeholder="Search challenges, solutions, evidence, snippets…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !loading && search()}
        />
        <button onClick={search} disabled={loading || !query.trim()} className="btn btn-primary !py-1">
          <Search size={12} /> search
        </button>
      </div>

      {err && <p className="mb-2 rounded bg-bad/10 px-2 py-1.5 text-[11px] text-bad">{err}</p>}

      <div className="space-y-1.5 max-h-96 overflow-auto">
        {results.length === 0 && !loading && (
          <p className="py-3 text-center text-[11px] text-muted">
            No results — try different terms
          </p>
        )}
        {results.map((r) => {
          const open = expanded[r.source_table + "-" + r.source_id];
          return (
            <div key={`${r.source_table}-${r.source_id}`} className="rounded border border-edge bg-base px-2 py-1.5">
              <div className="flex items-center gap-2 text-xs">
                <button
                  onClick={() => setExpanded((x) => ({ ...x, [r.source_table + "-" + r.source_id]: !open }))}
                  className="flex items-center gap-1 text-muted hover:text-accent"
                >
                  {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                </button>
                <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[9px] text-muted">
                  {r.source_table}
                </span>
                <span className="font-medium text-ink truncate" title={r.metadata?.title}>
                  {r.metadata?.title || `#${r.source_id}`}
                </span>
                <span className="ml-auto text-[10px] text-muted">
                  score: {r.score?.toFixed?.(1) || r.rank?.toFixed?.(4) || "—"}
                </span>
                <button
                  onClick={() => toAI(r)}
                  className="text-muted hover:text-accent"
                  title="Send to AI"
                >
                  <Sparkles size={11} />
                </button>
                <button
                  onClick={() => autoFill(r)}
                  className="text-muted hover:text-accent"
                  title="Auto-fill (if empty)"
                >
                  <Brain size={11} />
                </button>
              </div>
              {open && (
                <pre className="mt-1.5 max-h-40 overflow-auto rounded bg-term p-2 font-mono text-[10px] leading-relaxed text-muted">
                  {r.content.length > 4000 ? r.content.slice(0, 4000) + "\n…" : r.content}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}