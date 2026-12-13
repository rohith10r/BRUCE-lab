import React, { useEffect, useState } from "react";
import { Terminal, Flag, Brain, Zap, LayoutList, KeyRound, Code, Globe, FileSearch, Database, Bell, BookOpen } from "lucide-react";
import { BAT_PATH, BAT_VIEWBOX } from "../bat";
import { downloadFile } from "../api.js";

const NAV = [
  { id: "workbench", label: "Terminal", icon: Terminal },
  { id: "challenges", label: "Challenges", icon: LayoutList },
  { id: "web", label: "Web", icon: Globe },
  { id: "forensics", label: "Forensics", icon: FileSearch },
  { id: "vault", label: "Vault", icon: Flag },
  { id: "loot", label: "Loot", icon: KeyRound },
  { id: "snippets", label: "Snippets", icon: Code },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "automations", label: "Automations", icon: Zap },
  { id: "alerts", label: "Alerts", icon: Bell },
];

export default function TopBar({ view, setView }) {
  const [health, setHealth] = useState(false);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(() => setHealth(true))
      .catch(() => setHealth(false));
  }, []);

  return (
    <header className="flex h-11 shrink-0 items-center justify-between border-b border-edge bg-panel px-3 top-0">
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <span
            className="flex h-6 w-7 items-center justify-center rounded bg-gradient-to-br from-[#e31b23] to-[#6b0d12]"
            title="Bruce Lab"
          >
            <svg viewBox={BAT_VIEWBOX} className="h-3.5 w-auto fill-black" aria-hidden="true">
              <path d={BAT_PATH} />
            </svg>
          </span>
          <span className="text-sm font-semibold tracking-tight">
            Bruce <span className="text-accent">Lab</span>
          </span>
        </div>
        <nav className="flex items-center gap-0.5">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                view === id
                  ? "bg-raised text-accent"
                  : "text-muted hover:bg-raised hover:text-ink"
              }`}
            >
              <Icon size={13} />
              {label}
            </button>
          ))}
        </nav>
      </div>
      <div className="flex items-center gap-3 text-[11px] text-muted">
        <button
          onClick={() => downloadFile("/api/backup/export")}
          className="flex items-center gap-1 rounded border border-edge bg-raised px-2 py-0.5 text-[10px] hover:border-accent hover:text-accent"
          title="Download a fresh database backup (.db snapshot)"
        >
          <Database size={11} />
          <span className="hidden sm:inline">Backup</span>
        </button>
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("ctf:help-open"))}
          className="flex items-center gap-1 rounded border border-edge bg-raised px-2 py-0.5 text-[10px] hover:border-accent hover:text-accent"
          title="Help & Guide"
        >
          <BookOpen size={11} />
          <span className="hidden sm:inline">Guide</span>
        </button>
        <button
          onClick={() =>
            window.dispatchEvent(
              new KeyboardEvent("keydown", { key: "k", ctrlKey: true })
            )
          }
          className="flex items-center gap-1 rounded border border-edge bg-raised px-2 py-0.5 text-[10px] hover:border-accent hover:text-accent"
          title="Command palette"
        >
          <span className="font-mono text-[10px]">Ctrl+K</span>
        </button>
        <span className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              health ? "bg-ok" : "bg-bad"
            }`}
          />
          server {health ? "online" : "offline"}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-ok" />
          claude
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-ok" />
          opencode
        </span>
      </div>
    </header>
  );
}
