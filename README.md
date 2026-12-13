# Bruce Lab

![Bruce Lab Banner](docs/banner.png)

*A unified CTF workspace where terminals, tools, AI, and notes are connected in one place.*

---

## Why I Built It

Existing CTF workflows are fragmented: terminals in one window, browser in another, Burp in a third, notes in Notepad, flags in a text file. Switching contexts loses state, breaks flow, and makes it hard to revisit past solves.

Bruce Lab unifies everything — terminals, tools, AI, notes, flags, writeups — in one local-first workspace. No cloud, no accounts, no data leaving your machine. Built for solo players and small teams who want a persistent, searchable, AI-assisted CTF environment that respects operational security.

---

## Why Bruce Lab?

Most CTF players juggle: terminal tabs, browser, Burp, notes, scripts, flag trackers, and AI chat — all disconnected. Bruce Lab unifies them in one offline-first workspace:

- **Terminals** (WSL Kali / PowerShell) with persistent PTY sessions
- **AI Assistant** (opencode, Claude, OpenAI, DeepSeek) with full challenge context injection
- **Forensics Lab** — stego, extract, PCAP, crypto, memory, disk analysis
- **Automation Engine** — multi-step playbooks with live status, flag hunting, timeline
- **Recon Pipeline** — httpx → ffuf → nuclei chained with live WS updates
- **RAG Search** — natural language across all your data (FTS5 + embeddings)
- **Persistent Memory** — writeups, flags, loot, snippets, attempts, time tracking
- **Backup/Restore** — one-click SQLite snapshots, auto-backup before destructive ops

All local. No cloud. Your data never leaves your machine.

---

## Demo

| Terminal | Forensics | Challenges |
|----------|------------|-----------|
| ![Terminal](docs/01-dashboard.png) | ![Challenges](docs/02-challenges.png) | ![Forensics](docs/03-forensic.png) |

| Flag Capture | Flag Vault | Loot |
|--------------|------------|------|
| ![Flag Capture](docs/04-flag-capture.png) | ![Flag Vault](docs/05-flag-vault.png) | ![Loot](docs/06-loot.png) |

| Memory | Automations | Snippets |
|--------|-------------|----------|
| ![Memory](docs/07-memory.png) | ![Automations](docs/08-automations.png) | ![Snippets](docs/09-snippets.png) |

---

## Architecture

```mermaid
flowchart TB
    subgraph Client["🌐 React + Vite (Port 5173)"]
        UI[UI Components]
        WS[WebSocket Client]
        AI[AI Chat Panel]
        RAG[RAG Search]
    end

    subgraph Server["⚙️ Fastify + SQLite (Port 4781)"]
        API[REST API]
        WS_SRV[WebSocket Server]
        AUT[Automation Engine]
        FLAG[Flag Hunter]
        RAG_SRV[RAG / FTS5]
        PROXY[HTTP Proxy / Repeater]
        FS[Forensics Tools]
    end

    subgraph Data["💾 Persistence"]
        DB[(SQLite WAL)]
        BKP[data/backups/]
        EVD[data/evidence/]
    end

    Client -->|WS /events| WS_SRV
    Client -->|REST| API
    Client -->|WS /ws/terminal| Server
    AI -->|context| RAG_SRV
    RAG -->|query| RAG_SRV
    AUT -->|spawn| Server
    FLAG -->|scan| DB
    PROXY -->|traffic| FLAG
    FS -->|tools| Server
    API --> DB
    AUT --> DB
    FLAG --> DB
    RAG_SRV --> DB
    DB -.->|VACUUM INTO| BKP
    FS -.->|files| EVD
```

---

## Connecting WSL Kali & AI Agents

### WSL Kali (for Terminal, Forensics, Automation, Recon)

Bruce Lab's terminal, forensics tools, automation engine, and recon pipelines run commands in **WSL Kali** by default. You need a working Kali WSL instance with the toolset installed.

#### 1. Install Kali WSL
```powershell
# In PowerShell (Admin)
wsl --install -d kali-linux
# Or from Microsoft Store: "Kali Linux"
```

#### 2. Install Toolset (inside Kali)

**Option A — no sudo (recommended):** extract missing tools into `~/.local/opt/kali-tools` without a password:
```bash
# Run inside Kali WSL
bash scripts/kali-restore-tools.sh
```
The script only **adds** packages (binwalk, foremost, scalpel, steghide, zsteg, pwntools, ropper, …) — it never removes or overwrites your existing tools.

**Option B — apt (needs sudo password):**
```bash
# Run inside Kali WSL
sudo apt update && sudo apt install -y \
  nmap gobuster ffuf nuclei httpx \
  zsteg steghide binwalk foremost scalpel \
  tshark exiftool imagemagick stegdetect \
  python3 python3-pip golang-go \
  ruby ruby-dev libsqlite3-dev \
  build-essential curl wget unzip

# Go tools (nuclei, httpx, ffuf, gobuster)
go install -v github.com/projectdiscovery/nuclei/v3/cmd/nuclei@latest
go install -v github.com/projectdiscovery/httpx/cmd/httpx@latest
go install -v github.com/ffuf/ffuf/v2@latest
go install -v github.com/OJ/gobuster/v3@latest

# Python tools
pip3 install --break-system-packages \
  requests urllib3 colorama

# Verify
nmap --version && nuclei -version && ffuf -V && gobuster version
```

> **Note:** `gdb` and `radare2` may not install without sudo. The PWN panel's **checksec** works either way (pure-Node fallback).

#### 3. Verify Bruce Lab Detects It
- Open Bruce Lab → **Workbench** → New Terminal tab
- Select **"Kali WSL"** from shell dropdown
- Run `whoami` → should show your Kali user

> **Tip**: If Kali isn't detected, ensure `wsl.exe` is in your Windows PATH and Kali is the default distro (`wsl --set-default kali-linux`).

> **Native vs Docker terminal:** in **native mode** (`start-bruce-lab.ps1`), the Workbench terminal runs `wsl.exe -d kali-linux -- bash -li` — your real Kali user, home files, and PATH. In **Docker mode**, the terminal runs inside the container's minimal shell.

---

### AI Agents (Multi-Model Support)

Bruce Lab supports four AI providers. Each maintains its own thread, session, and context.

| Provider | Setup | Cost | Best For |
|----------|-------|------|----------|
| **opencode** | Built-in (local) | Free | General CTF, code, no API key needed |
| **Claude Code** | `claude-code` CLI | Free tier | Reasoning, multi-step, large context |
| **OpenAI** | API key in env | Pay-per-token | GPT-4o, fast, reliable |
| **DeepSeek** | API key in env | Pay-per-token | Coding, math, cheap |

#### 1. opencode (Default — Works Out of the Box)
No setup required. Select "opencode" in the AI panel → starts local server automatically.

#### 2. Claude Code
```bash
# Install
npm install -g @anthropic-ai/claude-code

# Authenticate (opens browser)
claude-code auth login

# Verify
claude-code --version
```
In Bruce Lab: Select "Claude" in AI panel → auto-detects `claude-code` in PATH.

#### 3. OpenAI / DeepSeek (API Keys)
```bash
# Windows (PowerShell)
$env:OPENAI_API_KEY = "sk-..."
$env:DEEPSEEK_API_KEY = "sk-..."

# Or add to shell profile (~/.bashrc, ~/.zshrc, or Windows Environment Variables)
export OPENAI_API_KEY="sk-..."
export DEEPSEEK_API_KEY="sk-..."
```
Restart Bruce Lab server after setting keys. Select provider in AI panel → streams from API.

#### 4. Agent Mode (Autonomous Tool Use)
- Toggle **"Agent"** in AI input area
- Model gets: HTTP client, fuzzer, all MCP tools (nmap, nuclei, ffuf, etc.)
- Up to 6 rounds, checkpointed per round, resumable after crash
- Progress visible in **Automations** → Agent Runs

> **Tip**: For hard challenges, enable Agent + set challenge status to **"Stuck"** → AI receives hard-challenge directive (step-by-step, avoid dead ends, solve prereqs first).

---

### MCP Servers (Extended Tool Access)
Bruce Lab can talk to MCP servers for additional tools:

```bash
# Example: Playwright MCP (browser automation)
npx @playwright/mcp@latest

# Example: Custom pentest MCP
# See apps/server/mcp.js for registration
```

Register in `apps/server/mcp.js` → tools appear in Agent mode automatically.

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| "Kali not found" | `wsl --set-default kali-linux`; restart Bruce Lab |
| "Command not found: nuclei" | Install Go tools inside Kali (see WSL setup) |
| "AI agent not found" | Ensure binary is in PATH or API key is set; restart server |
| "WebSocket connection failed" | Server not running (`node src/index.js` on 4781) |
| "Port 5173 in use" | `npx kill-port 5173` or change vite port |
| "Shortcut does nothing" | Re-run `powershell -ExecutionPolicy Bypass -File create-shortcut.ps1` |
| "Both ports busy" | Close old console windows, or re-run `start-bruce-lab.ps1` (kills stale listeners first) |

---

## Quick Start

### Desktop Shortcut (Windows) — recommended

```powershell
# One-time: creates "Bruce Lab" on Desktop + Start Menu
powershell -ExecutionPolicy Bypass -File create-shortcut.ps1
```

Then **double-click the "Bruce Lab" shortcut**. It will:
1. Free ports **4781** (API) and **5173** (web) if already in use
2. Start the API server (`apps/server`, `node src/index.js`) in its own console window
3. Start the web UI (`apps/web`, `npx vite --port 5173 --host 127.0.0.1`) in its own console window
4. Wait until `GET /api/health` returns 200 (≤ ~20s)
5. Open **http://localhost:5173** in your default browser

**Stop:** close the two console windows the launcher opened (API + web).

**Manual launch (no shortcut):**
```powershell
powershell -ExecutionPolicy Bypass -File start-bruce-lab.ps1          # also opens browser
powershell -ExecutionPolicy Bypass -File start-bruce-lab.ps1 -NoBrowser
```

> These scripts live at the repo root. If you move the repo, re-run `create-shortcut.ps1` so the shortcut picks up the new path.

### Docker (dev environment)

```bash
docker compose -f docker-compose.dev.yml up   # API 4781 + web 5173 on 127.0.0.1
docker compose -f docker-compose.dev.yml down
```
In Docker mode the terminal is the container shell (`bruce@kali`), not your WSL instance.

---

## Project Structure

```
bruce-lab/
├── apps/
│   ├── server/          # Fastify + SQLite (ESM)
│   │   ├── src/
│   │   │   ├── index.js           # Entry, WS, static
│   │   │   ├── db.js              # SQLite + migrations + FTS5
│   │   │   ├── flags.js           # Flag hunter + custom patterns
│   │   │   ├── context.js         # AI context builder
│   │   │   ├── automations.js     # Playbook executor
│   │   │   ├── routes/
│   │   │   │   ├── api.js         # Challenges, flags, notes, etc.
│   │   │   │   ├── proxy.js       # HTTP proxy + repeater
│   │   │   │   ├── forensics.js   # File upload + analysis
│   │   │   │   └── scans.js       # Recon pipelines
│   │   │   └── trash.js / backup.js
│   │   └── package.json
│   │
│   └── web/             # React 18 + Vite + Tailwind
│       ├── src/
│       │   ├── components/
│       │   │   ├── Challenges.jsx     # CRUD + tools sidebar
│       │   │   ├── Workbench.jsx      # PTY terminals + AI chat
│       │   │   ├── Forensics.jsx      # 9 analysis tabs
│       │   │   ├── Automations.jsx    # Playbook runner
│       │   │   ├── Recon.jsx          # Chained scans
│       │       │   ├── AIChat.jsx     # Multi-model + context
│       │       │   ├── Memory.jsx     # Writeup library
│       │       │   ├── FlagsVault.jsx # Auto-hunted flags
│       │       │   ├── LootVault.jsx  # Credential store
│       │       │   ├── Snippets.jsx   # Command templates
│       │       │   ├── Alerts.jsx     # Notification center
│       │       │   └── HelpPanel.jsx  # 13-section guide
│       │   ├── api.js         # fetch wrapper
│       │   ├── bat.js         # Logo SVG
│       │   └── index.css      # Theme + components
│       └── package.json
│
├── data/                  # SQLite + backups + evidence (gitignored)
├── tests/                 # Playwright E2E
├── docker-compose.yml
├── Dockerfile
├── .github/workflows/ci.yml
└── README.md
```

---

## Features in Depth

### 🤖 AI Assistant (Your Choice)

Bruce Lab works with any AI agent — local CLI (opencode, Claude Code) or API-based (OpenAI, DeepSeek, custom). The UI provides a model selector; configure your preferred agent once.

**Agent Mode** (autonomous tool use):
- Toggle **"Agent"** in AI input area
- Model gets: HTTP client, fuzzer, all MCP tools (nmap, nuclei, ffuf, etc.)
- Up to 6 rounds, checkpointed per round, resumable after crash
- Progress visible in **Automations** → Agent Runs

> **Tip**: For hard challenges, enable Agent + set challenge status to **"Stuck"** → AI receives hard-challenge directive (step-by-step, avoid dead ends, solve prereqs first).

### 🔬 Forensics Lab (9 Tabs)
| Tab | Tools | Output |
|-----|-------|--------|
| Files | `file`, `strings`, `hexdump`, entropy | Triage verdict + hashes |
| Stego | `zsteg`, `steghide`, `exiftool` | Hidden data, metadata |
| Extract | `binwalk`, `foremost`, `scalpel` | Carved files + auto flag hunt |
| PCAP | `tshark` | DNS, HTTP, TLS, creds, files |
| Crypto | `openssl`, custom | RSA, JWT, hashes, base64/hex blobs |
| Image | `exiftool`, `identify`, `stegdetect` | EXIF, dimensions, stego detect |
| Decrypt | XOR, RC4, AES-ECB/CBC/CTR | Key sweep + auto analyze |
| YARA | Built-in + custom rules | Malware classification |
| Machines | Virtual targets | Bind → injects into AI context |

### ⚡ Automation Engine
- **Playbooks**: Multi-step, `{{TARGET}}` variable substitution, fail-fast on unresolved vars
- **Shells**: Kali WSL or PowerShell per playbook
- **Live UI**: Per-step status dots, expandable output, duration, history
- **Safety**: 120s timeout, 256KB output cap, abort-on-fail, 409 on concurrent runs
- **Side Effects**: Flag hunt per step + timeline + WS broadcast

### 🔍 RAG Search (FTS5)
- **Indexed**: challenges, solutions, evidence, snippets, loot, flags, automations, machines, timeline
- **Query**: Natural language → ranked by TF/IDF + recency + exact phrase boost
- **AI Integration**: `buildHubContext()` runs RAG on challenge title+category+infra → injects top matches

### 🧠 Memory / Persistence
| Store | What | Retention |
|-------|------|-----------|
| `ai_messages` | All chat history (per provider) | 5000 msgs/provider |
| `ai_usage` | Token counts | 5000 entries |
| `solutions` | Writeups (Markdown + embeddings) | Forever |
| `flags` | Vaulted + verified | Forever |
| `loot` | Creds/hashes/tokens | Forever |
| `attempts` | Wrong flags + failed payloads | Forever |
| `timeline` | Terminal commands per session | Forever |
| `submissions` | Flag verify attempts | Forever |

**Soft Delete**: 7 tables (`challenges`, `evidence`, `flags`, `loot`, `notes`, `solutions`, `snippets`) → `deleted_at` timestamp, recoverable via Trash API, excluded from search automatically.

### 💾 Backup & Restore
- **Manual**: TopBar → Backup → downloads `bruce-lab-backup-<ts>.db`
- **Auto**: Before every trash purge (aborts purge if backup fails)
- **Prune**: Keeps newest 10 in `data/backups/`
- **Restore**: `cp backup.db data/bruce-lab.db && node src/index.js`

---

## Testing

```bash
# Unit / integration (6 security tests)
npm test

# E2E (Playwright)
npx playwright test tests/rag-search.spec.js
```

6 unit tests + 2 E2E tests pass in CI.

---

## Development

```bash
# Lint + typecheck (add to package.json)
npm run lint
npm run typecheck

# Watch mode
cd apps/web && npx vite
cd apps/server && node --watch src/index.js
```

---

## Roadmap

- [ ] Team workspace (shared DB + real-time cursors)
- [ ] n8n integration for visual playbook builder
- [ ] CTF platform sync (HTB/THM API)
- [ ] Plugin system for custom forensics tools
- [ ] Mobile-responsive web UI

---

## Security & Ethical Use

> **⚠️ Important: This tool provides a web terminal and runs system commands. Treat it as remote code execution by design.**

### Run locally only
- **Never expose to the public internet.** Run on `localhost`, a lab network, or behind a VPN.
- Default ports: `4781` (API/WS), `5173` (web). Do not open these on public interfaces.

### Authentication & Secrets
- No authentication (single-user local tool). All credentials read from environment variables.
- Copy `.env.example` → `.env` and set your AI API keys:
  ```bash
  cp .env.example .env
  # Edit .env with your API keys
  ```
- Never commit `.env`. It's in `.gitignore`.

### Isolation
- Commands run in the server process user context (not root in Docker).
- For stronger isolation, run the Docker container with `--user` and `--cap-drop=ALL`.
- The terminal PTY runs your shell (Kali WSL / PowerShell) — it inherits your user permissions.

### No Real Targets
- Example configs, screenshots, and challenge data use placeholder IPs (`10.10.10.x`) and dummy flags (`flag{test}`).
- Never put real target IPs, credentials, or live CTF flags in configs or screenshots.

### Legal
- Only use against systems you own or have explicit written permission to test.
- Unauthorized access is illegal. This tool is for education, CTF practice, and authorized security research.

---

## License

MIT — see [LICENSE](LICENSE).

---

## Acknowledgments

- Built with ❤️ for the CTF community
- Icons: [Lucide](https://lucide.dev/)
- Terminal: [xterm.js](https://xtermjs.org/)
- AI: Works with your agent of choice (local CLI or API-based)
