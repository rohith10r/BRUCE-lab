import React, { useState, useEffect } from "react";
import { Bell, X, Flag, CheckCircle2, FileText, Zap, Shield } from "lucide-react";
import { api } from "../api.js";

const ICON_MAP = {
  flag: Flag,
  solved: CheckCircle2,
  evidence: FileText,
  automation: Zap,
  other: Shield,
};

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function typeLabel(type) {
  const map = {
    flag: "Flag found",
    solved: "Challenge solved",
    evidence: "Evidence uploaded",
    automation: "Automation complete",
    other: "Alert",
  };
  return map[type] || type;
}

export default function Alerts() {
  const [alerts, setAlerts] = useState([]);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    const stored = JSON.parse(localStorage.getItem("ctf-alerts") || "[]");
    setAlerts(stored);
    setUnread(stored.filter((a) => !a.read).length);
  }, []);

  useEffect(() => {
    function onFlag(e) {
      const f = e.detail;
      if (!f?.flag) return;
      const a = {
        id: `flag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: "flag",
        title: typeLabel("flag"),
        body: f.flag,
        meta: f.challenge || "unknown challenge",
        time: new Date().toISOString(),
        read: false,
      };
      setAlerts((prev) => [a, ...prev.slice(0, 99)]);
      setUnread((u) => u + 1);
      persist();
    }
    function onSolved(e) {
      const c = e.detail;
      if (!c?.id) return;
      const a = {
        id: `solved-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: "solved",
        title: typeLabel("solved"),
        body: c.title,
        meta: `${c.platform || ""} · ${c.category || ""}`.trim(),
        time: new Date().toISOString(),
        read: false,
      };
      setAlerts((prev) => [a, ...prev.slice(0, 99)]);
      setUnread((u) => u + 1);
      persist();
    }
    function onEvidence(e) {
      const ev = e.detail;
      if (!ev?.name) return;
      const a = {
        id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: "evidence",
        title: typeLabel("evidence"),
        body: ev.name,
        meta: ev.kind || "file",
        time: new Date().toISOString(),
        read: false,
      };
      setAlerts((prev) => [a, ...prev.slice(0, 99)]);
      setUnread((u) => u + 1);
      persist();
    }
    function onAutoRun(e) {
      const d = e.detail;
      if (!d?.final) return;
      const a = {
        id: `auto-${d.id}`,
        type: "automation",
        title: typeLabel("automation"),
        body: `Run #${d.id} ${d.status}`,
        meta: `${d.stepCount} steps`,
        time: new Date().toISOString(),
        read: false,
      };
      setAlerts((prev) => [a, ...prev.slice(0, 99)]);
      setUnread((u) => u + 1);
      persist();
    }
    window.addEventListener("ctf:flag-found", onFlag);
    window.addEventListener("ctf:solved", onSolved);
    window.addEventListener("ctf:evidence-uploaded", onEvidence);
    window.addEventListener("ctf:automation-run", onAutoRun);
    return () => {
      window.removeEventListener("ctf:flag-found", onFlag);
      window.removeEventListener("ctf:solved", onSolved);
      window.removeEventListener("ctf:evidence-uploaded", onEvidence);
      window.removeEventListener("ctf:automation-run", onAutoRun);
    };
  }, []);

  function persist() {
    localStorage.setItem("ctf-alerts", JSON.stringify(alerts.slice(0, 100)));
  }

  function markRead(id) {
    setAlerts((prev) =>
      prev.map((a) => (a.id === id ? { ...a, read: true } : a))
    );
    setUnread((u) => Math.max(0, u - 1));
    persist();
  }

  function markAllRead() {
    setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    setUnread(0);
    persist();
  }

  function clearAll() {
    setAlerts([]);
    setUnread(0);
    localStorage.removeItem("ctf-alerts");
  }

  function removeOne(id) {
    setAlerts((prev) => prev.filter((a) => a.id !== id));
    persist();
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-edge px-3 py-2">
        <span className="flex items-center gap-1.5 label">
          <Bell size={13} />
          Alerts
          {unread > 0 && (
            <span className="rounded-full bg-bad px-1.5 py-0.5 font-mono text-[9px] text-white">
              {unread}
            </span>
          )}
        </span>
        <div className="flex items-center gap-1">
          {unread > 0 && (
            <button
              onClick={markAllRead}
              className="rounded px-1.5 py-0.5 text-[10px] text-muted hover:text-accent"
            >
              mark all read
            </button>
          )}
          {alerts.length > 0 && (
            <button
              onClick={clearAll}
              className="rounded px-1.5 py-0.5 text-[10px] text-muted hover:text-bad"
            >
              clear
            </button>
          )}
        </div>
      </div>

      {alerts.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted">
          <Bell size={32} className="opacity-30" />
          <p>No alerts yet</p>
          <p className="text-[10px]">Flags, solves, evidence & automations appear here</p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-edge">
          {alerts.map((a) => {
            const Icon = ICON_MAP[a.type] || ICON_MAP.other;
            return (
              <div
                key={a.id}
                className={`px-3 py-2.5 transition-colors ${
                  !a.read ? "bg-accent/5" : ""
                }`}
              >
                <div className="flex items-start gap-2">
                  <div className="shrink-0 mt-0.5">
                    {a.read ? (
                      <div className="h-2 w-2 rounded-full bg-edge" />
                    ) : (
                      <div className="h-2 w-2 rounded-full bg-accent animate-pulse" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-[11px] text-ink">
                        {a.title}
                      </span>
                      <span className="text-[9px] text-muted">{formatTime(a.time)}</span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-ink">
                      {a.body}
                    </div>
                    {a.meta && (
                      <div className="mt-0.5 truncate text-[10px] text-muted">{a.meta}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {!a.read && (
                      <button
                        onClick={() => markRead(a.id)}
                        className="rounded p-1 text-[10px] text-muted hover:text-ok"
                        title="Mark read"
                      >
                        <CheckCircle2 size={10} />
                      </button>
                    )}
                    <button
                      onClick={() => removeOne(a.id)}
                      className="rounded p-1 text-[10px] text-muted hover:text-bad"
                      title="Dismiss"
                    >
                      <X size={10} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}