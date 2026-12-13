import { spawn } from "child_process";
import crypto from "crypto";
import os from "os";
import { existsSync } from "fs";
import { join } from "path";
import db from "./db.js";
import { buildHubContext, withHubContext } from "./context.js";
import { listAllTools, callTool } from "./mcp.js";
import { hunt, broadcastEvent } from "./flags.js";

const isWin = process.platform === "win32";

// ---- Tier 2: tool-call protocol (works with every provider) ----
// Models emit:  <<TOOL>>{"server":"builtin","name":"http_request","args":{…}}<<END>>
// We execute, append results, and re-prompt (max TOOL_ROUNDS).

const TOOL_ROUNDS = 6;
const TOOL_RE = /<<TOOL>>\s*(\{[\s\S]*?\})\s*<<END>>/g;

function extractToolCalls(text) {
  const calls = [];
  let m;
  const re = new RegExp(TOOL_RE.source, "g");
  while ((m = re.exec(text)) !== null) {
    try {
      const spec = JSON.parse(m[1]);
      if (!spec) continue;
      // tolerate missing name/server — infer common shapes
      if (!spec.name) {
        if (spec.url || spec.payloads) {
          spec.server = spec.server || "builtin";
          spec.name = spec.payloads ? "http_fuzz" : "http_request";
          if (!spec.arguments && !spec.args) {
            const { server, name, ...rest } = spec;
            spec.arguments = rest;
          }
        } else {
          continue;
        }
      }
      if (!spec.server) spec.server = "builtin";
      if (!spec.arguments && spec.args) spec.arguments = spec.args;
      if (!spec.arguments) {
        const { server, name, ...rest } = spec;
        spec.arguments = rest;
      }
      calls.push(spec);
    } catch {}
  }
  return calls;
}

function stripToolCalls(text) {
  return text.replace(new RegExp(TOOL_RE.source, "g"), "").trim();
}

async function renderToolCatalog({ webOnly = false } = {}) {
  try {
    const tools = await listAllTools({ webOnly });
    const lines = tools
      .filter((t) => !t.error)
      .map((t) => {
        const props = Object.keys(t.inputSchema?.properties || {}).join(", ");
        return `- ${t.server}/${t.name}: ${t.description.split("\n")[0]}${props ? ` (args: ${props})` : ""}`;
      });
    return lines.join("\n");
  } catch {
    return "";
  }
}

const TOOL_INSTRUCTIONS = (catalog) => `
## Tools available
When you need live data (HTTP responses, fuzzing, scans, browser), emit a tool call EXACTLY in this format — server and name are REQUIRED:

<<TOOL>>{"server":"builtin","name":"http_request","arguments":{"url":"http://target/","method":"GET"}}<<END>>

Examples:
<<TOOL>>{"server":"builtin","name":"http_request","arguments":{"url":"http://10.10.10.1/login","method":"POST","headers":{"Content-Type":"application/x-www-form-urlencoded"},"body":"user=admin&pass=x"}}<<END>>
<<TOOL>>{"server":"builtin","name":"http_fuzz","arguments":{"url":"http://10.10.10.1/FUZZ","payloads":["admin","backup",".env"]}}<<END>>
<<TOOL>>{"server":"pentest","name":"ffufScan","arguments":{"targetUrl":"http://10.10.10.1/","wordlist":"common"}}<<END>>

Rules:
- One or more <<TOOL>>…<<END>> markers in your reply; the system executes them and returns TOOL_RESULT blocks.
- Never invent tool output — wait for TOOL_RESULT.
- After results arrive, give the final answer (no markers unless another round is needed).
- Prefer tools over guessing when you need anything live.

Tool catalog:
${catalog || "(none — answer from context only)"}
`;

async function runWithTools(runner, basePrompt, sessionId, opts) {
  const { onEvent, maxRounds = TOOL_ROUNDS, useTools = true } = opts;
  let prompt = basePrompt;
  let sid = sessionId;
  let round = 0;
  let lastText = "";
  let usedTool = false;

  while (round < maxRounds) {
    round++;
    let acc = "";
    let cleanEmitted = ""; // what we've already sent to client (marker-free)

    const forward = (ev) => {
      if (ev.type !== "text") {
        onEvent(ev);
        return;
      }
      acc += ev.text;
      // strip complete markers AND any partial trailing opener from the client stream
      let clean = acc
        .replace(/<<TOOL>>[\s\S]*?<<END>>/g, "")
        .replace(/<<TOOL>>[\s\S]*$/g, "")
        .replace(/<<TO(?!OL>>)[\s\S]*$/g, ""); // hold back "<<" / "<<TOOL" fragments
      // also hold a bare trailing "<<" that might grow into a marker
      const lastLt = clean.lastIndexOf("<<");
      if (lastLt >= 0 && !clean.slice(lastLt).includes(">>")) {
        // incomplete << at end — hold it
        const held = clean.slice(lastLt);
        if (held.startsWith("<<") && !held.includes("<<TOOL>>")) {
          clean = clean.slice(0, lastLt);
        }
      }
      if (clean.length > cleanEmitted.length) {
        onEvent({ type: "text", text: clean.slice(cleanEmitted.length) });
        cleanEmitted = clean;
      } else if (clean.length < cleanEmitted.length) {
        // shouldn't happen; reset to avoid stuck state
        cleanEmitted = clean;
      }
    };

    const { sessionId: newSid } = await runner(prompt, sid, {
      ...opts,
      onEvent: forward,
    });
    if (newSid) sid = newSid;
    lastText = stripToolCalls(acc) || acc;

    if (!useTools) break;
    const calls = extractToolCalls(acc);
    if (!calls.length) break;

    usedTool = true;
    // announce tool activity to the client
    onEvent({ type: "tool_start", count: calls.length });

    const results = [];
    for (const c of calls) {
      onEvent({ type: "tool_call", server: c.server || "builtin", name: c.name });
      try {
        const r = await callTool(c.server || "builtin", c.name, c.arguments || c.args || {});
        const out = typeof r === "string" ? r : r.text || JSON.stringify(r);
        // flag auto-hunter: agent tool output (http responses, scan results…)
        try {
          hunt(`ai ${c.name}`, out.slice(0, 400_000), {});
        } catch {}
        results.push({ ...c, ok: !r.isError, result: out.slice(0, 20000) });
        onEvent({
          type: "tool_result",
          server: c.server || "builtin",
          name: c.name,
          ok: !r.isError,
          preview: out.slice(0, 400),
        });
      } catch (err) {
        results.push({ ...c, ok: false, result: String(err.message || err) });
        onEvent({
          type: "tool_result",
          server: c.server || "builtin",
          name: c.name,
          ok: false,
          preview: String(err.message || err),
        });
      }
    }

    // continue conversation with tool results injected
    const clean = stripToolCalls(acc) || "(tool calls executed)";
    prompt = [
      basePrompt,
      `\n\nYour previous reply:\n${clean.slice(0, 4000)}`,
      `\n\nTOOL_RESULT blocks:\n` +
        results
          .map(
            (r, i) =>
              `[${i + 1}] ${r.server}/${r.name} → ${r.ok ? "OK" : "ERROR"}\n${r.result}`
          )
          .join("\n\n"),
      `\n\nNow give the final answer to the user. Do not re-emit <<TOOL>> markers unless you need another tool round.`,
    ].join("\n");
    // images only on first round
    opts = { ...opts, images: [] };
  }

  return { sessionId: sid, text: lastText, usedTool };
}

// In-memory chat history for OpenAI-compatible providers (keyed by session id),
// backed by SQLite so it survives server restarts.
const apiHistories = new Map();

function loadHistory(sid, provider) {
  if (apiHistories.has(sid)) return apiHistories.get(sid);
  const rows = db
    .prepare(
      "SELECT role, content FROM ai_messages WHERE session_id = ? AND provider = ? ORDER BY id ASC"
    )
    .all(sid, provider);
  const history = rows.map((r) => ({ role: r.role, content: r.content }));
  apiHistories.set(sid, history);
  return history;
}

function persistMessage(sid, provider, role, content) {
  const info = db
    .prepare(
      "INSERT INTO ai_messages (session_id, provider, role, content) VALUES (?, ?, ?, ?)"
    )
    .run(sid, provider, role, content);
  // keep chat history bounded — prune every 25th insert
  if (info.lastInsertRowid % 25 === 0) {
    db.prepare(
      "DELETE FROM ai_messages WHERE id NOT IN (SELECT id FROM ai_messages ORDER BY id DESC LIMIT 5000)"
    ).run();
  }
}

function recordUsage(provider, sessionId, usage) {
  if (!usage) return;
  const pt = usage.prompt_tokens ?? 0;
  const ct = usage.completion_tokens ?? 0;
  const tt = usage.total_tokens ?? pt + ct;
  const info = db
    .prepare(
      "INSERT INTO ai_usage (provider, session_id, prompt_tokens, completion_tokens, total_tokens) VALUES (?, ?, ?, ?, ?)"
    )
    .run(provider, sessionId || "", pt, ct, tt);
  if (info.lastInsertRowid % 25 === 0) {
    db.prepare(
      "DELETE FROM ai_usage WHERE id NOT IN (SELECT id FROM ai_usage ORDER BY id DESC LIMIT 5000)"
    ).run();
  }
}

function runOpencodeStream(prompt, sessionId, { onEvent, timeout = 180000 }) {
  return new Promise((resolve, reject) => {
    const args = ["run", "--format", "json"];
    if (sessionId) args.push("--session", sessionId);
    // Prompt travels over stdin — argv is capped on Windows (32K CreateProcess /
    // 8K via cmd shell) and the hub context block easily exceeds it.

    const child = spawn("opencode", args, {
      shell: isWin,
      windowsHide: true,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.on("error", () => {}); // EPIPE if opencode exits before reading
    try {
      child.stdin.end(prompt);
    } catch {}

    let buf = "";
    let stderr = "";
    let resolved = false;
    let sid = sessionId || null;

    const timer = setTimeout(() => {
      if (!resolved) {
        child.kill();
        reject(new Error("AI request timed out"));
      }
    }, timeout);

    const finish = (err) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      err ? reject(err) : resolve({ sessionId: sid });
    };

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.sessionID && !sid) {
          sid = ev.sessionID;
          onEvent({ type: "session", sessionId: sid });
        }
        if (ev.type === "text" && ev.part?.text) {
          onEvent({ type: "text", text: ev.part.text });
        }
      }
    });

    child.stderr.on("data", (d) => (stderr += d.toString()));

    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      if (resolved) return;
      if (code === 0) {
        finish(null);
      } else {
        let msg = stderr.trim() || `opencode exited with code ${code}`;
        if (/session not found/i.test(msg)) {
          onEvent({ type: "reset" });
          finish(new Error("SESSION_RESET"));
          return;
        }
        finish(new Error(msg.slice(0, 500)));
      }
    });
  });
}

function runClaudeStream(prompt, sessionId, { onEvent, timeout = 180000 }) {
  return new Promise((resolve, reject) => {
    // Plain Q&A only — deny tools so Claude doesn't tour the project directory.
    // Prompt travels over stdin — Windows caps command lines at ~32K chars and
    // the hub context block (timeline + proxy log + http history) blows past it.
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--disallowedTools",
      "Bash PowerShell Cmd Read Write Edit MultiEdit Grep Glob WebFetch WebSearch NotebookEdit Task",
    ];
    if (sessionId) args.push("--resume", sessionId);

    // Mirror the env VS Code's Claude Code uses (local OmniRoute gateway).
    // User-level vars may not be present in this server process.
    const env = { ...process.env };
    if (!env.ANTHROPIC_BASE_URL) env.ANTHROPIC_BASE_URL = "http://localhost:20128";
    if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) {
      env.ANTHROPIC_API_KEY = "omniroute";
    }
    if (!env.ANTHROPIC_MODEL) env.ANTHROPIC_MODEL = "auto/best-coding";
    // gateway model IDs aren't in Claude Code's built-in table — skip window policing
    if (!env.CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT) {
      env.CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT = "1";
    }

    // Resolve the real CLI path — shell:true would mangle '?' and spaces in prompts
    const localBin = join(process.env.USERPROFILE || "", ".local", "bin", "claude.exe");
    const claudeBin =
      process.env.CLAUDE_BIN ||
      (existsSync(localBin) ? localBin : "claude");

    const child = spawn(claudeBin, args, {
      shell: false,
      windowsHide: true,
      env,
      cwd: os.homedir(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.on("error", () => {}); // EPIPE if claude exits before reading
    try {
      child.stdin.end(prompt);
    } catch {}

    let buf = "";
    let stderr = "";
    let resolved = false;
    let sid = sessionId || null;
    let sawText = false;

    const timer = setTimeout(() => {
      if (!resolved) {
        child.kill();
        reject(new Error("AI request timed out"));
      }
    }, timeout);

    const finish = (err) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      err ? reject(err) : resolve({ sessionId: sid });
    };

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.session_id && !sid) {
          sid = ev.session_id;
          onEvent({ type: "session", sessionId: sid });
        }
        if (ev.type === "assistant" && Array.isArray(ev.message?.content)) {
          for (const block of ev.message.content) {
            if (block.type === "text" && block.text) {
              sawText = true;
              onEvent({ type: "text", text: block.text });
            }
          }
        }
        if (ev.type === "result") {
          if (ev.session_id) {
            sid = ev.session_id;
            onEvent({ type: "session", sessionId: sid });
          }
          if (ev.is_error || ev.subtype === "error_during_execution") {
            finish(new Error(String(ev.result || ev.subtype || "claude execution error")));
            return;
          }
          // final answer if no assistant text blocks were streamed
          if (typeof ev.result === "string" && ev.result && !sawText) {
            onEvent({ type: "text", text: ev.result });
          }
        }
      }
    });

    child.stderr.on("data", (d) => (stderr += d.toString()));

    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      if (resolved) return;
      if (code === 0) {
        finish(null);
      } else {
        const msg = stderr.trim() || `claude exited with code ${code}`;
        if (/not logged in/i.test(msg)) {
          finish(
            new Error(
              "claude: not logged in — run `claude` and /login once, then retry"
            )
          );
          return;
        }
        finish(new Error(msg.slice(0, 500)));
      }
    });
  });
}

// --- OpenAI-compatible SSE (OpenAI / DeepSeek) ---

const PROVIDERS = {
  openai: {
    label: "ChatGPT",
    envKey: "OPENAI_API_KEY",
    baseUrl: "https://api.openai.com/v1",
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    // sk-or-* keys are OpenRouter, not api.openai.com
    resolve(key) {
      if (key && key.startsWith("sk-or-")) {
        return {
          baseUrl: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
          model: process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini",
        };
      }
      return { baseUrl: this.baseUrl, model: this.model };
    },
  },
  deepseek: {
    label: "DeepSeek",
    envKey: "DEEPSEEK_API_KEY",
    baseUrl: "https://api.deepseek.com/v1",
    model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
  },
};

function providerAvailable(id) {
  const p = PROVIDERS[id];
  return !!(p && process.env[p.envKey]);
}

async function runOpenAICompatibleStream(providerId, prompt, sessionId, { onEvent, timeout = 180000, images = [] }) {
  const p = PROVIDERS[providerId];
  if (!p) throw new Error(`unknown provider: ${providerId}`);
  const key = process.env[p.envKey];
  if (!key) {
    throw new Error(`${p.label}: set ${p.envKey} in the server environment`);
  }

  const sid = sessionId || `api_${providerId}_${crypto.randomUUID()}`;
  const history = loadHistory(sid, providerId);

  // Multimodal content when images are attached (vision-capable models)
  let userContent;
  if (images.length) {
    userContent = [{ type: "text", text: prompt }];
    for (const img of images) {
      userContent.push({
        type: "image_url",
        image_url: { url: img.data || img.dataUrl || `data:${img.mime || "image/png"};base64,${img.base64}` },
      });
    }
  } else {
    userContent = prompt;
  }
  history.push({ role: "user", content: userContent });
  // keep last 40 messages
  if (history.length > 40) history.splice(0, history.length - 40);
  persistMessage(sid, providerId, "user", typeof userContent === "string" ? userContent : prompt);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);

  try {
    const resolved = p.resolve ? p.resolve(key) : { baseUrl: p.baseUrl, model: p.model };
    const body = {
      model: resolved.model,
      messages: history,
      stream: true,
    };
    // OpenRouter bills against a fixed credit pool — cap completion size
    if (key.startsWith("sk-or-")) {
      body.max_tokens = Number(process.env.OPENROUTER_MAX_TOKENS) || 1024;
    } else if (providerId === "openai") {
      // request token usage in the final stream chunk
      body.stream_options = { include_usage: true };
    }

    const res = await fetch(`${resolved.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });

    if (!res.ok) {
      let detail = "";
      try {
        const j = await res.json();
        detail = j.error?.message || JSON.stringify(j);
      } catch {
        detail = await res.text().catch(() => "");
      }
      if (res.status === 401) {
        throw new Error(`${p.label}: invalid API key (401) — check ${p.envKey}`);
      }
      throw new Error(`${p.label}: HTTP ${res.status} ${detail}`.slice(0, 400));
    }

    onEvent({ type: "session", sessionId: sid });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let acc = "";
    let usage = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line || !line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        try {
          const j = JSON.parse(data);
          if (j.usage) usage = j.usage;
          const delta = j.choices?.[0]?.delta?.content;
          if (delta) {
            acc += delta;
            onEvent({ type: "text", text: delta });
          }
        } catch {}
      }
    }

    if (acc) {
      history.push({ role: "assistant", content: acc });
      persistMessage(sid, providerId, "assistant", acc);
    }
    if (usage) {
      recordUsage(providerId, sid, usage);
      onEvent({ type: "usage", usage });
    }
    return { sessionId: sid };
  } catch (err) {
    if (err.name === "AbortError") throw new Error("AI request timed out");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function getRunner(model) {
  if (model === "claude") return runClaudeStream;
  if (model === "openai" || model === "deepseek") {
    return (prompt, sessionId, opts) =>
      runOpenAICompatibleStream(model, prompt, sessionId, opts);
  }
  return runOpencodeStream;
}

export default function registerAIRoutes(app) {
  // ---- autonomous background runs (Phase 2: long-horizon agent) ----
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      challenge_id INTEGER,
      machine_id INTEGER,
      prompt TEXT NOT NULL,
      model TEXT DEFAULT 'opencode',
      status TEXT DEFAULT 'running',
      max_rounds INTEGER DEFAULT 10,
      rounds_done INTEGER DEFAULT 0,
      log TEXT DEFAULT '[]',
      errors TEXT DEFAULT '[]',
      result TEXT DEFAULT '',
      session_id TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
  // runs marked 'running' died with the previous process — make them resumable
  try {
    db.prepare(
      "UPDATE agent_runs SET status = 'stalled', updated_at = datetime('now') WHERE status = 'running'"
    ).run();
  } catch {}

  const activeRuns = new Set();

  function runPatch(id, patch) {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    db.prepare(
      `UPDATE agent_runs SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`
    ).run(...keys.map((k) => patch[k]), id);
  }

  function runRow(id) {
    try {
      return db.prepare("SELECT * FROM agent_runs WHERE id = ?").get(id);
    } catch {
      return null;
    }
  }

  function timelineAgent(runId, challengeId, cmd) {
    try {
      db.prepare(
        "INSERT INTO timeline (session_id, challenge_id, command) VALUES (?, ?, ?)"
      ).run(`agent:${runId}`, challengeId ?? null, cmd);
    } catch {}
  }

  // Execute (or resume) a run: checkpoint after every tool result so a crash
  // loses nothing, failure memory is fed back into the prompt, and every
  // event is broadcast on /ws/events for live UI updates.
  async function executeRun(runId) {
    if (activeRuns.has(runId)) return;
    activeRuns.add(runId);
    let row = runRow(runId);
    try {
      if (!row || row.status !== "running") return;

      const parse = (s, d) => {
        try {
          const v = JSON.parse(s);
          return Array.isArray(v) ? v : d;
        } catch {
          return d;
        }
      };
      let errors = parse(row.errors, []);
      let log = parse(row.log, []);
      let toolRound = row.rounds_done || 0;
      let sessionId = row.session_id || null;
      let resultText = "";

      const contextBlock = buildHubContext({
        challengeId: row.challenge_id,
        machineId: row.machine_id,
      });
      const catalog = await renderToolCatalog({ webOnly: false });

      // failure memory — don't repeat what already failed
      const failBlock = errors.length
        ? "## Previous failures — do NOT repeat these exact attempts\n" +
          errors
            .slice(-10)
            .map((e) => `- round ${e.round}: ${e.name} → ${e.error}`)
            .join("\n")
        : "";
      // progress checkpoint — resume without redoing completed work
      const progBlock = log.length
        ? "## Progress so far (checkpoint — continue from here)\n" +
          log
            .slice(-20)
            .map(
              (e) =>
                `- ${e.name} ${e.ok ? "OK" : "ERROR"}: ${String(e.preview || "").slice(0, 120)}`
            )
            .join("\n")
        : "";

      const agentPrompt = [
        "You are an autonomous CTF agent operating inside Bruce Lab.",
        "Use tools aggressively. Iterate until the task is done or blocked.",
        contextBlock,
        failBlock,
        progBlock,
        TOOL_INSTRUCTIONS(catalog),
        `Task: ${row.prompt}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const runner = getRunner(row.model || "opencode");

      const onEvent = (ev) => {
        // cooperative stop: endpoint flips status, next event throws out
        const cur = runRow(runId);
        if (!cur || cur.status !== "running") throw new Error("AGENT_STOPPED");

        if (ev.type === "session") sessionId = ev.sessionId;
        else if (ev.type === "text") {
          resultText = (resultText + ev.text).slice(-8000);
        } else if (ev.type === "tool_start") {
          toolRound++;
        } else if (ev.type === "tool_call") {
          timelineAgent(
            runId,
            row.challenge_id,
            `agent r${toolRound}: ${ev.name}…`
          );
        } else if (ev.type === "tool_result") {
          const entry = {
            round: toolRound,
            name: ev.name,
            ok: !!ev.ok,
            preview: String(ev.preview || "").slice(0, 200),
          };
          log = [...log, entry].slice(-40);
          if (!ev.ok) {
            errors = [
              ...errors,
              {
                round: toolRound,
                name: ev.name,
                error: String(ev.preview || "error").slice(0, 300),
              },
            ].slice(-30);
          }
          timelineAgent(
            runId,
            row.challenge_id,
            `agent r${toolRound}: ${ev.name} → ${ev.ok ? "ok" : "err"}`
          );
          runPatch(runId, {
            log: JSON.stringify(log),
            errors: JSON.stringify(errors),
            rounds_done: toolRound,
            session_id: sessionId || "",
          });
        }
        broadcastEvent({ type: "agent-event", runId, ev });
      };

      const { sessionId: sid2, text } = await runWithTools(
        runner,
        agentPrompt,
        sessionId,
        {
          onEvent,
          useTools: true,
          maxRounds: Math.min(Number(row.max_rounds) || 10, 20),
        }
      );

      const final = runRow(runId);
      const patch = {
        result: String(text || resultText || "").slice(0, 12000),
        session_id: sid2 || sessionId || "",
        rounds_done: toolRound,
      };
      if (final?.status === "stopped") {
        runPatch(runId, patch);
      } else {
        runPatch(runId, { ...patch, status: "done" });
      }
      const after = runRow(runId);
      broadcastEvent({
        type: "agent-run",
        runId,
        status: after?.status || "done",
      });
    } catch (err) {
      const final = runRow(runId);
      const stopped =
        final?.status === "stopped" || err.message === "AGENT_STOPPED";
      try {
        const errs = parse(final?.errors || "[]", []);
        if (!stopped) {
          errs.push({
            round: final?.rounds_done || 0,
            name: "runner",
            error: String(err.message || err).slice(0, 300),
          });
        }
        runPatch(runId, {
          status: stopped ? "stopped" : "failed",
          errors: JSON.stringify(errs.slice(-30)),
        });
      } catch {}
      broadcastEvent({
        type: "agent-run",
        runId,
        status: stopped ? "stopped" : "failed",
        error: stopped ? undefined : String(err.message || err),
      });
    } finally {
      activeRuns.delete(runId);
    }
  }

  app.post("/api/ai/agent/runs", async (req, reply) => {
    const {
      prompt,
      challengeId = null,
      machineId = null,
      maxRounds = 10,
      model = "opencode",
    } = req.body || {};
    if (!prompt) return reply.code(400).send({ error: "prompt required" });
    const info = db
      .prepare(
        `INSERT INTO agent_runs (challenge_id, machine_id, prompt, model, max_rounds, status)
         VALUES (?, ?, ?, ?, ?, 'running')`
      )
      .run(
        challengeId,
        machineId,
        String(prompt).slice(0, 20000),
        String(model).slice(0, 40),
        Math.min(Math.max(Number(maxRounds) || 10, 1), 20)
      );
    const id = Number(info.lastInsertRowid);
    broadcastEvent({ type: "agent-run", runId: id, status: "running" });
    setImmediate(() => executeRun(id).catch(() => {}));
    return { id, status: "running" };
  });

  app.get("/api/ai/agent/runs", async () => {
    return db
      .prepare(
        `SELECT id, challenge_id, prompt, model, status, rounds_done, max_rounds,
                created_at, updated_at, substr(result, 1, 400) AS result_preview
         FROM agent_runs ORDER BY id DESC LIMIT 20`
      )
      .all();
  });

  app.get("/api/ai/agent/runs/:id", async (req, reply) => {
    const row = runRow(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: "not found" });
    return row;
  });

  app.post("/api/ai/agent/runs/:id/stop", async (req) => {
    const id = Number(req.params.id);
    const info = db
      .prepare(
        "UPDATE agent_runs SET status = 'stopped', updated_at = datetime('now') WHERE id = ? AND status = 'running'"
      )
      .run(id);
    broadcastEvent({ type: "agent-run", runId: id, status: "stopped" });
    return { ok: !!info.changes, status: "stopped" };
  });

  app.post("/api/ai/agent/runs/:id/resume", async (req, reply) => {
    const id = Number(req.params.id);
    const row = runRow(id);
    if (!row) return reply.code(404).send({ error: "not found" });
    if (!["stalled", "failed", "stopped"].includes(row.status)) {
      return reply
        .code(400)
        .send({ error: `cannot resume from status '${row.status}'` });
    }
    runPatch(id, { status: "running" });
    broadcastEvent({ type: "agent-run", runId: id, status: "running" });
    setImmediate(() => executeRun(id).catch(() => {}));
    return { id, status: "running" };
  });

  // Non-streaming (back-compat)
  app.post("/api/ai", async (req, reply) => {
    const { model = "opencode", prompt, sessionId, images = [] } = req.body;
    if (!prompt) return reply.code(400).send({ error: "prompt required" });
    try {
      let text = "";
      const runner = getRunner(model);
      const { sessionId: sid } = await runner(prompt, sessionId, {
        images,
        onEvent: (ev) => {
          if (ev.type === "text") text += ev.text;
        },
      });
      return { model, result: text, sessionId: sid };
    } catch (err) {
      return reply.code(500).send({ error: err.message });
    }
  });

  // SSE streaming with session continuity
  app.post("/api/ai/stream", async (req, reply) => {
    const {
      model = "opencode",
      prompt,
      sessionId,
      images = [],
      challengeId = null,
      machineId = null,
      scrollback = "",
      httpHistory = [],
      tools = true,
    } = req.body || {};
    if (!prompt) return reply.code(400).send({ error: "prompt required" });

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const send = (obj) => {
      if (reply.raw.writableEnded || reply.raw.destroyed) return;
      try {
        reply.raw.write(`data: ${JSON.stringify(obj)}\n\n`);
      } catch {}
    };

    const runner = getRunner(model);

    try {
      // Tier 1 — hub context (challenge, machine, notes, loot, timeline, scrollback, http)
      const contextBlock = buildHubContext({
        challengeId,
        machineId,
        extras: { scrollback, httpHistory },
      });
      let finalPrompt = withHubContext(prompt, contextBlock);

      // Tier 2 — tool catalog + loop (only when client asks for tools;
      // e2e/simple Q&A defaults tools off so answers stay clean)
      const wantTools = tools === true;
      if (wantTools) {
        const catalog = await renderToolCatalog({ webOnly: true });
        finalPrompt = finalPrompt + "\n" + TOOL_INSTRUCTIONS(catalog);
      }

      const { sessionId: sid } = await runWithTools(runner, finalPrompt, sessionId, {
        images,
        onEvent: send,
        useTools: wantTools,
      });
      send({ type: "done", sessionId: sid });
    } catch (err) {
      if (err.message === "SESSION_RESET") {
        send({ type: "reset" });
      } else {
        send({ type: "error", message: err.message });
      }
    } finally {
      reply.raw.end();
    }
  });

  // Tier 3 — autonomous agent (multi-round tool use, full catalog)
  app.post("/api/ai/agent", async (req, reply) => {
    const {
      prompt,
      challengeId = null,
      machineId = null,
      maxRounds = 10,
      model = "opencode",
    } = req.body || {};
    if (!prompt) return reply.code(400).send({ error: "prompt required" });

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const send = (obj) => {
      if (reply.raw.writableEnded || reply.raw.destroyed) return;
      try {
        reply.raw.write(`data: ${JSON.stringify(obj)}\n\n`);
      } catch {}
    };

    try {
      const contextBlock = buildHubContext({ challengeId, machineId });
      const catalog = await renderToolCatalog({ webOnly: false });
      const agentPrompt = [
        "You are an autonomous CTF agent operating inside Bruce Lab.",
        "Use tools aggressively. Iterate until the task is done or blocked.",
        contextBlock,
        TOOL_INSTRUCTIONS(catalog),
        `Task: ${prompt}`,
      ]
        .filter(Boolean)
        .join("\n\n");

      const runner = getRunner(model);
      const { sessionId: sid, usedTool } = await runWithTools(
        runner,
        agentPrompt,
        null,
        {
          onEvent: send,
          useTools: true,
          maxRounds: Math.min(Number(maxRounds) || 10, 20),
        }
      );
      send({ type: "done", sessionId: sid, usedTool });
    } catch (err) {
      send({ type: "error", message: err.message });
    } finally {
      reply.raw.end();
    }
  });

  app.get("/api/ai/models", async () => {
    return [
      { id: "opencode", label: "opencode", available: true },
      { id: "claude", label: "Claude Code", available: true },
      {
        id: "openai",
        label: "ChatGPT",
        available: providerAvailable("openai"),
        needs: providerAvailable("openai") ? null : "OPENAI_API_KEY",
      },
      {
        id: "deepseek",
        label: "DeepSeek",
        available: providerAvailable("deepseek"),
        needs: providerAvailable("deepseek") ? null : "DEEPSEEK_API_KEY",
      },
    ];
  });

  // Token usage meter — totals per provider + recent rows
  app.get("/api/ai/usage", async () => {
    const totals = db
      .prepare(
        `SELECT provider,
                SUM(prompt_tokens) AS prompt_tokens,
                SUM(completion_tokens) AS completion_tokens,
                SUM(total_tokens) AS total_tokens,
                COUNT(*) AS calls
         FROM ai_usage GROUP BY provider`
      )
      .all();
    return { totals };
  });

  // Start OmniRoute MCP bridge (background, auto-reconnect)
  app.post("/api/ai/omnirun/start", async (req, reply) => {
    try {
      const { spawn } = await import("child_process");
      const { join } = await import("path");
      const { existsSync } = await import("fs");
      const os = await import("os");

      const isWin = process.platform === "win32";
      const home = os.homedir();
      const opencodeBin = join(home, ".config", "opencode", "node_modules", ".bin");
      const omnirunCmd = join(opencodeBin, isWin ? "omnirun.cmd" : "omnirun");

      if (!existsSync(omnirunCmd)) {
        return reply.code(404).send({ error: "omnirun not found — install: npm i -g @omnirun/cli" });
      }

      const child = spawn(omnirunCmd, ["start"], {
        shell: isWin,
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.unref();

      return { ok: true, message: "OmniRoute started in background" };
    } catch (e) {
      return reply.code(500).send({ error: String(e.message || e) });
    }
  });

  // Start a background agent run with Claude (opencode model "claude")
  app.post("/api/ai/claude/start", async (req, reply) => {
    const { prompt, challengeId, machineId } = req.body || {};
    if (!prompt) return reply.code(400).send({ error: "prompt required" });
    try {
      const run = await fetch("http://127.0.0.1:4781/api/ai/agent/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          challengeId: challengeId ?? null,
          machineId: machineId ?? null,
          model: "claude",
          maxRounds: 10,
        }),
      }).then((r) => r.json());
      return { ok: true, run };
    } catch (e) {
      return reply.code(500).send({ error: String(e.message || e) });
    }
  });
}

