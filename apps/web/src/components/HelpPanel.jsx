import React, { useState } from "react";
import { BookOpen, X, ChevronRight, ChevronDown } from "lucide-react";

const SECTIONS = [
  {
    id: "quickstart",
    title: "1. Quick Start — Your First 5 Minutes",
    items: [
      "Open http://localhost:5173 (or http://<your-ip>:5173 for LAN).",
      "Server must be running first: cd apps/server && node src/index.js (port 4781).",
      "Web UI: cd apps/web && npx vite --port 5173 --host 0.0.0.0.",
      "Click **Challenges** in the top nav → **New** button.",
      "Fill: Title (required), Platform (HTB / THM / custom), Category (web, pwn, rev, crypto…), Points, Tags (comma-separated), Infrastructure (IP + ports, e.g. 10.10.10.5 · 80/tcp http · 22/tcp ssh).",
      "Optionally add **Description** (background story) and **Hints** (progressive — shown one at a time as the player gets stuck).",
      "If mode = Build, add an **Official flag** (stored as SHA-256 hash, never plaintext).",
      "Click **Create challenge**.",
      "Click **Open workspace** on the card → Terminal view opens with the challenge bound as AI context.",
      "Click the **tools** button on any challenge card → right sidebar opens with status dropdown, Time & attempts, Flag pattern, Dependencies, Failed attempts, Description, Docker, Scans, Recon, RAG Search, HTTP Repeater, Flag patterns, Hints, Burp notes, and export.",
      "Open the **Guide** button (top-right) any time to come back here.",
    ],
  },
  {
    id: "views",
    title: "2. Every View Explained (Top Nav Left → Right)",
    items: [
      "**Terminal (Workbench)** — Main workspace. PTY terminal tabs (Kali WSL or PowerShell), AI chatbot panel on the right, Notes panel, reminder toasts for similar past solves. This is where you spend most of your time.",
      "",
      "**Challenges** — All challenges in 3 modes: Compete (live CTF events), Practice (HTB/THM boxes), Build (your own). Each card shows title, platform, category, points, tags, infra, dependency chain (requires), time tracker (⏱) and failed-attempt count. Category chips filter by tag (🌐 web highlighted). Status badge: open / in-progress / stuck / solved. Buttons: Open workspace, Globe (browse live), tools (sidebar), ✓ mark solved, 🗑 delete (soft → trash), flag? (verify official flag). See section 12 for the Hard-CTF toolkit.",
      "",
      "**Web** — Built-in browser for live challenges. Load a URL, it proxies through the hub (avoids CORS). HTTP Repeater: craft GET/POST/PUT with custom headers, body, cookies. Fuzzer: FUZZ marker in URL/header/body, up to 300 payloads, 5 concurrent workers, live response table (status, length, time, redirect location). Session jar: cookies persist per challenge.",
      "",
      "**Forensics** — File Lab with tabs: Files (upload up to 25 MB, sha256/md5, auto-analyze, strings, hexdump, triage verdict), Stego (zsteg/steghide/exiftool), Extract (binwalk/foremost/scalpel + auto flag hunt), PCAP (tshark: DNS/HTTP/TLS/creds/files), Crypto (RSA keys, certs, JWT, hashes, base64/hex blobs), Image (exiftool/identify/stegdetect), Machines (virtual targets with name/IP/OS/status/notes — bind one to inject into AI), Decrypt (XOR, RC4, AES-ECB/CBC/CTR with key sweep), YARA (scan + custom rules), XOR/AES decrypt, key sweep.",
      "",
      "**Vault (Flags)** — All vaulted flags with challenge name, platform, points, status (found/solved). Auto-hunter vaults flags from: terminal output, HTTP responses, proxy traffic, repeater, evidence files, automations, agent runs. Verify against official hashes → auto-solves the challenge.",
      "",
      "**Loot** — Credential vault: kind (cred, hash, cookie, token, key), label, value, source. Global across challenges (creds often shared). One-click: run hash in terminal, copy value, delete (soft).",
      "",
      "**Snippets** — Command templates with variables: {{TARGET}}, {{LHOST}}, {{LPORT}}, {{HASH}}, {{DOMAIN}}, {{USER}}, {{PASS}}, {{TOKEN}}, {{IFACE}}, {{PORT}}. Categories: rev-shell, shell, enum, creds, privesc, web, network. Click to run in terminal (variables substituted) or copy. Auto-seeded: 26+ snippets.",
      "",
      "**Memory** — Writeup library. Solutions with title, platform, category, tags, infra, attack steps, tools, writeup (Markdown). Sources: manual create, timeline save-memory (one-click from terminal session), AI agent saves. FTS search + tag filter. Embeddings for semantic search.",
      "",
      "**Automations** — Multi-step playbooks. Steps: one command per line with {{TARGET}} etc. Run: pick Kali WSL or PowerShell, enter target, Start. Live per-step status dots, expandable output, run history, stop button. One run at a time per playbook (409 on concurrent). Auto flag hunt + timeline logging per step.",
      "",
      "**Alerts** — Notification center. Events: flag found, challenge solved, evidence uploaded, automation complete. Per-alert read/unread, dismiss, mark-all-read, clear. Unread badge on nav icon. Persists across reloads.",
    ],
  },
  {
    id: "chatbots",
    title: "3. AI Chatbots — How They See Your Challenge",
    items: [
      "**Where**: Terminal view → right panel. Models: opencode (local, free), Claude Code, ChatGPT (needs OPENAI_API_KEY), DeepSeek (needs DEEPSEEK_API_KEY). Each model keeps its own separate thread + backend session.",
      "",
      "**Context auto-injected into every message** (no need to paste):",
      "  • **Challenge Description** — full text from the challenge's Description field.",
      "  • **Hints (progressive)** — all hints numbered, so AI knows what's been revealed.",
      "  • Challenge title, platform, category, points, status, infra (IPs/ports), tags.",
      "  • **Terminal scrollback** — check the checkbox to attach last 6000 chars of active terminal.",
      "  • **Attached files/images** — click 'attach file', paste, or drag-drop (text/code/images).",
      "  • **Machine context** — if you bound a machine in Forensics (name, IP, OS, status, notes).",
      "  • **HTTP repeater history** — last 10 requests with method, URL, status, timing.",
      "  • **Custom flag patterns** — your regex rules from Flag Patterns panel + this challenge's own Flag pattern (per-challenge regex).",
      "  • **Failed attempts** — wrong flags + failed payloads as 'DEAD ENDS — do NOT repeat'.",
      "  • **Dependencies** — prerequisite challenge status + their writeups (info you may need).",
      "  • **Stuck directive** — when status = stuck, AI is told to reason step-by-step and avoid dead ends (see section 12).",
      "  • **Loot vault** — recent 12 credentials/hashes.",
      "  • **Related writeups** — last 2 solutions matching this challenge.",
      "  • **Recent commands** — last 25 timeline entries for this challenge.",
      "",
      "**Tools the AI can call** (auto-discovered, no setup):",
      "  • http_request — full HTTP client (GET/POST/PUT/DELETE, headers, body, cookies)",
      "  • http_fuzz — Burp-style fuzzer (FUZZ marker, payloads, concurrent)",
      "  • All MCP tools if running: nmap, nuclei, ffuf, gobuster, nikto, subfinder, hydra, hashcat, john, etc.",
      "",
      "**Agent mode** (toggle): multi-round autonomous tool use (up to 6 rounds), model iterates until it has an answer. Toggle visible in input area.",
      "",
      "**Background runs** (when agent mode ON): survives view switches, checkpointed every tool round, resumable after crashes, progress visible in runs panel, stop/resume buttons.",
      "",
      "**Usage meter**: token count shown next to 'AI Assistant' label (prompt + completion tokens across all calls).",
    ],
  },
  {
    id: "forensics",
    title: "4. Forensics Deep Dive",
    items: [
      "**Upload**: Files tab → drag-drop or click. Max 25 MB. Stored in data/evidence/. Auto-analyzes: sha256, md5, file magic, entropy, strings (ASCII+UTF-16), hexdump (first 2KB), triage verdict (ransomware-likely / suspicious / clean).",
      "",
      "**Stego tab**: Select image → run. zsteg (PNG LSB), steghide (JPG/PNG with password), exiftool (metadata), strings. Shows: hidden data, embedded files, metadata, potential passwords.",
      "",
      "**Extract tab**: binwalk (carve embedded files/archives), foremost (file carving), scalpel (aggressive carving). Extracted files listed + **auto flag hunt** on all extracted content.",
      "",
      "**PCAP tab**: tshark network analysis. Shows: DNS queries, HTTP requests/responses, TLS handshakes, credentials in cleartext, embedded files, IP conversations, certificate info.",
      "",
      "**Crypto tab**: Scans for RSA private keys, X.509 certificates, JWT tokens, common hashes (MD5/SHA1/SHA256), base64 blobs (auto-decode), hex blobs (auto-decode), cipher algorithm mentions in strings.",
      "",
      "**Image tab**: deep image analysis — exiftool (EXIF/GPS/camera), identify (ImageMagick dimensions/colors), stegdetect (JPG steganography detection).",
      "",
      "**Decrypt tab**: XOR (repeating key), RC4, AES-ECB/CBC/CTR. Input: base64 or hex ciphertext. Key sweep: try common keys + dictionary. Auto-analyzes decrypted output.",
      "",
      "**YARA tab**: scan evidence against YARA rules. Built-in ransomware rules + custom rules (add your own).",
      "",
      "**Machines tab**: create virtual targets (name, IP, OS, status todo/active/pwned/done, notes). Bind one → injected into every AI message as context. Persisted in localStorage + DB.",
      "",
      "**Kali tools required** (install once in WSL):",
      "  sudo apt update && sudo apt install -y zsteg steghide binwalk foremost scalpel tshark exiftool imagemagick stegdetect",
    ],
  },
  {
    id: "snippets",
    title: "5. Snippets — Reusable Commands",
    items: [
      "**View**: Snippets in top nav. Categories: rev-shell, shell, enum, creds, privesc, web, network.",
      "",
      "**Auto-seeded 26+ snippets** including:",
      "  • Reverse shells: bash TCP, python, nc mkfifo, PowerShell, listener",
      "  • Enum: full TCP scan (nmap), UDP top 20, gobuster dirs, nikto, Windows enum",
      "  • Creds: hashcat MD5/NTLM, john shadow, impacket-lookupsid",
      "  • Privesc: sudo -l, SUID find, cron list, linpeas",
      "  • Web: sqlmap basic, ffuf vhost, JWT decode",
      "  • Network: responder, smbclient, snmpwalk",
      "",
      "**Variables** auto-substituted when running: {{TARGET}}, {{LHOST}}, {{LPORT}}, {{HASH}}, {{DOMAIN}}, {{USER}}, {{PASS}}, {{TOKEN}}, {{IFACE}}, {{PORT}}.",
      "",
      "**Actions**: click → runs in terminal (variables filled from active challenge/loot), copy button, edit body, delete.",
      "",
      "**Create**: + New snippet → category, name, body (use {{VARS}} for reuse).",
    ],
  },
  {
    id: "alerts",
    title: "6. Alerts — Notification Center",
    items: [
      "**View**: Alerts in top nav (bell icon). Shows all events across the hub.",
      "",
      "**Event types**:",
      "  • 🚩 **Flag found** — auto-hunter found a flag in terminal/HTTP/proxy/evidence/automation output. Shows the flag text + source challenge.",
      "  • ✅ **Challenge solved** — official flag verified (auto or manual). Shows challenge title + platform.",
      "  • 📁 **Evidence uploaded** — file added to Forensics. Shows filename + kind.",
      "  • ⚡ **Automation complete** — background run finished (done/failed/stopped). Shows run ID + step count.",
      "",
      "**Actions per alert**: ✓ mark read (removes pulse dot), ✕ dismiss (removes from list).",
      "",
      "**Bulk actions**: 'mark all read' (clears unread badge), 'clear' (removes all).",
      "",
      "**Unread badge**: red count on the Alerts nav icon when new events arrive.",
      "",
      "**Persistence**: stored in localStorage (last 100 alerts), survives page reloads.",
      "",
      "**Live updates**: alerts appear in real-time via WebSocket — no refresh needed.",
    ],
  },
  {
    id: "memory",
    title: "7. Memory — Writeup Library",
    items: [
      "**View**: Memory in top nav. Your personal writeup/solution database.",
      "",
      "**Entry fields**: title, platform, category, tags (array), infra (IPs/ports), steps (ordered attack path), tools (list), writeup (full Markdown).",
      "",
      "**How entries are created**:",
      "  • Manual: + New → fill in fields.",
      "  • From Timeline: Terminal → Timeline panel → 'save memory' (converts session commands to steps).",
      "  • From AI: when flag verified, toast offers 'save to Memory' (prefills title, platform, category, tags, infra, flag).",
      "  • From RAG: search past solutions, open, edit, save.",
      "",
      "**Search**: full-text search across title, steps, writeup, tags, infra. Tag filter: click tags to filter (AND logic).",
      "",
      "**Semantic search**: embeddings stored per solution (embedding column). Used by AI for 'find similar past solves'.",
      "",
      "**Export**: single writeup or bulk → Markdown (writeup export from challenge aside includes notes + flags + timeline too).",
      "",
      "**AI integration**: buildHubContext() pulls last 2 matching solutions into every AI prompt as 'Related writeups'.",
    ],
  },
  {
    id: "loot",
    title: "8. Loot Vault — Credential Store",
    items: [
      "**View**: Loot in top nav. Global credential/secret vault (shared across challenges).",
      "",
      "**Entry fields**: kind (cred, hash, cookie, token, key), label (username/service), value (password/hash/token), source (where found).",
      "",
      "**Auto-populated by**: flag hunter finds hash/cred patterns, manual add, AI agent discoveries.",
      "",
      "**Actions**:",
      "  • Copy value to clipboard (one click).",
      "  • Run in terminal (for hashes: auto-runs hashcat/john with the hash).",
      "  • Delete (soft → trash, restorable).",
      "",
      "**AI integration**: recent 12 loot entries injected into every AI prompt as 'Loot vault (recent)'.",
      "",
      "**Search**: filter by kind, label, value, source.",
    ],
  },
  {
    id: "automations",
    title: "9. Automations — Multi-Step Playbooks",
    items: [
      "**View**: Automations in top nav. Saved command sequences you run repeatedly.",
      "",
      "**Create**: New playbook → name, description, steps (one command per line).",
      "",
      "**Variables** substituted at run time: {{TARGET}} (from input field), {{LHOST}}, {{LPORT}}, {{HASH}}, etc. Unresolved variables → fail-fast 400 before executing.",
      "",
      "**Run**: click ▶ on card → enter target (e.g. 10.10.10.5 or example.com), pick shell (Kali WSL / PowerShell), Start.",
      "",
      "**Live feedback**: per-step status dots (pending → running → done/failed/stopped), duration per step, expandable output per step, run status (running/done/failed/stopped).",
      "",
      "**Stop**: ■ button kills current step's child process (WSL/PowerShell), run marked stopped.",
      "",
      "**Concurrency guard**: one run at a time per playbook. Second start → 409 Conflict.",
      "",
      "**Abort-on-fail**: if step N fails, remaining steps are skipped. Error names the failed step.",
      "",
      "**Side effects per step**: flag hunt on output (vaults any found flags), timeline insert (command logged), WS broadcast (progress to all connected clients).",
      "",
      "**History**: last runs shown per playbook (ID, status, time, error).",
      "",
      "**Seeded playbooks**: Full TCP scan, Web content discovery, Linux privesc enum, Windows privesc enum.",
    ],
  },
  {
    id: "recon",
    title: "10. Recon — Chained Scan Pipelines",
    items: [
      "**View**: inside Challenges aside (tools button) or standalone. Runs recon stages against a target.",
      "",
      "**Stages**: httpx (HTTP probe → live hosts + status codes) → ffuf (directory brute → hidden paths) → nuclei (template vuln scan → CVEs/misconfigs). Chain or run individually.",
      "",
      "**Run**: POST /api/recon/runs with target + stages. Server executes in Kali WSL.",
      "",
      "**Live progress**: WebSocket events (stage start/end, findings) → UI updates in real-time. Status dots per stage.",
      "",
      "**Stop**: kills the active child process, run marked stopped.",
      "",
      "**Results feed**: httpx finds live hosts → ffuf scopes to them → nuclei reports vulns. All results stored in run record + searchable via RAG.",
      "",
      "**Requires**: Kali WSL with httpx, ffuf, nuclei installed (all pre-installed in Kali 2024+).",
    ],
  },
  {
    id: "rag",
    title: "11. RAG Search — Offline Knowledge Base",
    items: [
      "**View**: RAG Search (inside Challenges aside or standalone). Natural language search across ALL your data.",
      "",
      "**Indexed tables** (FTS5 full-text search): challenges, solutions, evidence, snippets, loot, flags, automations, machines, timeline.",
      "",
      "**How it works**: your query is tokenized → matched against all indexed tables → ranked by relevance (term frequency + exact phrase boost + recency) → top results shown with source table badge + snippet.",
      "",
      "**Example queries**: 'sql injection payload I used before', 'how did I escalate sudo', 'nmap command for full scan', 'the flag format for HTB challenge X'.",
      "",
      "**Results show**: source table (challenges/solutions/timeline/flags/etc.), content snippet, rank score. Click to jump to source.",
      "",
      "**Rebuild index**: POST /api/rag/index (all tables) or POST /api/rag/index {table: 'challenges'} (single). Auto-rebuilds on server start.",
      "",
      "**AI integration**: buildHubContext() runs RAG search using challenge title+category+infra → injects top matches as context. So the AI remembers past solutions.",
      "",
      "**Soft-delete aware**: trashed items are excluded from search automatically.",
    ],
  },
  {
    id: "hardctf",
    title: "12. Hard-CTF Toolkit — Flag Patterns, Attempts, Time, Dependencies",
    items: [
      "Built for pro-made, AI-assisted hard CTFs: exotic flag formats, chained challenges, long solves, dead-end traps.",
      "",
      "**Flag pattern (per-challenge regex)** — create form field + editable **Flag pattern** card in the tools aside.",
      "  • The auto-hunter scans terminal output, HTTP responses, proxy traffic, evidence files, automations with YOUR regex FIRST, before built-in patterns.",
      "  • Examples: hkcert24\\{[^}]+\\} · [0-9a-f]{32} (bare hex) · [A-F0-9]{64}\\{.*\\}",
      "  • The AI is told the exact flag format: 'The flag matches this regex: /…/i — search outputs for this pattern'.",
      "  • Validated client-side (invalid regex is rejected before saving).",
      "",
      "**Failed attempt log** — **Failed attempts** card in the tools aside.",
      "  • Wrong flags entered via the flag? verify button are logged automatically (kind = flag).",
      "  • Manual payloads: pick 'payload' or 'wrong flag', type what didn't work, **log** button.",
      "  • Card badge shows total tries (wrong flags + payloads).",
      "  • Injected into EVERY AI prompt as: '## Failed attempts (DEAD ENDS — do NOT repeat these approaches)' with timestamps.",
      "  • Manual entries are deletable (✕ on hover); verify-generated wrong flags stay for the record.",
      "  • First attempt automatically starts the time clock.",
      "",
      "**Stuck status** — status dropdown in the tools aside header: open / in-progress / **stuck** / solved.",
      "  • Stuck badge is violet on the challenge card.",
      "  • When status = stuck, the AI receives a hard-challenge directive: reason step-by-step, show working, consider unconventional multi-stage chains, NEVER repeat dead ends, propose concrete next commands — not vague advice.",
      "  • Reverting to open clears the directive.",
      "",
      "**Time tracker** — **Time & attempts** card in the aside + ⏱ badge on the card.",
      "  • Clock starts on: first flag verify, first logged attempt, or status change to in-progress/stuck.",
      "  • Clock stops on solve (solved_at recorded); reopening a solved challenge clears the stop time.",
      "  • Card shows '⏱ 2h 14m (running)' or '⏱ 45m' when solved; attempts shown as '3 tries'.",
      "  • Timestamps are UTC; card ticks live every 30s while running.",
      "",
      "**Challenge dependencies** — **Requires (solve first)** multi-select in create form + **Dependencies** card in aside.",
      "  • Link challenges into a chain (e.g. Challenge B needs the credential from Challenge A).",
      "  • Card shows '🔒 requires: Parent ✗' (amber) or '⛓ requires: Parent ✓' (green) when all prerequisites are solved.",
      "  • The AI receives: prerequisite titles/status/infra + their **writeups** (usually where the needed credentials/info live) + instruction to suggest solving prerequisites first.",
      "  • Invalid/foreign ids are filtered server-side; empty selection clears the chain.",
      "",
      "**Where the data lives**: flag_pattern, requires, started_at, solved_at on the challenges table; attempts table for manual logs; submissions table for verify results — all merged into the attempt badge and AI context.",
    ],
  },
  {
    id: "shortcuts",
    title: "13. Keyboard Shortcuts & Command Palette",
    items: [
      "**Ctrl+K** — Command Palette (search flags, challenges, memory, playbooks, snippets, notes, loot, clipboard history, encoding tools, actions).",
      "",
      "**Encoding toolbox in palette**: type 'base64 <text>', 'hex <text>', 'rot13 <text>', 'url <text>', 'bin <text>', 'xor <key> <text>' → result shown, Enter to copy.",
      "",
      "**Enter** in AI input — send message. Shift+Enter — newline.",
      "",
      "**Ctrl+S** in Notes — save now (also autosaves 1.5s after last keystroke).",
      "",
      "**Tab** — navigate top nav views.",
      "",
      "**Escape** — close any modal (palette, help, alerts, challenge aside).",
      "",
      "**Drag & drop** — drop text/code files or images into AI chat to attach.",
      "",
      "**Paste image** — Ctrl+V in AI chat pastes clipboard image as attachment.",
    ],
  },
];

export default function HelpPanel({ open, onClose }) {
  if (!open) return null;
  const [expanded, setExpanded] = useState({ quickstart: true });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-4xl max-h-[92vh] overflow-hidden rounded-xl border border-edge bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-edge px-5 py-3">
          <span className="flex items-center gap-2 label text-sm">
            <BookOpen size={16} />
            Bruce Lab — Complete Guide
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                const all = {};
                SECTIONS.forEach((s) => (all[s.id] = true));
                setExpanded(all);
              }}
              className="rounded px-2 py-0.5 text-[10px] text-muted hover:text-accent border border-edge"
            >
              expand all
            </button>
            <button
              onClick={() => setExpanded({})}
              className="rounded px-2 py-0.5 text-[10px] text-muted hover:text-accent border border-edge"
            >
              collapse all
            </button>
            <button onClick={onClose} className="rounded p-1 text-muted hover:text-ink">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="max-h-[75vh] overflow-y-auto px-5 py-4 space-y-2.5">
          {SECTIONS.map((s) => {
            const isOpen = expanded[s.id];
            return (
              <div key={s.id} className="rounded-lg border border-edge bg-base">
                <button
                  onClick={() => setExpanded((e) => ({ ...e, [s.id]: !isOpen }))}
                  className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left hover:bg-raised/50"
                >
                  <span className="font-semibold text-ink text-[13px]">{s.title}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-[10px] text-muted">{s.items.length} items</span>
                    {isOpen ? <ChevronDown size={14} className="text-muted" /> : <ChevronRight size={14} className="text-muted" />}
                  </span>
                </button>
                {isOpen && (
                  <div className="border-t border-edge px-4 py-3 text-[12px] leading-relaxed text-muted space-y-2">
                    {s.items.map((item, i) =>
                      item === "" ? (
                        <div key={i} className="h-1" />
                      ) : (
                        <div key={i} className="whitespace-pre-wrap pl-0">{item}</div>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="border-t border-edge px-5 py-2.5 text-[10px] text-muted text-center flex items-center justify-center gap-4 flex-wrap">
          <span>Click section title to expand/collapse</span>
          <span>·</span>
          <span>Click outside or press Esc to close</span>
          <span>·</span>
          <span>{SECTIONS.length} sections</span>
          <span>·</span>
          <span className="text-accent">🔐 crafted by rohith — Bruce Lab</span>
        </div>
      </div>
    </div>
  );
}

