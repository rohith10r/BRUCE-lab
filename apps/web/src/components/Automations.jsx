import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  Plus,
  Play,
  Square,
  Trash2,
  X,
  Copy,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { api } from "../api.js";

const STEP_DOT = {
  pending: "bg-edge",
  running: "bg-accent animate-pulse",
  done: "bg-ok",
  failed: "bg-bad",
  stopped: "bg-warn",
};

const STATUS_CLS = {
  running: "text-accent",
  done: "text-ok",
  failed: "text-bad",
  stopped: "text-warn",
};

function liveFromRun(run) {
  const steps = {};
  (run.results || []).forEach((r) => {
    steps[r.index] = {
      index: r.index,
      status: r.status,
      duration_ms: r.duration_ms,
      error: r.error,
    };
  });
  if (run.status === "running") {
    steps[run.current_step ?? 0] = { index: run.current_step ?? 0, status: "running" };
  }
  return {
    runId: run.id,
    status: run.status,
    stepCount: (run.steps || []).length,
    currentStep: run.current_step ?? 0,
    steps,
    error: run.error || null,
  };
}

export default function Automations() {
  const [items, setItems] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", steps: "" });
  const [openRun, setOpenRun] = useState(null); // automation id whose console is open
  const [runForm, setRunForm] = useState({ target: "", shell: "kali" });
  const [runErr, setRunErr] = useState("");
  const [live, setLive] = useState({}); // automationId -> liveFromRun state
  const [details, setDetails] = useState({}); // runId -> full results (with output)
  const [history, setHistory] = useState({}); // automationId -> summary runs
  const [showOut, setShowOut] = useState({}); // `${runId}:${index}` -> bool
  const liveRef = useRef(live);
  liveRef.current = live;

  const load = () => api("/automations").then(setItems).catch(console.error);
  useEffect(() => {
    load();
  }, []);

  // rebuild live state for runs that were already going before page load
  useEffect(() => {
    items.forEach(async (au) => {
      try {
        const runs = await api(`/automations/${au.id}/runs`);
        const r = Array.isArray(runs) ? runs[0] : null;
        if (r && r.status === "running") {
          setLive((prev) => ({ ...prev, [au.id]: liveFromRun(r) }));
        }
      } catch {}
    });
  }, [items]);

  const loadHistory = useCallback(async (automationId) => {
    try {
      const runs = await api(`/automations/${automationId}/runs`);
      setHistory((prev) => ({ ...prev, [automationId]: Array.isArray(runs) ? runs : [] }));
    } catch {}
  }, []);

  const fetchDetail = useCallback(async (runId) => {
    try {
      const run = await api(`/automations/runs/${runId}`);
      setDetails((prev) => ({ ...prev, [runId]: run.results || [] }));
      return run;
    } catch {
      return null;
    }
  }, []);

  // live updates from /ws/events (via App)
  useEffect(() => {
    function onEvent(e) {
      const m = e.detail || {};
      if (m.type !== "automation-run" || !m.id || !m.automationId) return;
      setLive((prev) => {
        const aid = m.automationId;
        const cur =
          prev[aid] && prev[aid].runId === m.id
            ? prev[aid]
            : { runId: m.id, status: "running", stepCount: m.stepCount || 0, steps: {}, error: null };
        const next = { ...cur, steps: { ...cur.steps } };
        if (m.event === "run-start") next.stepCount = m.stepCount || cur.stepCount;
        if (m.event === "step-start" && Number.isFinite(m.step)) {
          next.currentStep = m.step;
          next.steps[m.step] = { index: m.step, status: "running" };
        }
        if (m.event === "step-end" && m.stepResult) {
          next.steps[m.stepResult.index] = m.stepResult;
        }
        if (m.status) next.status = m.status;
        if (m.final) {
          if (m.error) next.error = m.error;
          if (m.status === "done") next.error = null;
        }
        return { ...prev, [aid]: next };
      });
      if (m.final) {
        fetchDetail(m.id);
        loadHistory(m.automationId);
      }
    }
    window.addEventListener("ctf:automation-run", onEvent);
    return () => window.removeEventListener("ctf:automation-run", onEvent);
  }, [fetchDetail, loadHistory]);

  // poll while any run is active (covers missed WS + tab in background)
  const runningKey = Object.values(live)
    .filter((l) => l.status === "running")
    .map((l) => l.runId)
    .join(",");
  useEffect(() => {
    if (!runningKey) return;
    const t = setInterval(async () => {
      for (const l of Object.values(liveRef.current)) {
        if (l.status !== "running") continue;
        const run = await fetchDetail(l.runId);
        if (!run) continue;
        setLive((prev) => {
          const aid = Object.keys(prev).find((k) => prev[k].runId === run.id);
          if (!aid) return prev;
          if (run.status !== "running" && prev[aid].status === "running") {
            loadHistory(Number(aid));
          }
          return { ...prev, [aid]: liveFromRun(run) };
        });
      }
    }, 2000);
    return () => clearInterval(t);
  }, [runningKey, fetchDetail, loadHistory]);

  async function save(e) {
    e.preventDefault();
    if (!form.name.trim()) return;
    await api("/automations", {
      method: "POST",
      body: {
        ...form,
        steps: form.steps.split("\n").map((s) => s.trim()).filter(Boolean),
      },
    });
    setForm({ name: "", description: "", steps: "" });
    setShowForm(false);
    load();
  }

  async function remove(id) {
    if (!window.confirm("Delete this playbook?")) return;
    await api(`/automations/${id}`, { method: "DELETE" });
    load();
  }

  function copySteps(steps) {
    navigator.clipboard.writeText(steps.join(" && "));
  }

  function openPanel(au) {
    const isOpen = openRun === au.id;
    setRunErr("");
    setRunForm({ target: "", shell: "kali" });
    setOpenRun(isOpen ? null : au.id);
    if (!isOpen) loadHistory(au.id);
  }

  async function startRun(au) {
    setRunErr("");
    const body = { shell: runForm.shell };
    const t = runForm.target.trim();
    if (t) body.target = t;
    try {
      const run = await api(`/automations/${au.id}/run`, { method: "POST", body });
      setLive((prev) => ({ ...prev, [au.id]: liveFromRun(run) }));
      loadHistory(au.id);
    } catch (err) {
      setRunErr(String(err.message || err));
    }
  }

  async function stopRun(au) {
    const l = live[au.id];
    if (!l) return;
    setRunErr("");
    try {
      await api(`/automations/runs/${l.runId}/stop`, { method: "POST" });
    } catch (err) {
      setRunErr(String(err.message || err));
    }
  }

  function toggleOut(runId, index) {
    const key = `${runId}:${index}`;
    setShowOut((prev) => ({ ...prev, [key]: !prev[key] }));
    if (!prevHasKey(showOut, key)) fetchDetail(runId);
  }

  function prevHasKey(obj, key) {
    return !!obj[key];
  }

  return (
    <div className="h-full overflow-y-auto p-4">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-base font-semibold">Automations</h1>
          <p className="text-xs text-muted">
            Saved playbooks — run step-by-step in Kali WSL or PowerShell
          </p>
        </div>
        <button onClick={() => setShowForm(true)} className="btn btn-primary">
          <Plus size={13} /> New playbook
        </button>
      </div>

      {showForm && (
        <form onSubmit={save} className="card mb-4 space-y-3 p-3">
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <label className="label">Name *</label>
              <input
                className="input"
                placeholder="e.g. Full web enum"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="btn mt-5"
            >
              <X size={13} />
            </button>
          </div>
          <div>
            <label className="label">Description</label>
            <input
              className="input"
              placeholder="What does it do?"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Steps (one command per line)</label>
            <textarea
              className="input h-28 resize-none font-mono text-xs"
              placeholder={"nmap -sC -sV {{TARGET}}\ngobuster dir -u http://{{TARGET}} -w wordlist.txt"}
              value={form.steps}
              onChange={(e) => setForm({ ...form, steps: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="btn btn-primary">
              Save playbook
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {items.map((it) => {
          const l = live[it.id];
          const isRunning = l?.status === "running";
          const runs = history[it.id] || [];
          const lastRun = runs[0];
          const shownRunId = l?.runId || lastRun?.id;
          const results = shownRunId != null ? details[shownRunId] : null;
          return (
            <div key={it.id} className="card flex flex-col p-3">
              <div className="mb-1 flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">{it.name}</h3>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => openPanel(it)}
                    title={openRun === it.id ? "Close run console" : "Run playbook"}
                    className={`rounded p-1 hover:bg-ok/10 ${openRun === it.id ? "text-ok" : "text-ok"}`}
                  >
                    <Play size={13} />
                  </button>
                  <button
                    onClick={() => copySteps(it.steps)}
                    title="Copy commands to clipboard"
                    className="rounded p-1 text-muted hover:bg-raised"
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    onClick={() => remove(it.id)}
                    title="Delete playbook"
                    className="rounded p-1 text-muted hover:bg-bad/10 hover:text-bad"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
              <p className="mb-2 text-[11px] text-muted">{it.description}</p>
              <ol className="space-y-1 border-l border-edge pl-2.5 font-mono text-[10px] text-muted">
                {it.steps.map((s, i) => (
                  <li key={i} className="truncate" title={s}>
                    <span className="mr-1.5 text-accent">{i + 1}.</span>
                    {s}
                  </li>
                ))}
              </ol>

              {openRun === it.id && (
                <div className="mt-3 border-t border-edge pt-2.5">
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">
                    <input
                      className="input !w-auto flex-1 font-mono text-xs"
                      placeholder="target (e.g. 10.10.10.5 or example.com)"
                      value={runForm.target}
                      onChange={(e) => setRunForm({ ...runForm, target: e.target.value })}
                      onKeyDown={(e) => e.key === "Enter" && !isRunning && startRun(it)}
                      disabled={isRunning}
                    />
                    <select
                      className="input !w-auto text-xs"
                      value={runForm.shell}
                      onChange={(e) => setRunForm({ ...runForm, shell: e.target.value })}
                      disabled={isRunning}
                      title="Shell used to execute steps"
                    >
                      <option value="kali">Kali WSL</option>
                      <option value="win">PowerShell</option>
                    </select>
                    {isRunning ? (
                      <button onClick={() => stopRun(it)} className="btn !py-1 !text-[11px]">
                        <Square size={11} /> Stop
                      </button>
                    ) : (
                      <button onClick={() => startRun(it)} className="btn btn-primary !py-1 !text-[11px]">
                        <Play size={11} /> Start
                      </button>
                    )}
                  </div>

                  {runErr && <p className="mb-2 text-[11px] text-bad">{runErr}</p>}

                  {(l || shownRunId != null) && (
                    <div className="space-y-1 rounded border border-edge bg-base p-2">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-muted">
                          {shownRunId != null ? `run #${shownRunId}` : ""}
                          {l?.stepCount ? ` · step ${(l.currentStep ?? 0) + 1}/${l.stepCount}` : ""}
                        </span>
                        <span className={`font-medium ${STATUS_CLS[l?.status] || (lastRun ? STATUS_CLS[lastRun.status] : "text-muted")}`}>
                          {l?.status || lastRun?.status || ""}
                        </span>
                      </div>

                      {l?.error && (
                        <p className="text-[10px] text-bad">{l.error}</p>
                      )}

                      <ol className="space-y-1">
                        {it.steps.map((s, i) => {
                          const st = l?.steps?.[i]?.status || (i < (l?.stepCount || 0) ? "pending" : "pending");
                          const res = results?.[i];
                          const outKey = `${shownRunId}:${i}`;
                          const outOpen = !!showOut[outKey];
                          return (
                            <li key={i} className="font-mono text-[10px]">
                              <div className="flex items-center gap-1.5">
                                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STEP_DOT[st] || STEP_DOT.pending}`} />
                                <span className="text-muted">{i + 1}.</span>
                                <span className="flex-1 truncate text-ink" title={s}>{s}</span>
                                {res?.duration_ms != null && (
                                  <span className="shrink-0 text-[9px] text-muted">
                                    {(res.duration_ms / 1000).toFixed(1)}s
                                  </span>
                                )}
                                {res?.output != null && (
                                  <button
                                    onClick={() => toggleOut(shownRunId, i)}
                                    className="shrink-0 text-muted hover:text-accent"
                                    title="Toggle output"
                                  >
                                    {outOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                  </button>
                                )}
                              </div>
                              {res?.error && (
                                <p className="ml-5 text-[9px] text-bad">{res.error}</p>
                              )}
                              {outOpen && res?.output != null && (
                                <pre className="ml-5 mt-1 max-h-40 overflow-auto rounded bg-term p-1.5 font-mono text-[10px] leading-relaxed text-muted">
                                  {res.output.length > 4000 ? res.output.slice(0, 4000) + "\n…" : res.output}
                                </pre>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}

                  {runs.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-muted">
                      <span className="uppercase tracking-wide">history:</span>
                      {runs.slice(0, 6).map((r) => (
                        <span key={r.id} title={`${r.started_at}${r.error ? ` — ${r.error}` : ""}`}>
                          #{r.id}{" "}
                          <span className={STATUS_CLS[r.status] || ""}>{r.status}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {items.length === 0 && !showForm && (
          <div className="col-span-full py-12 text-center text-xs text-muted">
            No playbooks yet — create your first automation
          </div>
        )}
      </div>
    </div>
  );
}
