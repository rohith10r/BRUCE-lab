import React, { useState, useRef, useCallback } from "react";
import { Plus, X, Bell, Zap, History, Search, ChevronUp, ChevronDown, Globe } from "lucide-react";
import { Allotment } from "allotment";
import "allotment/dist/style.css";
import TerminalView from "./TerminalView.jsx";
import AIChat from "./AIChat.jsx";
import Notes from "./Notes.jsx";
import Timeline from "./Timeline.jsx";
import HttpRepeater from "./HttpRepeater.jsx";
import { extractLoot } from "../loot.js";
import { api } from "../api.js";

const seenLoot = new Set();

function extractTargetIp(infra) {
  const m = (infra || "").match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
  return m ? m[0] : null;
}

function shq(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

export default function Workbench({
  activeChallenge,
  machine,
  reminder,
  clearReminder,
  onFlagCandidate,
  onLootCandidate,
  hidden = false,
}) {
  // id is stable for React/PTY; label is derived from index so numbers stay 1..n
  const [tabs, setTabs] = useState([{ id: 1 }]);
  const nextIdRef = useRef(2);
  const [activeTab, setActiveTab] = useState(1);
  const [scrollbacks, setScrollbacks] = useState({});
  const [serverSessions, setServerSessions] = useState({});
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [httpOpen, setHttpOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchMeta, setSearchMeta] = useState({ count: 0, index: -1 });
  const termInstances = useRef({});
  const searchInstances = useRef({});
  const targetIp = extractTargetIp(activeChallenge?.infra);

  // Bind challenge → active shell: export TARGET_IP + colored banner
  React.useEffect(() => {
    if (!activeChallenge) return;
    const ip = extractTargetIp(activeChallenge.infra);
    const label = ip
      ? `${activeChallenge.title} | TARGET_IP=${ip}`
      : activeChallenge.title;
    const cmd =
      (ip ? `export TARGET_IP=${shq(ip)}\n` : "") +
      `printf '\\n\\033[1;36m▶ bound: %s\\033[0m\\n' ${shq(label)}\n`;
    const t = setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("ctf:send-terminal", { detail: { text: cmd } })
      );
    }, 450);
    return () => clearTimeout(t);
  }, [activeChallenge]);

  // link the active shell's command log to the bound challenge (writeup export)
  React.useEffect(() => {
    const sid = serverSessions[activeTab];
    if (!sid) return;
    api("/timeline/link", {
      method: "POST",
      body: { session_id: sid, challenge_id: activeChallenge?.id ?? null },
    }).catch(() => {});
  }, [serverSessions, activeTab, activeChallenge]);

  const addTab = useCallback(() => {
    const id = nextIdRef.current++;
    setTabs((t) => [...t, { id }]);
    setActiveTab(id);
  }, []);

  React.useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "t") {
        e.preventDefault();
        addTab();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addTab]);

  // Ctrl+F — find in active terminal scrollback
  React.useEffect(() => {
    if (hidden) return;
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden]);

  const runSearch = useCallback(
    (q, dir = "next", opts = {}) => {
      const s = searchInstances.current[activeTab];
      if (!s) return;
      try {
        if (!q) {
          s.clear?.();
          setSearchMeta({ count: 0, index: -1 });
          return;
        }
        if (dir === "prev") s.findPrevious(q, opts);
        else s.findNext(q, opts);
      } catch {}
    },
    [activeTab]
  );

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQ("");
    setSearchMeta({ count: 0, index: -1 });
    Object.values(searchInstances.current).forEach((s) => {
      try {
        s?.clear?.();
      } catch {}
    });
  }, []);

  const closeTab = (id) => {
    setTabs((t) => {
      const next = t.filter((x) => x.id !== id);
      if (id === activeTab && next.length) setActiveTab(next[next.length - 1].id);
      return next;
    });
    delete scrollbacks[id];
  };

  const registerScrollback = (id, fn) => {
    termInstances.current[id] = fn;
  };

  const handleData = useCallback(
    (tabId, data) => {
      setScrollbacks((s) => {
        const next = (s[tabId] || "") + data;
        return { ...s, [tabId]: next.length > 20000 ? next.slice(-20000) : next };
      });
      // loot auto-capture (dedupe across session)
      const loot = extractLoot(data);
      if (loot && !seenLoot.has(loot.value)) {
        seenLoot.add(loot.value);
        if (seenLoot.size > 500) {
          const first = seenLoot.values().next().value;
          seenLoot.delete(first);
        }
        onLootCandidate?.(loot);
      }
    },
    [onLootCandidate]
  );

  const activeScrollback = scrollbacks[activeTab] || "";

  // Refit terminals when the workbench becomes visible again after a view switch
  React.useEffect(() => {
    if (hidden) return;
    const t = setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
      Object.values(termInstances.current).forEach((fn) => fn?.());
    }, 50);
    return () => clearTimeout(t);
  }, [hidden]);

  return (
    <div className={`flex h-full flex-col ${hidden ? "invisible" : ""}`}>
      {reminder && (
        <div className="flex items-center justify-between border-b border-warn/40 bg-warn/10 px-4 py-1.5 text-xs">
          <span className="flex items-center gap-2 text-warn">
            <Bell size={13} />
            <strong className="font-semibold">Similar past challenge:</strong>
            <span className="text-ink">{reminder.title}</span>
            {reminder.platform && (
              <span className="text-muted">· {reminder.platform}</span>
            )}
          </span>
          <div className="flex gap-2">
            <button
              className="text-warn underline-offset-2 hover:underline"
              onClick={() => {
                clearReminder();
                window.dispatchEvent(new CustomEvent("ctf:view-memory"));
              }}
            >
              view
            </button>
            <button className="text-muted hover:text-ink" onClick={clearReminder}>
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <Allotment vertical={false}>
          <Allotment.Pane preferredSize="62%" minSize={280}>
            <div className="flex h-full flex-col bg-base">
              <div className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-edge bg-panel px-1.5">
                {tabs.map((t, i) => (
                  <div
                    key={t.id}
                    onClick={() => setActiveTab(t.id)}
                    className={`group flex h-7 cursor-pointer items-center gap-1.5 rounded px-2.5 text-[11px] font-medium transition-colors ${
                      activeTab === t.id
                        ? "bg-term text-accent"
                        : "text-muted hover:bg-raised hover:text-ink"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        activeTab === t.id ? "bg-ok" : "bg-muted/50"
                      }`}
                    />
                    {`shell-${i + 1}`}
                    {tabs.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(t.id);
                        }}
                        className="hidden text-muted hover:text-bad group-hover:block"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  onClick={addTab}
                  title="New terminal (Ctrl+T)"
                  className="ml-1 rounded p-1 text-muted hover:bg-raised hover:text-accent"
                >
                  <Plus size={13} />
                </button>
                <div className="ml-auto flex items-center gap-1.5 pr-1 text-[10px] text-muted">
                  {activeChallenge && (
                    <button
                      onClick={() => setHttpOpen((o) => !o)}
                      title="HTTP repeater / fuzzer for this challenge"
                      className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold ${
                        httpOpen
                          ? "bg-accent text-black"
                          : "bg-raised text-accent hover:bg-accent/20"
                      }`}
                    >
                      <Globe size={10} />
                      http
                    </button>
                  )}
                  <Zap size={10} className="text-accent" />
                  {activeChallenge ? activeChallenge.title : "no challenge bound"}
                  {targetIp && (
                    <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ok">
                      {targetIp}
                    </span>
                  )}
                </div>
              </div>

              <div className="relative min-h-0 flex-1">
                {tabs.map((t) => (
                  <div
                    key={t.id}
                    className="absolute inset-0"
                    style={{
                      visibility: activeTab === t.id ? "visible" : "hidden",
                      pointerEvents: activeTab === t.id ? "auto" : "none",
                    }}
                  >
                    <TerminalView
                      sessionId={t.id}
                      active={activeTab === t.id}
                      onExit={() => closeTab(t.id)}
                      onDataCapture={(data) => handleData(t.id, data)}
                      onFlagCandidate={onFlagCandidate}
                      onServerSession={(sid) =>
                        setServerSessions((s) => ({ ...s, [t.id]: sid }))
                      }
                      onReady={(fitFn) => registerScrollback(t.id, fitFn)}
                      onSearchReady={(api) =>
                        (searchInstances.current[t.id] = api)
                      }
                      onSearchResults={(meta) => {
                        if (activeTab === t.id) setSearchMeta(meta);
                      }}
                    />
                  </div>
                ))}
                {searchOpen && (
                  <div className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-md border border-edge bg-panel px-2 py-1.5 shadow-2xl">
                    <Search size={12} className="text-muted" />
                    <input
                      autoFocus
                      value={searchQ}
                      onChange={(e) => {
                        const v = e.target.value;
                        setSearchQ(v);
                        runSearch(v, "next", { incremental: true });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          closeSearch();
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          runSearch(searchQ, e.shiftKey ? "prev" : "next");
                        }
                      }}
                      placeholder="find in scrollback…"
                      className="h-5 w-44 bg-transparent text-xs text-ink outline-none placeholder:text-muted"
                    />
                    <span className="w-12 text-right font-mono text-[10px] text-muted">
                      {searchQ
                        ? searchMeta.count > 0
                          ? `${Math.max(searchMeta.index, 0) + 1}/${searchMeta.count}`
                          : "0/0"
                        : ""}
                    </span>
                    <button
                      onClick={() => runSearch(searchQ, "prev")}
                      className="rounded p-0.5 text-muted hover:bg-raised hover:text-accent"
                      title="Previous (Shift+Enter)"
                    >
                      <ChevronUp size={12} />
                    </button>
                    <button
                      onClick={() => runSearch(searchQ, "next")}
                      className="rounded p-0.5 text-muted hover:bg-raised hover:text-accent"
                      title="Next (Enter)"
                    >
                      <ChevronDown size={12} />
                    </button>
                    <button
                      onClick={closeSearch}
                      className="rounded p-0.5 text-muted hover:bg-raised hover:text-bad"
                      title="Close (Esc)"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
                <Timeline
                  serverSessionId={serverSessions[activeTab] || null}
                  open={timelineOpen}
                  close={() => setTimelineOpen(false)}
                />
                {httpOpen && activeChallenge && (
                  <div className="absolute inset-x-0 bottom-0 top-0 z-30 overflow-y-auto border-t-2 border-accent bg-base p-2 shadow-[0_-8px_24px_rgba(0,0,0,0.5)]">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="label">HTTP · {activeChallenge.title}</span>
                      <button
                        onClick={() => setHttpOpen(false)}
                        className="rounded p-1 text-muted hover:text-bad"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <HttpRepeater challenge={activeChallenge} />
                  </div>
                )}
              </div>

              <div className="flex h-6 shrink-0 items-center gap-3 border-t border-edge bg-panel px-3 font-mono text-[10px] text-muted">
                <span>cwd: ~</span>
                <span>{tabs.length} session(s)</span>
                <button
                  onClick={() => setTimelineOpen((o) => !o)}
                  className={`flex items-center gap-1 font-sans hover:text-accent ${
                    timelineOpen ? "text-accent" : ""
                  }`}
                  title="Session command log"
                >
                  <History size={10} />
                  timeline
                </button>
                <span className="ml-auto">
                  Enter → send · ⇥ tool complete · Ctrl+T → tab · Ctrl+F → find
                </span>
              </div>
            </div>
          </Allotment.Pane>

          <Allotment.Pane preferredSize="38%" minSize={260}>
            <Allotment vertical>
              <Allotment.Pane minSize={180}>
                <div className="h-full bg-panel">
                  <AIChat
                    scrollback={activeScrollback}
                    challenge={activeChallenge}
                    machine={machine}
                  />
                </div>
              </Allotment.Pane>
              <Allotment.Pane minSize={140}>
                <div className="h-full border-t border-edge bg-panel">
                  <Notes challengeId={activeChallenge?.id ?? null} />
                </div>
              </Allotment.Pane>
            </Allotment>
          </Allotment.Pane>
        </Allotment>
      </div>
    </div>
  );
}
