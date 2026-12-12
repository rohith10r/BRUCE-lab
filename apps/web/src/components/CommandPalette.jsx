import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  Search,
  Terminal,
  Flag,
  Brain,
  Zap,
  LayoutList,
  FileText,
  Plus,
  Play,
  KeyRound,
  Code,
  ClipboardList,
  Hash,
  Binary,
  Globe,
  FileSearch,
  Database,
} from "lucide-react";
import { api, downloadFile } from "../api.js";

function loadClipboardHistory() {
  try {
    const raw = localStorage.getItem("ctf-clipboard-history");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function b64enc(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}
function b64dec(s) {
  const bin = atob(s.trim().replace(/\s+/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function hexenc(s) {
  return Array.from(new TextEncoder().encode(s), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}
function hexdec(s) {
  const clean = s.replace(/[\s:]/g, "");
  if (!clean || clean.length % 2) throw new Error("hex needs even length");
  if (!/^[0-9a-fA-F]+$/.test(clean)) throw new Error("invalid hex chars");
  return new TextDecoder().decode(
    Uint8Array.from(clean.match(/.{2}/g), (h) => parseInt(h, 16))
  );
}
function rot13(s) {
  return s.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}
function binenc(s) {
  return Array.from(new TextEncoder().encode(s), (b) =>
    b.toString(2).padStart(8, "0")
  ).join(" ");
}
function bindec(s) {
  const parts = s
    .replace(/[^01]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length || parts.some((p) => p.length !== 8))
    throw new Error("need 8-bit binary groups (e.g. 01100001)");
  return new TextDecoder().decode(
    Uint8Array.from(parts, (p) => parseInt(p, 2))
  );
}
function xore(key, text) {
  if (!key) throw new Error("empty key");
  const kb = new TextEncoder().encode(key);
  const tb = new TextEncoder().encode(text);
  const out = tb.map((b, i) => b ^ kb[i % kb.length]);
  const dec = new TextDecoder().decode(Uint8Array.from(out));
  if (dec.includes("\uFFFD"))
    return Array.from(out, (b) => b.toString(16).padStart(2, "0")).join("");
  return dec;
}

const ENCODE_OPS = {
  base64: (v) => b64enc(v),
  b64: (v) => b64enc(v),
  base64d: (v) => b64dec(v),
  b64d: (v) => b64dec(v),
  hex: (v) => hexenc(v),
  hexd: (v) => hexdec(v),
  rot13: (v) => rot13(v),
  url: (v) => encodeURIComponent(v),
  urld: (v) => decodeURIComponent(v),
  bin: (v) => binenc(v),
  bind: (v) => bindec(v),
  xor: (v) => {
    const sp = v.indexOf(" ");
    if (sp < 1) throw new Error("use: xor <key> <text>");
    return xore(v.slice(0, sp), v.slice(sp + 1));
  },
};

export function encodingToolItems(q) {
  const m = (q || "").match(/^([a-z0-9]+)\s+([\s\S]+)$/i);
  if (!m) return [];
  const op = m[1].toLowerCase();
  const fn = ENCODE_OPS[op];
  if (!fn) return [];
  try {
    const out = fn(m[2]);
    return [
      {
        kind: "tool",
        id: `tool-${op}-${out.slice(0, 24)}`,
        title: out.length > 140 ? out.slice(0, 140) + "…" : out,
        sub: `${op} · ↵ copy`,
        icon: Binary,
        run: () => navigator.clipboard.writeText(out),
      },
    ];
  } catch (err) {
    return [
      {
        kind: "tool",
        id: `tool-err-${op}`,
        title: `${op}: ${err.message}`,
        sub: "error",
        icon: Binary,
        run: () => {},
      },
    ];
  }
}

function fuzzyScore(query, text) {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t.includes(q)) return 100 - t.indexOf(q);
  let qi = 0;
  let score = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      qi++;
      score += 1;
    }
  }
  return qi === q.length ? score : 0;
}

export default function CommandPalette({ open, close, setView, onOpenChallenge }) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 20);
      loadAll();
    }
  }, [open]);

  async function loadAll() {
    try {
      const [flags, challenges, solutions, automations, notes, snippets, loot] =
        await Promise.all([
          api("/flags"),
          api("/challenges"),
          api("/solutions"),
          api("/automations"),
          api("/notes"),
          api("/snippets"),
          api("/loot"),
        ]);

      const cmds = [
        { kind: "action", id: "a-term", title: "New terminal tab", icon: Terminal, run: () => setView("workbench") },
        { kind: "action", id: "a-vault", title: "Open Flag Vault", icon: Flag, run: () => setView("vault") },
        { kind: "action", id: "a-loot", title: "Open Loot Vault", icon: KeyRound, run: () => setView("loot") },
        { kind: "action", id: "a-snip", title: "Open Snippets", icon: Code, run: () => setView("snippets") },
        { kind: "action", id: "a-mem", title: "Open Memory", icon: Brain, run: () => setView("memory") },
        { kind: "action", id: "a-auto", title: "Open Automations", icon: Zap, run: () => setView("automations") },
        { kind: "action", id: "a-chal", title: "Open Challenges", icon: LayoutList, run: () => setView("challenges") },
        { kind: "action", id: "a-web", title: "Open Web browser", icon: Globe, run: () => setView("web") },
        { kind: "action", id: "a-forensics", title: "Open Forensics — File Lab · machines · decrypt", icon: FileSearch, run: () => setView("forensics") },
        {
          kind: "action",
          id: "a-backup",
          title: "Backup database — download .db snapshot",
          sub: "auto-backup also runs before every trash purge",
          icon: Database,
          run: () => downloadFile("/api/backup/export"),
        },
        {
          kind: "action",
          id: "a-enc",
          title: "Encoding toolbox — base64 · hex · rot13 · url · bin · xor",
          sub: "type: base64 <text>",
          icon: Binary,
          run: () => {},
        },
      ];

      const clips = loadClipboardHistory().map((c, i) => ({
        kind: "clip",
        id: `clip-${i}`,
        title: c.text.length > 80 ? c.text.slice(0, 80) + "…" : c.text,
        sub: `clipboard · ${c.at || ""}`,
        icon: ClipboardList,
        run: () => navigator.clipboard.writeText(c.text),
      }));

      const data = [
        ...cmds,
        ...flags.map((f) => ({
          kind: "flag",
          id: `f-${f.id}`,
          title: f.flag,
          sub: f.challenge || f.platform || "flag",
          icon: Flag,
          run: () => setView("vault"),
        })),
        ...challenges.map((c) => ({
          kind: "challenge",
          id: `c-${c.id}`,
          title: c.title,
          sub: `${c.mode} · ${c.platform || "no platform"}`,
          icon: LayoutList,
          run: () => onOpenChallenge?.(c),
        })),
        ...solutions.map((s) => ({
          kind: "solution",
          id: `s-${s.id}`,
          title: s.title,
          sub: `memory · ${s.platform || ""}`,
          icon: Brain,
          run: () => setView("memory"),
        })),
        ...automations.map((a) => ({
          kind: "automation",
          id: `au-${a.id}`,
          title: a.name,
          sub: a.description || "playbook",
          icon: Play,
          run: () => setView("automations"),
        })),
        ...notes.map((n) => ({
          kind: "note",
          id: `n-${n.id}`,
          title: n.title || "Untitled note",
          sub: "note",
          icon: FileText,
          run: () => setView("workbench"),
        })),
        ...snippets.map((sn) => ({
          kind: "snippet",
          id: `sn-${sn.id}`,
          title: sn.name,
          sub: sn.category,
          icon: Code,
          run: () => setView("snippets"),
        })),
        ...loot.map((l) => ({
          kind: "loot",
          id: `l-${l.id}`,
          title: l.label || l.value.slice(0, 40),
          sub: `${l.kind} · ${l.source || "loot"}`,
          icon: l.kind === "hash" ? Hash : KeyRound,
          run: () => setView("loot"),
        })),
        ...clips,
      ];
      setItems(data);
    } catch (err) {
      console.error(err);
    }
  }

  const results = useMemo(() => {
    const tools = encodingToolItems(query);
    let rest;
    if (!query.trim()) rest = items.slice(0, 30);
    else
      rest = items
        .map((it) => ({
          it,
          score: Math.max(
            fuzzyScore(query, it.title),
            fuzzyScore(query, it.sub || "") * 0.7
          ),
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 30)
        .map((x) => x.it);
    return [...tools, ...rest].slice(0, 30);
  }, [query, items]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.children[active];
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function choose(it) {
    if (!it) return;
    close();
    it.run();
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[12vh]"
      onClick={close}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-edge bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-edge px-3 py-2.5">
          <Search size={15} className="text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(results[active]);
              } else if (e.key === "Escape") {
                close();
              }
            }}
            placeholder="Search flags, challenges, memory, playbooks…"
            className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted"
          />
          <kbd className="rounded border border-edge bg-raised px-1.5 py-0.5 text-[10px] text-muted">
            esc
          </kbd>
        </div>
        <div ref={listRef} className="max-h-72 overflow-y-auto py-1">
          {results.map((it, i) => {
            const Icon = it.icon;
            return (
              <button
                key={it.id}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(it)}
                className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs ${
                  i === active ? "bg-accent/15 text-ink" : "text-muted"
                }`}
              >
                <Icon
                  size={14}
                  className={i === active ? "text-accent" : "text-muted"}
                />
                <span className="flex-1 truncate font-medium text-ink">
                  {it.title}
                </span>
                {it.sub && (
                  <span className="max-w-36 truncate text-[10px] text-muted">
                    {it.sub}
                  </span>
                )}
                <span className="rounded bg-raised px-1 py-0.5 text-[9px] uppercase text-muted">
                  {it.kind}
                </span>
              </button>
            );
          })}
          {results.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-muted">
              No matches{query ? ` for "${query}"` : ""}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 border-t border-edge px-3 py-1.5 text-[10px] text-muted">
          <span>↑↓ navigate</span>
          <span>↵ open</span>
          {encodingToolItems(query).length > 0 && (
            <span className="text-accent">↵ copy result</span>
          )}
          <span className="ml-auto">Ctrl+K to toggle</span>
        </div>
      </div>
    </div>
  );
}
