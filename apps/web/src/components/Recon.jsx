import React, { useEffect, useState, useCallback, useRef } from "react";
import { Play, Square, ChevronDown, ChevronRight, Sparkles } from "lucide-react";
import { api } from "../api.js";

const STAGES = [
  ["subfinder", "subdomains"],
  ["httpx", "live hosts"],
  ["nuclei", "vulns"],
  ["ffuf", "dirs"],
];

const STATUS_CLS = {
  done: "text-ok",
  failed: "text-bad",
  skipped: "text-muted",
  running: "text-accent",
  stopped: "text-warn",
};

function buildSummary(target, results = {}) {
  const lines = [`# recon report — ${target}`];
  for (const [stage, r] of Object.entries(results)) {
    lines.push(`${stage}: ${r.summary || r.status}${r.error ? ` — ${r.error}` : ""}`);
  }
  const push = (label, out) => {
    if (out && String(out).trim()) lines.push("", `${label}:`, String(out).slice(0, 2000));
  };
  push("subdomains", results.subfinder?.output);
  push("live hosts", results.httpx?.output);
  push("nuclei findings", results.nuclei?.output);
  push("ffuf hits", results.ffuf?.output);
  lines.push("", "Analyze this recon data and propose next steps for the challenge.");
  return lines.join("\n");
}

export default function Recon({ challengeId = null }) {
  const [tools, setTools] = useState(null);
  const [runs, setRuns] = useState([]);
  const [target, setTarget] = useState("");
  const [stages, setStages] = useState({ subfinder: true, httpx: true, nuclei: true, ffuf: true });
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [err, setErr] = useState("");
  const autoRef = useRef(new Set());
  const runsRef = useRef([]);
  runsRef.current = runs;

  const load = useCallback(async () => {
    const q = challengeId ? `?challengeId=${challengeId}` : "";
    const rows = await api(`/recon/runs${q}`);
    setRuns(Array.isArray(rows) ? rows : []);
  }, [challengeId]);

  useEffect(() => {
    api("/recon/tools")
      .then((r) => setTools(r.tools || null))
      .catch(() => {});
    load().catch(() => {});
  }, [load]);

  // live stage/run updates from /ws/events (via App)
  useEffect(() => {
    function onEvent(e) {
      const m = e.detail || {};
      if (!m.id) return;
      setRuns((prev) => {
        const idx = prev.findIndex((r) => r.id === m.id);
        if (idx < 0) {
          if (!m.started) return prev;
          return [
            {
              id: m.id,
              target: m.target || "",
              stages: m.stages || [],
              status: m.status || "running",
              results: m.results || {},
              created_at: new Date().toISOString(),
            },
            ...prev,
          ].slice(0, 20);
        }
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          status: m.status || next[idx].status,
          results: m.results && Object.keys(m.results).length ? m.results : next[idx].results,
        };
        return next;
      });
      // auto-inject into an empty composer once per finished run
      if (
        m.final &&
        (m.status === "done" || m.status === "failed") &&
        m.results &&
        !autoRef.current.has(m.id)
      ) {
        autoRef.current.add(m.id);
        const known = runsRef.current.find((r) => r.id === m.id);
        const t = m.target || known?.target || "unknown";
        try {
          window.dispatchEvent(
            new CustomEvent("ctf:recon-prompt", { detail: { prompt: buildSummary(t, m.results) } })
          );
        } catch {}
      }
    }
    window.addEventListener("ctf:recon-run", onEvent);
    return () => window.removeEventListener("ctf:recon-run", onEvent);
  }, []);

  async function start() {
    setErr("");
    const chosen = STAGES.filter(([s]) => stages[s]).map(([s]) => s);
    if (!chosen.length) {
      setErr("pick at least one stage");
      return;
    }
    if (!target.trim()) {
      setErr("enter a target (domain, IP, or URL)");
      return;
    }
    setBusy(true);
    try {
      const row = await api("/recon/runs", {
        method: "POST",
        body: { target: target.trim(), challengeId, stages: chosen },
      });
      setRuns((p) => [row, ...p.filter((r) => r.id !== row.id)].slice(0, 20));
      setExpanded((x) => ({ ...x, [row.id]: true }));
    } catch (e) {
      setErr(String(e.message || e));
    }
    setBusy(false);
  }

  async function stop(id) {
    try {
      await api(`/recon/runs/${id}/stop`, { method: "POST" });
    } catch {}
  }

  function toAI(run) {
    try {
      window.dispatchEvent(
        new CustomEvent("ctf:ai-prompt", {
          detail: { prompt: buildSummary(run.target, run.results) },
        })
      );
    } catch {}
  }

  const toolChip = (key, label) => {
    if (!tools) return null;
    const ok = !!tools[key];
    const warn = key === "nuclei" && ok && !tools.nucleiTemplates;
    return (
      <span
        key={key}
        className={`rounded px-1 py-0.5 font-mono text-[9px] ${
          warn ? "bg-warn/10 text-warn" : ok ? "bg-ok/10 text-ok" : "bg-raised text-muted line-through"
        }`}
        title={warn ? "binary present, templates missing" : ok ? "available" : "not installed"}
      >
        {label}
        {warn ? "?" : ok ? "✓" : "✗"}
      </span>
    );
  };

  return (
    <div className="card p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="label">Recon pipelines</span>
        <div className="flex flex-wrap gap-1">
          {toolChip("subfinder", "subfinder")}
          {toolChip("httpx", "httpx")}
          {toolChip("nuclei", "nuclei")}
          {toolChip("ffuf", "ffuf")}
        </div>
      </div>

      <div className="mb-2 flex gap-1.5">
        <input
          className="input !py-1.5 flex-1 font-mono text-xs"
          placeholder="target.com or http://host:port"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && start()}
        />
        <button onClick={start} disabled={busy} className="btn btn-primary !py-1" title="Run pipeline">
          <Play size={12} /> run
        </button>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        {STAGES.map(([s, hint]) => (
          <label
            key={s}
            className="flex cursor-pointer items-center gap-1 text-[10px] text-muted hover:text-ink"
            title={hint}
          >
            <input
              type="checkbox"
              className="accent-accent"
              checked={stages[s]}
              onChange={(e) => setStages((x) => ({ ...x, [s]: e.target.checked }))}
            />
            {s}
          </label>
        ))}
      </div>

      {err && (
        <p className="mb-2 rounded bg-bad/10 px-2 py-1.5 text-[11px] text-bad">{err}</p>
      )}

      <div className="space-y-1.5">
        {runs.map((run) => {
          const open = expanded[run.id];
          const stageKeys = Object.keys(run.results || {});
          return (
            <div key={run.id} className="rounded border border-edge bg-base px-2 py-1.5">
              <div className="flex items-center gap-2 text-xs">
                <button
                  onClick={() => setExpanded((x) => ({ ...x, [run.id]: !open }))}
                  className="flex items-center gap-1 text-muted hover:text-accent"
                >
                  {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  <span className="font-medium text-ink">#{run.id}</span>
                </button>
                <span className="truncate font-mono text-[10px] text-muted" title={run.target}>
                  {run.target}
                </span>
                <span className={`ml-auto text-[10px] font-medium ${STATUS_CLS[run.status] || "text-muted"}`}>
                  {run.status === "running" && stageKeys.length
                    ? `running · ${stageKeys[stageKeys.length - 1]}`
                    : run.status}
                </span>
                {run.status === "running" ? (
                  <button
                    onClick={() => stop(run.id)}
                    className="text-muted hover:text-bad"
                    title="Stop pipeline"
                  >
                    <Square size={11} />
                  </button>
                ) : (
                  <button
                    onClick={() => toAI(run)}
                    className="text-muted hover:text-accent"
                    title="Send recon summary to AI"
                  >
                    <Sparkles size={11} />
                  </button>
                )}
              </div>
              {stageKeys.length > 0 && !open && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {stageKeys.map((s) => (
                    <span
                      key={s}
                      className={`rounded bg-raised px-1.5 py-0.5 font-mono text-[9px] ${
                        STATUS_CLS[run.results[s]?.status] || "text-muted"
                      }`}
                    >
                      {s} · {run.results[s]?.summary || run.results[s]?.status}
                    </span>
                  ))}
                </div>
              )}
              {open && (
                <div className="mt-1.5 space-y-1.5">
                  {(run.stages || stageKeys).map((s) => {
                    const r = run.results?.[s];
                    return (
                      <div key={s} className="rounded border border-edge bg-raised px-2 py-1">
                        <div className="flex items-center gap-2 text-[10px]">
                          <span className="font-mono font-medium text-ink">{s}</span>
                          <span className={STATUS_CLS[r?.status] || "text-muted"}>
                            {r?.status || "pending"}
                          </span>
                          {r?.ms != null && <span className="text-muted">{(r.ms / 1000).toFixed(1)}s</span>}
                          {r?.summary && <span className="text-muted">· {r.summary}</span>}
                        </div>
                        {r?.error && <p className="mt-0.5 text-[10px] text-bad">{r.error}</p>}
                        {r?.output && (
                          <pre className="mt-1 max-h-32 overflow-auto rounded bg-term p-1.5 font-mono text-[10px] leading-relaxed text-muted">
                            {r.output.length > 4000 ? r.output.slice(0, 4000) + "\n…" : r.output}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                  {run.status !== "running" && (
                    <button onClick={() => toAI(run)} className="btn !py-1 w-full justify-center">
                      <Sparkles size={11} /> → AI
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {runs.length === 0 && (
          <p className="py-3 text-center text-[11px] text-muted">
            No recon runs yet — chain subfinder → httpx → nuclei → ffuf against a target
          </p>
        )}
      </div>
    </div>
  );
}
