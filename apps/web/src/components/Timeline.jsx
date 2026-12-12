import React, { useState, useEffect, useCallback } from "react";
import { History, X, Brain, Trash2, RefreshCw } from "lucide-react";
import { api } from "../api.js";

export default function Timeline({ serverSessionId, open, close }) {
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");

  const load = useCallback(async () => {
    try {
      // terminal session commands + web-proxy activity (session_id='web')
      const [sess, web] = await Promise.all([
        serverSessionId
          ? api(`/timeline?session_id=${serverSessionId}`)
          : Promise.resolve([]),
        api("/timeline?session_id=web&limit=80"),
      ]);
      const byId = new Map();
      for (const r of [...sess, ...web]) byId.set(r.id, r);
      setRows([...byId.values()].sort((a, b) => a.id - b.id));
    } catch (err) {
      console.error(err);
    }
  }, [serverSessionId]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [open, load]);

  async function saveMemory() {
    if (!rows.length || saving) return;
    setSaving(true);
    try {
      await api("/timeline/save-memory", {
        method: "POST",
        body: {
          session_id: serverSessionId,
          title: title || undefined,
          steps: rows.map((r) => r.command),
        },
      });
      alert("Saved to Memory — open Memory to add tags and writeup.");
      close();
    } catch (err) {
      alert(`Save failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    if (!serverSessionId) return;
    await api(`/timeline?session_id=${serverSessionId}`, { method: "DELETE" });
    load();
  }

  if (!open) return null;

  return (
    <div className="absolute inset-x-0 bottom-0 z-30 h-56 border-t border-edge bg-panel shadow-[0_-8px_24px_rgba(0,0,0,.4)]">
      <div className="flex items-center justify-between border-b border-edge px-3 py-1.5">
        <span className="flex items-center gap-1.5 label">
          <History size={12} />
          Session timeline · {rows.length} entr{rows.length === 1 ? "y" : "ies"}
        </span>
        <div className="flex items-center gap-1.5">
          <button onClick={load} className="text-muted hover:text-accent" title="Refresh">
            <RefreshCw size={12} />
          </button>
          <button onClick={clear} className="text-muted hover:text-bad" title="Clear log">
            <Trash2 size={12} />
          </button>
          <button onClick={close} className="text-muted hover:text-ink">
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="flex h-[calc(100%-34px)]">
        <div className="min-w-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed">
          {rows.length === 0 && (
            <p className="py-6 text-center font-sans text-xs text-muted">
              No activity yet — run terminal commands or browse a web challenge;
              both land here
            </p>
          )}
          {rows.map((r, i) => (
            <div key={r.id} className="flex gap-2 py-0.5">
              <span className="w-6 shrink-0 text-right text-muted/60">
                {i + 1}
              </span>
              <span className="text-accent">
                {r.session_id === "web" ? "🌐" : "$"}
              </span>
              <span className="min-w-0 flex-1 break-all text-ink">
                {r.command}
              </span>
              <span className="shrink-0 text-muted/50">
                {r.created_at?.slice(11, 19)}
              </span>
            </div>
          ))}
        </div>

        <div className="w-56 shrink-0 border-l border-edge p-3">
          <div className="label mb-1.5">Turn into Memory</div>
          <input
            className="input mb-2 !py-1.5 text-xs"
            placeholder="solution title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button
            onClick={saveMemory}
            disabled={!rows.length || saving}
            className="btn btn-primary w-full justify-center"
          >
            <Brain size={13} />
            {saving ? "saving…" : "Save to Memory"}
          </button>
          <p className="mt-2 text-[10px] leading-relaxed text-muted">
            Stores all {rows.length} commands as attack-path steps + auto-detects
            tools used.
          </p>
        </div>
      </div>
    </div>
  );
}
