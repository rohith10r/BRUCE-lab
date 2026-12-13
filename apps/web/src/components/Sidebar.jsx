import React from "react";
import { Terminal, Flag, Brain, Zap, LayoutList, KeyRound, Code, Globe, FileSearch, Shield, Bell } from "lucide-react";

const NAV = [
  { id: "workbench", icon: Terminal, label: "Terminals" },
  { id: "challenges", icon: LayoutList, label: "Challenges" },
  { id: "web", icon: Globe, label: "Web" },
  { id: "forensics", icon: FileSearch, label: "Forensics" },
  { id: "vault", icon: Flag, label: "Flag Vault" },
  { id: "loot", icon: KeyRound, label: "Loot Vault" },
  { id: "snippets", icon: Code, label: "Snippets" },
  { id: "memory", icon: Brain, label: "Memory" },
  { id: "automations", icon: Zap, label: "Automations" },
  { id: "alerts", icon: Bell, label: "Alerts" },
];

export default function Sidebar({ view, setView }) {
  return (
    <aside className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-edge bg-panel py-3 overflow-hidden">
      {NAV.map(({ id, icon: Icon, label }) => (
        <button
          key={id}
          onClick={() => setView(id)}
          title={label}
          className={`group relative flex h-10 w-10 items-center justify-center rounded-md transition-colors ${
            view === id
              ? "bg-raised text-accent"
              : "text-muted hover:bg-raised hover:text-ink"
          }`}
        >
          <Icon size={18} />
          {view === id && (
            <span className="absolute -left-3 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r bg-accent" />
          )}
          <span className="pointer-events-none absolute left-12 z-50 hidden whitespace-nowrap rounded border border-edge bg-raised px-2 py-1 text-[11px] text-ink shadow group-hover:block">
            {label}
          </span>
        </button>
      ))}
      <div className="mt-auto mb-2 flex flex-col items-center gap-1 w-full">
        <div className="flex h-10 w-10 items-center justify-center rounded-md text-muted/30 hover:text-muted/60" title="Bruce Lab">
          <Shield size={18} />
        </div>
        <span className="text-[9px] text-muted/40 rotate-90 origin-center whitespace-nowrap">
          🔐 crafted by rohith — Bruce Lab
        </span>
      </div>
    </aside>
  );
}

