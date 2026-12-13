/**
 * Tier 2 — MCP bridge.
 * Minimal JSON-RPC-over-stdio client for local MCP servers + REST routes.
 * Built-in HTTP tools (repeater/fuzzer) are always available to the AI.
 */
import { spawn } from "child_process";
import { existsSync } from "fs";
import { join } from "path";
import os from "os";

const isWin = process.platform === "win32";
const home = os.homedir();
const opencodeBin = join(home, ".config", "opencode", "node_modules", ".bin");

function bin(name) {
  const cmd = join(opencodeBin, isWin ? `${name}.cmd` : name);
  return existsSync(cmd) ? cmd : name;
}

// Configured MCP servers (stdio only — SSE burp handled via built-in HTTP if needed)
const SERVERS = {
  pentest: {
    label: "pentest-mcp",
    command: bin("pentest-mcp"),
    args: ["stdio"],
    cwd: home,
    enabled: true,
    webCtf: true,
  },
  playwright: {
    label: "playwright",
    command: bin("playwright-mcp"),
    args: [],
    cwd: home,
    enabled: true,
    webCtf: true,
  },
  nmap: {
    label: "nmap",
    command: process.execPath,
    args: [join(opencodeBin, "..", "gc-nmap-mcp", "build", "index.js")],
    env: { NMAP_PATH: join(home, ".local", "bin", "nmap.cmd") },
    cwd: home,
    enabled: true,
    webCtf: false,
  },
  memory: {
    label: "memory",
    command: bin("mcp-server-memory"),
    args: [],
    cwd: home,
    enabled: true,
    webCtf: false,
  },
  kali: {
    label: "kali-mcp (WSL)",
    command: "wsl.exe",
    args: [
      "-d",
      "kali-linux",
      "--",
      process.env.KALI_MCP_PYTHON || "/home/BRUCE/mcp/venv/bin/python",
      process.env.KALI_MCP_SERVER || "/home/BRUCE/mcp/server.py",
    ],
    cwd: home,
    enabled: true,
    webCtf: true,
    slow: true,
  },
};

// ---- stdio JSON-RPC client ----

class McpClient {
  constructor(id, cfg) {
    this.id = id;
    this.cfg = cfg;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buf = "";
    this.tools = null;
    this.ready = false;
    this.dead = false;
  }

  start() {
    if (this.proc || this.dead) return;
    try {
      this.proc = spawn(this.cfg.command, this.cfg.args, {
        shell: isWin && !this.cfg.command.endsWith(".exe") && !this.cfg.command.endsWith("wsl.exe"),
        windowsHide: true,
        cwd: this.cfg.cwd || home,
        env: { ...process.env, ...(this.cfg.env || {}) },
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err) {
      this.dead = true;
      this.lastError = String(err.message || err);
      return;
    }
    this.proc.stdout.on("data", (d) => this._onData(d.toString()));
    this.proc.stderr.on("data", () => {});
    this.proc.on("error", (err) => {
      this.dead = true;
      this.lastError = String(err.message || err);
      this._failAll(this.lastError);
    });
    this.proc.on("close", () => {
      this.dead = true;
      this.proc = null;
      this._failAll("mcp server exited");
    });
  }

  _failAll(msg) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(msg));
    }
    this.pending.clear();
  }

  _onData(chunk) {
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id != null && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    }
  }

  request(method, params = {}, timeoutMs = 30000) {
    if (this.dead) return Promise.reject(new Error(this.lastError || "mcp dead"));
    this.start();
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`mcp ${this.id}.${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.proc.stdin.write(payload + "\n");
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  notify(method, params = {}) {
    if (this.dead || !this.proc) return;
    try {
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
    } catch {}
  }

  async init() {
    if (this.ready) return;
    const res = await this.request(
      "initialize",
      {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "bruce-lab", version: "1.0.0" },
      },
      20000
    );
    this.notify("notifications/initialized");
    this.ready = true;
    this.serverInfo = res?.serverInfo;
  }

  async listTools() {
    if (this.tools) return this.tools;
    await this.init();
    const res = await this.request("tools/list", {}, 20000);
    this.tools = res?.tools || [];
    return this.tools;
  }

  async callTool(name, args = {}) {
    await this.init();
    const res = await this.request(
      "tools/call",
      { name, arguments: args },
      120000
    );
    // MCP result: content array
    if (res?.content) {
      const texts = res.content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n");
      return { text: texts || JSON.stringify(res), isError: !!res.isError };
    }
    return { text: JSON.stringify(res), isError: false };
  }

  stop() {
    try {
      this.proc?.kill();
    } catch {}
    this.proc = null;
    this.dead = true;
    this.ready = false;
    this.tools = null;
    this._failAll("stopped");
  }
}

const clients = new Map();

function getClient(id) {
  const cfg = SERVERS[id];
  if (!cfg || cfg.enabled === false) return null;
  if (!clients.has(id)) clients.set(id, new McpClient(id, cfg));
  return clients.get(id);
}

// ---- built-in tools (always on; no MCP needed) ----

async function builtinHttpRequest(args) {
  const { url, method = "GET", headers = {}, body = "", redirect = "follow" } = args;
  if (!url || !/^https?:\/\//i.test(url)) return { text: "absolute http(s) url required", isError: true };
  const m = String(method).toUpperCase();
  try {
    const res = await fetch(url, {
      method: m,
      headers,
      body: m === "GET" || m === "HEAD" ? undefined : body,
      redirect: redirect === "manual" ? "manual" : "follow",
    });
    const text = await res.text();
    const hdrs = {};
    res.headers.forEach((v, k) => (hdrs[k] = v));
    return {
      text: JSON.stringify(
        { status: res.status, statusText: res.statusText, headers: hdrs, body: text.slice(0, 30000), truncated: text.length > 30000 },
        null,
        2
      ),
      isError: false,
    };
  } catch (err) {
    return { text: String(err.message || err), isError: true };
  }
}

async function builtinHttpFuzz(args) {
  const { url, method = "GET", headers = {}, body = "", payloads = [], timeoutMs = 6000 } = args;
  if (!url || !/^https?:\/\//i.test(url)) return { text: "absolute http(s) url required", isError: true };
  if (!Array.isArray(payloads) || !payloads.length) return { text: "payloads required", isError: true };
  const list = payloads.slice(0, 300);
  const m = String(method).toUpperCase();
  const timeout = Math.min(Number(timeoutMs) || 6000, 15000);
  const out = [];
  let idx = 0;
  async function worker() {
    while (idx < list.length) {
      const i = idx++;
      const p = String(list[i]);
      const t0 = Date.now();
      const u = url.split("FUZZ").join(p);
      const h = {};
      for (const [k, v] of Object.entries(headers)) h[k] = String(v).split("FUZZ").join(p);
      const b = m === "GET" || m === "HEAD" ? undefined : String(body).split("FUZZ").join(p);
      try {
        const ctl = new AbortController();
        const to = setTimeout(() => ctl.abort(), timeout);
        const res = await fetch(u, { method: m, headers: h, body: b, redirect: "manual", signal: ctl.signal });
        clearTimeout(to);
        const text = await res.text();
        out.push({ payload: p, status: res.status, length: text.length, timeMs: Date.now() - t0, location: res.headers.get("location") || "" });
      } catch (err) {
        out.push({ payload: p, status: 0, length: 0, timeMs: Date.now() - t0, error: String(err.message || err) });
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  // highlight outliers by length/status
  const statuses = new Map();
  for (const r of out) statuses.set(r.status, (statuses.get(r.status) || 0) + 1);
  const baseline = [...statuses.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const interesting = out.filter((r) => r.status !== baseline || (r.location && r.status >= 300 && r.status < 400));
  return {
    text: JSON.stringify({ total: out.length, baselineStatus: baseline, interesting: interesting.slice(0, 50), results: out.slice(0, 300) }, null, 2),
    isError: false,
  };
}

const BUILTIN_TOOLS = {
  http_request: {
    description:
      "Send a raw HTTP request (Bruce Lab repeater). Use for GET/POST to the challenge target, cookie/header manipulation, auth bypass attempts. Returns status, headers, body.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Absolute http(s) URL" },
        method: { type: "string", description: "HTTP method" },
        headers: { type: "object", description: "Header map" },
        body: { type: "string" },
        redirect: { type: "string", enum: ["follow", "manual"] },
      },
      required: ["url"],
    },
    fn: builtinHttpRequest,
  },
  http_fuzz: {
    description:
      "Fuzz a position marked FUZZ in url/body/header values. Returns per-payload status/length and flags interesting outliers (dir busting, param discovery, vhosts).",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL containing FUZZ marker" },
        method: { type: "string" },
        headers: { type: "object" },
        body: { type: "string", description: "Body containing FUZZ" },
        payloads: { type: "array", items: { type: "string" }, description: "max 300" },
        timeoutMs: { type: "number" },
      },
      required: ["url", "payloads"],
    },
    fn: builtinHttpFuzz,
  },
};

// ---- aggregated API ----

export async function listAllTools({ webOnly = false } = {}) {
  const out = [];
  for (const [name, t] of Object.entries(BUILTIN_TOOLS)) {
    out.push({ server: "builtin", name, description: t.description, inputSchema: t.inputSchema });
  }
  for (const [id, cfg] of Object.entries(SERVERS)) {
    if (cfg.enabled === false) continue;
    if (webOnly && !cfg.webCtf) continue;
    const client = getClient(id);
    try {
      const tools = await client.listTools();
      for (const t of tools) {
        out.push({
          server: id,
          name: t.name,
          description: (t.description || "").slice(0, 500),
          inputSchema: t.inputSchema || { type: "object", properties: {} },
        });
      }
    } catch (err) {
      out.push({
        server: id,
        name: "__error__",
        description: `failed to connect: ${String(err.message || err)}`,
        inputSchema: { type: "object", properties: {} },
        error: true,
      });
    }
  }
  return out;
}

export async function callTool(server, name, args = {}) {
  if (server === "builtin" || BUILTIN_TOOLS[name]) {
    const t = BUILTIN_TOOLS[name];
    if (!t) throw new Error(`unknown builtin tool: ${name}`);
    return t.fn(args);
  }
  const client = getClient(server);
  if (!client) throw new Error(`unknown mcp server: ${server}`);
  return client.callTool(name, args);
}

export function status() {
  return Object.entries(SERVERS).map(([id, cfg]) => {
    const c = clients.get(id);
    return {
      id,
      label: cfg.label,
      enabled: cfg.enabled !== false,
      webCtf: !!cfg.webCtf,
      connected: !!(c && c.ready && !c.dead),
      dead: !!(c && c.dead),
      tools: c?.tools?.length ?? null,
      lastError: c?.lastError || null,
    };
  });
}

export function shutdown() {
  for (const c of clients.values()) c.stop();
  clients.clear();
}

// Register REST + SSE tool-list helpers on the Fastify app
export function registerMcpRoutes(app) {
  app.get("/api/mcp/status", async () => ({ servers: status() }));

  app.get("/api/mcp/tools", async (req) => {
    const webOnly = req.query?.web === "1";
    const tools = await listAllTools({ webOnly });
    return { tools };
  });

  app.post("/api/mcp/call", async (req, reply) => {
    const { server = "builtin", name, args = {} } = req.body || {};
    if (!name) return reply.code(400).send({ error: "name required" });
    try {
      const result = await callTool(server, name, args);
      return { server, name, ...result };
    } catch (err) {
      return reply.code(500).send({ error: String(err.message || err) });
    }
  });
}

