import React, { useState, useCallback, useEffect, useRef } from "react";
import { Bell } from "lucide-react";
import TopBar from "./components/TopBar.jsx";
import Sidebar from "./components/Sidebar.jsx";
import Workbench from "./components/Workbench.jsx";
import FlagsVault from "./components/FlagsVault.jsx";
import Memory from "./components/Memory.jsx";
import Automations from "./components/Automations.jsx";
import Challenges from "./components/Challenges.jsx";
import WebSection from "./components/WebSection.jsx";
import FlagToast from "./components/FlagToast.jsx";
import MemoryToast from "./components/MemoryToast.jsx";
import CommandPalette from "./components/CommandPalette.jsx";
import Forensics from "./components/Forensics.jsx";
import LootVault from "./components/LootVault.jsx";
import Snippets from "./components/Snippets.jsx";
import LootToast from "./components/LootToast.jsx";
import Alerts from "./components/Alerts.jsx";
import HelpPanel from "./components/HelpPanel.jsx";
import { api } from "./api.js";

const STOPWORDS = new Set([
  "the","and","with","for","from","that","this","challenge","box","task","level","easy","medium","hard",
]);

function tokens(s) {
  return (s || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

async function findSimilarSolved(ch) {
  const titleToks = new Set(tokens(ch.title));
  if (!titleToks.size) return [];
  const cat = (ch.category || "").toLowerCase();
  const plat = (ch.platform || "").toLowerCase();
  const [chals, flags] = await Promise.all([
    api("/challenges"),
    api("/flags"),
  ]);
  const matches = [];
  const seen = new Set();
  for (const c of chals) {
    if (c.status !== "solved") continue;
    if (ch.id && c.id === ch.id) continue;
    const shared = tokens(c.title).filter((t) => titleToks.has(t));
    if (!shared.length) continue;
    const sameCat = cat && (c.category || "").toLowerCase() === cat;
    const samePlat = plat && (c.platform || "").toLowerCase() === plat;
    if (shared.length >= 2 || ((sameCat || samePlat) && shared.length >= 1)) {
      const key = `c-${c.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        matches.push({
          kind: "challenge",
          title: c.title,
          sub: [c.platform, c.category, c.points ? `${c.points} pts` : ""]
            .filter(Boolean)
            .join(" · "),
        });
      }
    }
  }
  for (const f of flags) {
    if (f.status !== "solved" || !f.challenge) continue;
    const shared = tokens(f.challenge).filter((t) => titleToks.has(t));
    if (shared.length < 2) continue;
    const key = `f-${f.challenge}`;
    if (!seen.has(key)) {
      seen.add(key);
      matches.push({
        kind: "flag",
        title: f.challenge,
        sub: [f.platform, "flag vault"].filter(Boolean).join(" · "),
      });
    }
  }
  return matches;
}

const VIEWS = new Set([
  "workbench", "challenges", "web", "vault", "loot", "snippets", "memory",
  "automations", "forensics", "alerts",
]);

function initialView() {
  try {
    const h = window.location.hash.slice(1);
    if (VIEWS.has(h)) return h;
  } catch {}
  return "workbench";
}

export default function App() {
  const [view, setView] = useState(initialView);
  const [webId, setWebId] = useState(null);
  const [activeChallenge, setActiveChallenge] = useState(null);
  const [activeMachine, setActiveMachine] = useState(null);
  const [reminder, setReminder] = useState(null);
  const [flagCandidate, setFlagCandidate] = useState(null);
  const [memoryCandidate, setMemoryCandidate] = useState(null);
  const [lootCandidate, setLootCandidate] = useState(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [aiNotice, setAiNotice] = useState(null);
  const [similar, setSimilar] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);

  // Popup when a solve matches a challenge solved before
  useEffect(() => {
    let cancelled = false;
    async function onSolved(e) {
      const ch = e.detail;
      if (!ch?.title || ch.title.length < 3) return;
      try {
        const matches = await findSimilarSolved(ch);
        if (!cancelled && matches.length) {
          setSimilar({ title: ch.title, matches: matches.slice(0, 5) });
        }
      } catch {}
    }
    window.addEventListener("ctf:solved", onSolved);
    return () => {
      cancelled = true;
      window.removeEventListener("ctf:solved", onSolved);
    };
  }, []);

  // verified flag → offer one-click save to Memory
  useEffect(() => {
    function onVerified(e) {
      if (e.detail?.flag && e.detail?.title) setMemoryCandidate(e.detail);
    }
    window.addEventListener("ctf:verified", onVerified);
    return () => window.removeEventListener("ctf:verified", onVerified);
  }, []);

  const openWorkbench = useCallback(async (challenge = null) => {
    setActiveChallenge(challenge);
    setView("workbench");
    setReminder(null);
    if (!challenge) return;
    try {
      // build a search query from title + tags + category
      const words = [
        challenge.title,
        challenge.category,
        ...(challenge.tags || []),
      ]
        .join(" ")
        .split(/\s+/)
        .filter((w) => w.length > 2)
        .slice(0, 4);
      if (!words.length) return;
      const matches = await api(
        `/solutions/search?q=${encodeURIComponent(words.join(" "))}`
      );
      if (matches.length > 0) setReminder(matches[0]);
    } catch {
      /* search is best-effort */
    }
  }, []);

  // Bind the challenge open in the web browser as the workbench/AI context —
  // otherwise the assistant never sees "the challenge running on there".
  const webSyncRef = useRef(null);
  useEffect(() => {
    if (!webId) return;
    if (webSyncRef.current === webId) return;
    webSyncRef.current = webId;
    let alive = true;
    (async () => {
      try {
        const rows = await api("/challenges");
        const row = rows.find((c) => c.id === webId);
        if (alive && row) {
          setActiveChallenge((cur) => (cur && cur.id === webId ? cur : row));
        }
      } catch {}
    })();
    return () => {
      alive = false;
    };
  }, [webId]);

  // Hash deep-link: #forensics opens the File Lab directly (desktop shortcut)
  useEffect(() => {
    function onHash() {
      const v = window.location.hash.slice(1);
      if (VIEWS.has(v)) setView(v);
    }
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (window.location.hash.slice(1) !== view) {
      history.replaceState(null, "", `#${view}`);
    }
  }, [view]);

  // Auto-start OmniRoute + Claude on first load
  useEffect(() => {
    let started = false;
    async function autoStart() {
      if (started) return;
      started = true;
      try {
        // Start OmniRoute MCP bridge
        await api("/ai/omnirun/start", { method: "POST" });
      } catch {}
      try {
        // Start a background Claude agent run if we have an active challenge
        const ch = activeChallenge;
        if (ch) {
          const prompt = `You are helping with the Bruce Lab challenge "${ch.title}" (${ch.platform || "unknown"}). 
Category: ${ch.category || "unknown"}. Infrastructure: ${ch.infra || "none provided"}.
Start by running a quick reconnaissance (nmap top ports, then web enum if HTTP open).
Report findings as you go. Use tools aggressively.`;
          await api("/ai/claude/start", {
            method: "POST",
            body: { prompt, challengeId: ch.id },
          });
        }
      } catch {}
    }
    autoStart();
  }, [activeChallenge]);

  // Bound machine persists across reloads (rehydrated by id)
  useEffect(() => {
    try {
      const id = Number(localStorage.getItem("ctf-active-machine"));
      if (id) {
        api("/machines")
          .then((rows) => {
            const m = rows.find((r) => r.id === id);
            if (m) setActiveMachine(m);
          })
          .catch(() => {});
      }
    } catch {}
  }, []);
  useEffect(() => {
    try {
      if (activeMachine) localStorage.setItem("ctf-active-machine", String(activeMachine.id));
      else localStorage.removeItem("ctf-active-machine");
    } catch {}
  }, [activeMachine]);

  // "ask AI" from Forensics → jump to workbench with the prompt prefilled
  useEffect(() => {
    function onAiPrompt() {
      setView("workbench");
    }
    window.addEventListener("ctf:ai-prompt", onAiPrompt);
    return () => window.removeEventListener("ctf:ai-prompt", onAiPrompt);
  }, []);

  useEffect(() => {
    function onCopy(e) {
      const text =
        e.clipboardData?.getData("text") || window.getSelection()?.toString();
      if (!text || text.length > 5000) return;
      // clipboard history (cap 50, palette-retrievable)
      try {
        const raw = localStorage.getItem("ctf-clipboard-history");
        const hist = raw ? JSON.parse(raw) : [];
        if (!hist.some((h) => h.text === text)) {
          hist.unshift({ text, at: new Date().toISOString().slice(11, 19) });
          localStorage.setItem(
            "ctf-clipboard-history",
            JSON.stringify(hist.slice(0, 50))
          );
        }
      } catch {}
      if (extractFlag(text)) setFlagCandidate(text);
    }
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, []);

  // flag auto-hunter: live events from the server (/ws/events) — vaulted
  // hits surface as the flag toast; official-hash matches auto-solve
  useEffect(() => {
    let ws = null;
    let closed = false;
    function connect() {
      if (closed) return;
      try {
        const proto = window.location.protocol === "https:" ? "wss" : "ws";
        ws = new WebSocket(`${proto}://${window.location.host}/ws/events`);
      } catch {
        setTimeout(connect, 4000);
        return;
      }
      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg?.type === "agent-run" || msg?.type === "agent-event") {
          try {
            window.dispatchEvent(new CustomEvent("ctf:agent-run", { detail: msg }));
          } catch {}
          return;
        }
        if (msg?.type === "recon-run") {
          try {
            window.dispatchEvent(new CustomEvent("ctf:recon-run", { detail: msg }));
          } catch {}
          return;
        }
        if (msg?.type === "automation-run") {
          try {
            window.dispatchEvent(new CustomEvent("ctf:automation-run", { detail: msg }));
          } catch {}
          return;
        }
        if (msg?.type !== "flag-found") return;
        const first = Array.isArray(msg.flags) ? msg.flags[0] : null;
        if (first) {
          setFlagCandidate({
            text: first,
            auto: true,
            source: msg.source || "server",
          });
        }
        if (msg.solved) {
          const d = msg.solved;
          try {
            window.dispatchEvent(
              new CustomEvent("ctf:verified", {
                detail: {
                  challenge_id: d.id,
                  title: d.title,
                  platform: d.platform || "",
                  category: d.category || "",
                  tags: d.tags || [],
                  infra: d.infra || "",
                  flag: d.flag,
                },
              })
            );
          } catch {}
          try {
            window.dispatchEvent(
              new CustomEvent("ctf:solved", {
                detail: {
                  id: d.id,
                  title: d.title,
                  category: d.category,
                  tags: d.tags,
                  platform: d.platform,
                },
              })
            );
          } catch {}
        }
      };
      ws.onclose = () => {
        if (!closed) setTimeout(connect, 3000);
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
    }
    connect();
    return () => {
      closed = true;
      try {
        ws && ws.close();
      } catch {}
    };
  }, []);

  // #11 — notify when AI finishes while user is on another view/tab
  useEffect(() => {
    function onAiDone(e) {
      const preview = (e.detail?.preview || "").slice(0, 120);
      const elsewhere = view !== "workbench" || document.hidden;
      if (elsewhere) {
        setAiNotice(preview);
        setTimeout(() => setAiNotice(null), 6000);
        try {
          if (Notification.permission === "granted") {
            new Notification("Bruce Lab — AI reply ready", { body: preview });
          }
        } catch {}
      }
    }
    window.addEventListener("ctf:ai-done", onAiDone);
    return () => window.removeEventListener("ctf:ai-done", onAiDone);
  }, [view]);

  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", onKey);
    const onViewMemory = () => setView("memory");
    window.addEventListener("ctf:view-memory", onViewMemory);
    const onHelp = () => setHelpOpen(true);
    window.addEventListener("ctf:help-open", onHelp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("ctf:view-memory", onViewMemory);
      window.removeEventListener("ctf:help-open", onHelp);
    };
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <TopBar view={view} setView={setView} />
      <div className="flex min-h-0 flex-1">
        <Sidebar view={view} setView={setView} />
        <main className="min-w-0 flex-1">
          {/* Keep Workbench mounted so PTY/WebSocket survive view switches */}
          <div
            className="h-full"
            style={{ display: view === "workbench" ? "block" : "none" }}
          >
            <Workbench
              activeChallenge={activeChallenge}
              machine={activeMachine}
              reminder={reminder}
              clearReminder={() => setReminder(null)}
              onOpenMemory={(ch) => setReminder(ch)}
              onFlagCandidate={(text) => setFlagCandidate(text)}
              onLootCandidate={(loot) => setLootCandidate(loot)}
              hidden={view !== "workbench"}
            />
          </div>
          {/* Keep Web mounted so the live challenge page survives view switches */}
          <div
            className="h-full"
            style={{ display: view === "web" ? "block" : "none" }}
          >
            <WebSection
              challengeId={webId}
              onChallengeId={setWebId}
              hidden={view !== "web"}
            />
          </div>
          {view !== "workbench" && view !== "web" && (
            <div className="h-full">
              {view === "challenges" && (
                <Challenges
                  onOpen={openWorkbench}
                  setReminder={setReminder}
                  onOpenWeb={(id) => {
                    setWebId(id);
                    setView("web");
                  }}
                />
              )}
              {view === "vault" && <FlagsVault />}
              {view === "loot" && (
                <LootVault
                  onRun={(text) => {
                    setView("workbench");
                    setTimeout(
                      () =>
                        window.dispatchEvent(
                          new CustomEvent("ctf:send-terminal", {
                            detail: {
                              text: text.endsWith("\n") ? text : text + "\n",
                            },
                          })
                        ),
                      300
                    );
                  }}
                />
              )}
              {view === "snippets" && (
                <Snippets
                  onRun={(text) => {
                    setView("workbench");
                    setTimeout(
                      () =>
                        window.dispatchEvent(
                          new CustomEvent("ctf:send-terminal", {
                            detail: {
                              text: text.endsWith("\n") ? text : text + "\n",
                            },
                          })
                        ),
                      300
                    );
                  }}
                />
              )}
              {view === "memory" && (
                <Memory onOpenChallenge={openWorkbench} />
              )}
              {view === "automations" && <Automations />}
              {view === "forensics" && (
                <Forensics
                  activeMachine={activeMachine}
                  onBindMachine={setActiveMachine}
                />
              )}
              {view === "alerts" && <Alerts />}
            </div>
          )}
        </main>
      </div>
      <FlagToast
        candidate={flagCandidate}
        clear={() => setFlagCandidate(null)}
      />
      <MemoryToast
        candidate={memoryCandidate}
        clear={() => setMemoryCandidate(null)}
      />
      <LootToast
        candidate={lootCandidate}
        clear={() => setLootCandidate(null)}
      />
      {aiNotice && (
        <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-accent/50 bg-panel px-4 py-2 text-xs shadow-2xl">
          <span className="text-accent">✦ AI reply ready:</span>{" "}
          <span className="text-ink">{aiNotice}</span>
        </div>
      )}
      {similar && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => setSimilar(null)}
        >
          <div
            className="card w-96 animate-[fadeIn_.15s_ease-out] border-accent/50 p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-accent">
              <Bell size={14} />
              Similar challenge solved before
            </div>
            <p className="mb-3 text-xs text-muted">
              You solved <span className="text-ink">“{similar.title}”</span> —
              these past solves look related:
            </p>
            <div className="mb-3 max-h-52 space-y-1.5 overflow-y-auto">
              {similar.matches.map((m, i) => (
                <div
                  key={i}
                  className="flex items-center gap-2 rounded border border-edge bg-raised px-2.5 py-1.5"
                >
                  <span
                    className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${
                      m.kind === "challenge"
                        ? "bg-accent/15 text-accent"
                        : "bg-ok/15 text-ok"
                    }`}
                  >
                    {m.kind}
                  </span>
                  <span className="flex-1 truncate text-xs text-ink">
                    {m.title}
                  </span>
                  {m.sub && (
                    <span className="max-w-36 truncate text-[10px] text-muted">
                      {m.sub}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setSimilar(null)}
                className="btn !py-1"
              >
                dismiss
              </button>
              <button
                onClick={() => {
                  setSimilar(null);
                  setView("memory");
                }}
                className="btn btn-primary !py-1"
              >
                open memory
              </button>
            </div>
          </div>
        </div>
      )}
      <CommandPalette
        open={paletteOpen}
        close={() => setPaletteOpen(false)}
        setView={setView}
        onOpenChallenge={openWorkbench}
      />
      <HelpPanel open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}

