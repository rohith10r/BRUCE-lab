# Contributing to Bruce Lab

Thanks for wanting to contribute! This project welcomes PRs for bug fixes, new features, documentation, and tool integrations.

## Quick Start for Contributors

```bash
# Fork & clone
git clone https://github.com/yourname/bruce-lab.git
cd bruce-lab

# Install deps
cd apps/server && npm install
cd ../web && npm install

# Build & test locally
cd ../web && npm run build
cd ../../
node test-trash.mjs
# ... run other test suites
```

## Development Workflow

1. **Create a branch**: `git checkout -b feat/your-feature-name`
2. **Make changes** with tests
3. **Run full test suite** (all 318 tests must pass):
   ```bash
   node test-trash.mjs && node test-automations.mjs && node test-e2e.mjs \
   && node test-new-features.mjs && node test-forensics.mjs \
   && node test-flaghunter.mjs && node test-pwn.mjs \
   && node test-recon.mjs && node test-agent-runs.mjs \
   && node test-backup.mjs && node test-hardfeatures.mjs
   npx playwright test tests/rag-search.spec.js
   ```
4. **Commit** with conventional commit messages:
   ```
   feat: add new forensics tab for memory analysis
   fix: resolve backup prune race condition
   docs: update WSL Kali setup guide
   ```
5. **Push & open PR** against `main`

## Code Standards

- **ESM only** — `import`/`export`, no `require`
- **Node 22+** — modern syntax OK (top-level await, etc.)
- **No external deps without review** — keep bundle small
- **SQLite first** — prefer SQL over in-memory state
- **WS events for real-time** — `window.dispatchEvent(new CustomEvent('ctf:...'))`
- **Soft delete** — new tables: add `deleted_at`, filter in queries
- **Tests required** — new features need test coverage

## Project Structure Guide

| Area | File | Purpose |
|------|------|---------|
| Server entry | `apps/server/src/index.js` | Fastify, WS, static files |
| Database | `apps/server/src/db.js` | SQLite + migrations + FTS5 |
| AI Context | `apps/server/src/context.js` | `buildHubContext()` — injected into every AI prompt |
| Flags | `apps/server/src/flags.js` | Auto-hunter + custom patterns |
| Automations | `apps/server/src/automations.js` | Playbook executor |
| Routes | `apps/server/src/routes/` | REST API endpoints |
| Web components | `apps/web/src/components/` | React components |
| Web API | `apps/web/src/api.js` | fetch wrapper |

## Adding New Features

### New REST Endpoint
1. Add route in `apps/server/src/routes/api.js` (or new file in `routes/`)
2. Use `parseRow` for consistent JSON output
3. Add `deleted_at IS NULL` filter for soft-deleted tables
4. Write test in new `test-*.mjs` or existing suite

### New Forensics Tool
1. Add analysis function in `apps/server/src/routes/forensics.js`
2. Register tool in tab UI (`apps/web/src/components/Forensics.jsx`)
3. Ensure it works in Docker (Alpine packages)

### New AI Tool (MCP)
1. Add tool definition in `apps/server/mcp.js`
2. Register with `registerTool()`
3. Tool appears in Agent mode automatically

### New Challenge Type for Memory/RAG
Add to `seed-challenge-types.mjs` archetypes array → run `node seed-challenge-types.mjs`

## Testing Guidelines

- **Unit tests**: Pure functions (parsers, validators) — no DB
- **Integration tests**: API endpoints with real SQLite — use `test-*.mjs` pattern
- **E2E tests**: Playwright (`tests/*.spec.js`) — full UI flows
- **Test DB**: Each test file creates/cleans its own data — no shared state

## Commit Message Format

```
<type>(<scope>): <description>

[optional body]

[optional footer]
```

Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`

Example:
```
feat(forensics): add YARA rule editor tab

- New tab in Forensics for custom YARA rules
- Rules stored in DB, scanned against evidence files
- Includes built-in ransomware rule set

Closes #42
```

## PR Checklist

- [ ] All 318 tests pass locally
- [ ] New code has test coverage
- [ ] No console.log / debugger left in code
- [ ] No hardcoded ports / paths (use env vars)
- [ ] Docker build succeeds (`docker compose build`)
- [ ] README updated if user-facing change
- [ ] CHANGELOG.md entry added (for releases)

## Reporting Issues

- **Bug**: Include steps to reproduce, expected vs actual, logs
- **Feature**: Describe use case, why it belongs in core vs plugin
- **Security**: Email directly (see SECURITY.md) — don't open public issue

## Code of Conduct

Be respectful. No harassment, discrimination, or toxic behavior. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) (create if needed).

---

**First-time contributors welcome!** Tag your PR with `good first issue` if you want help finding an entry point.
