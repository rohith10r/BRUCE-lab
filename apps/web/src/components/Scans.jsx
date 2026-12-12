import React, { useEffect, useState, useCallback } from "react";
import {
  Plus,
  GitCompareArrows,
  Trash2,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { api } from "../api.js";

export default function Scans({ challengeId = null }) {
  const [scans, setScans] = useState([]);
  const [raw, setRaw] = useState("");
  const [name, setName] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [diff, setDiff] = useState(null);
  const [diffErr, setDiffErr] = useState("");
  const [expanded, setExpanded] = useState({});

  const load = useCallback(async () => {
    const q = challengeId ? `?challenge_id=${challengeId}` : "";
    const rows = await api(`/scans${q}`);
    setScans(rows);
  }, [challengeId]);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  async function save(e) {
    e.preventDefault();
    if (!raw.trim()) return;
    await api("/scans", {
      method: "POST",
      body: { challenge_id: challengeId, name: name || "scan", raw },
    });
    setRaw("");
    setName("");
    setShowForm(false);
    setDiff(null);
    load();
  }

  async function doDiff() {
    setDiffErr("");
    setDiff(null);
    const q = challengeId
      ? `challenge_id=${challengeId}`
      : scans.length >= 2
      ? `base=${scans[1].id}&head=${scans[0].id}`
      : "";
    if (!q) {
      setDiffErr("need at least two scans");
      return;
    }
    try {
      const res = await api(`/scans/diff?${q}`);
      if (res.error) setDiffErr(res.error);
      else setDiff(res);
    } catch (err) {
      setDiffErr(err.message);
    }
  }

  async function remove(id) {
    await api(`/scans/${id}`, { method: "DELETE" });
    if (diff && (diff.base?.id === id || diff.head?.id === id)) setDiff(null);
    load();
  }

  async function viewScan(id) {
    const full = await api(`/scans/${id}`);
    setExpanded((e) => ({ ...e, [id]: e[id] ? null : full.raw }));
  }

  return (
    <div className="card p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="label">Port scans & diff</span>
        <div className="flex gap-1.5">
          <button
            onClick={doDiff}
            disabled={scans.length < 2}
            className="btn !py-1"
            title="Diff the two most recent scans"
          >
            <GitCompareArrows size={12} /> diff last 2
          </button>
          <button onClick={() => setShowForm((s) => !s)} className="btn !py-1">
            <Plus size={12} /> paste scan
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={save} className="mb-3 space-y-2">
          <input
            className="input !py-1.5 text-xs"
            placeholder="scan name (e.g. initial nmap)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            className="input h-28 resize-none font-mono text-[11px]"
            placeholder={"Nmap scan report …\n22/tcp open  ssh\n80/tcp open  http"}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
          />
          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => setShowForm(false)} className="btn !py-1">
              cancel
            </button>
            <button type="submit" className="btn btn-primary !py-1">
              save scan
            </button>
          </div>
        </form>
      )}

      {diffErr && (
        <p className="mb-2 rounded bg-bad/10 px-2 py-1.5 text-[11px] text-bad">
          {diffErr}
        </p>
      )}

      {diff && (
        <div className="mb-3 rounded border border-edge bg-raised p-2.5 text-xs">
          <div className="mb-1.5 flex justify-between text-[10px] text-muted">
            <span>
              #{diff.base.id} {diff.base.name} → #{diff.head.id} {diff.head.name}
            </span>
            <button onClick={() => setDiff(null)} className="hover:text-ink">
              close
            </button>
          </div>
          {diff.diff.added.length > 0 && (
            <div className="mb-1">
              <span className="font-semibold text-ok">+ added</span>
              {diff.diff.added.map((p) => (
                <div key={p} className="ml-3 font-mono text-[11px] text-ok">
                  {p}
                </div>
              ))}
            </div>
          )}
          {diff.diff.removed.length > 0 && (
            <div className="mb-1">
              <span className="font-semibold text-bad">− removed</span>
              {diff.diff.removed.map((p) => (
                <div key={p} className="ml-3 font-mono text-[11px] text-bad">
                  {p}
                </div>
              ))}
            </div>
          )}
          <div>
            <span className="font-semibold text-muted">
              = unchanged ({diff.diff.same.length})
            </span>
            {diff.diff.same.map((p) => (
              <div key={p} className="ml-3 font-mono text-[11px] text-muted">
                {p}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        {scans.map((s) => (
          <div key={s.id} className="rounded border border-edge bg-base px-2 py-1.5">
            <div className="flex items-center gap-2 text-xs">
              <button
                onClick={() => viewScan(s.id)}
                className="flex items-center gap-1 text-muted hover:text-accent"
              >
                {expanded[s.id] != null ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                <span className="font-medium text-ink">{s.name}</span>
              </button>
              <span className="text-[10px] text-muted">
                {s.ports.length} port{s.ports.length === 1 ? "" : "s"} ·{" "}
                {s.created_at?.slice(0, 16)}
              </span>
              <button
                onClick={() => remove(s.id)}
                className="ml-auto text-muted hover:text-bad"
              >
                <Trash2 size={11} />
              </button>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {s.ports.slice(0, 12).map((p) => (
                <span
                  key={p}
                  className="rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ok"
                >
                  {p}
                </span>
              ))}
              {s.ports.length > 12 && (
                <span className="text-[10px] text-muted">
                  +{s.ports.length - 12} more
                </span>
              )}
            </div>
            {expanded[s.id] != null && (
              <pre className="mt-1.5 max-h-40 overflow-auto rounded bg-term p-2 font-mono text-[10px] leading-relaxed text-muted">
                {expanded[s.id]}
              </pre>
            )}
          </div>
        ))}
        {scans.length === 0 && !showForm && (
          <p className="py-3 text-center text-[11px] text-muted">
            No scans yet — paste nmap output to track ports over time
          </p>
        )}
      </div>
    </div>
  );
}
