// Recon pipelines — chained engines (subfinder → httpx → nuclei → ffuf).
// Each stage's output feeds the next; every stage broadcasts live progress
// over /ws/events (type: recon-run). Missing tools are skipped with a reason,
// never fatal. pd tools live in ~/.local/pdtools (user-local, no sudo).
import db from "../db.js";
import { broadcastEvent } from "../flags.js";
import { spawn } from "child_process";
import { mkdirSync, writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, "..", "..", "..", "..", "data");
const WORDLIST_DIR = join(dataDir, "wordlists");
const WORDLIST_WIN = join(WORDLIST_DIR, "common.txt");
const PD_DIR = process.env.PD_DIR || "/home/BRUCE/.local/pdtools";
const NUCLEI_TEMPLATES_DIR = process.env.NUCLEI_TEMPLATES_DIR || "/home/BRUCE/nuclei-templates";
const ALL_STAGES = ["subfinder", "httpx", "nuclei", "ffuf"];

const S = (v, d = "") => (typeof v === "string" ? v : d);

// ---------- WSL exec (args array — no shell interpolation) ----------
function wslRun(args, { timeout = 30000, maxBuffer = 4 * 1024 * 1024, stdin = null, binary = false, register = null } = {}) {
  return new Promise((resolve) => {
    const child = spawn("wsl.exe", ["-d", "kali-linux", "--", ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (register) {
      try {
        register(() => {
          try {
            child.kill();
          } catch {}
        });
      } catch {}
    }
    let out = binary ? Buffer.alloc(0) : "";
    let err = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      try {
        child.kill();
      } catch {}
    }, timeout);
    const cap = (buf, chunk) => {
      if (buf.length + chunk.length > maxBuffer) {
        killed = true;
        try {
          child.kill();
        } catch {}
        return buf;
      }
      return binary ? Buffer.concat([buf, chunk]) : buf + chunk;
    };
    child.stdout.on("data", (d) => {
      out = cap(out, binary ? d : d.toString());
    });
    child.stderr.on("data", (d) => {
      if (err.length < 4000) err += d.toString().slice(0, 4000 - err.length);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, out, err: String(e.message || e), killed });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !killed, out, err, killed, code });
    });
    if (stdin != null) {
      child.stdin.on("error", () => {});
      child.stdin.write(stdin);
      child.stdin.end();
    } else {
      try {
        child.stdin.end();
      } catch {}
    }
  });
}

function winToWsl(p) {
  const m = String(p).match(/^([A-Za-z]):[\\/](.*)$/);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}` : null;
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const stripAnsi = (s) => String(s || "").replace(ANSI_RE, "");

// ---------- built-in wordlist (ffuf ships none on this box) ----------
const COMMON_PATHS = [
  "admin", "login", "logout", "register", "signup", "signin", "api", "api/",
  "api/v1", "api/health", "health", "status", "robots.txt", "sitemap.xml",
  "favicon.ico", ".git", ".git/HEAD", ".gitignore", ".env", ".env.local",
  ".env.production", "config", "config.json", "config.yml", "wp-admin",
  "wp-login.php", "wp-content", "phpinfo.php", "info.php", "test", "debug",
  "console", "dashboard", "panel", "manager", "backend", "internal",
  "backup", "backups", "bak", "old", "tmp", "temp", "upload", "uploads",
  "files", "static", "assets", "public", "private", "secret", "secrets",
  "hidden", "dev", "development", "staging", "draft", "source", "src",
  "docs", "doc", "documentation", "swagger", "swagger.json", "openapi.json",
  "graphql", "graphiql", "playground", "metrics", "prometheus", "trace",
  "actuator", "actuator/health", "server-status", "server-info",
  "crossdomain.xml", "security.txt", ".well-known/security.txt",
  "sitemap", "feed", "rss", "blog", "news", "search", "query",
  "user", "users", "account", "profile", "settings", "preferences",
  "password", "reset", "forgot", "verify", "token", "session",
  "flag", "flags", "ctf", "challenge", "challenges", "pwn", "shell",
  "cmd", "eval", "exec", "run", "report", "reports", "stats", "statistics",
  "download", "downloads", "export", "import", "csv", "json", "xml",
  "image", "images", "img", "css", "js", "javascript", "scripts",
  "includes", "include", "inc", "cgi-bin", "scripts", "vendor", "node_modules",
  "phpmyadmin", "adminer", "manager/html", "jmx-console", "invoker",
  "solr", "jenkins", "actuator/env", "actuator/mappings", ".aws",
  "id_rsa", ".ssh", "web.config", "package.json", "composer.json",
  "README.md", "CHANGELOG.md", "LICENSE", "Makefile", "Dockerfile",
  "docker-compose.yml", ".dockerenv", "proc", "etc", "var", "home",
  "api/docs", "api/swagger", "api/users", "api/login", "api/admin",
  "api/flag", "api/v1/flag", "v1", "v2", "old-api", "beta", "alpha",
];

function ensureWordlist() {
  try {
    if (existsSync(WORDLIST_WIN)) return true;
    mkdirSync(WORDLIST_DIR, { recursive: true });
    writeFileSync(WORDLIST_WIN, COMMON_PATHS.join("\n") + "\n");
    return true;
  } catch {
    return false;
  }
}

// ---------- tool detection ----------
let toolsCache = { at: 0, tools: null };
async function detectReconTools() {
  if (toolsCache.tools && Date.now() - toolsCache.at < 60000) return toolsCache.tools;
  const probe = await wslRun(["which", "subfinder", "ffuf", "gobuster", "nmap", "curl"], {
    timeout: 10000,
    maxBuffer: 4000,
  });
  const found = new Set(
    probe.out
      .split("\n")
      .map((s) => s.trim().split("/").pop())
      .filter(Boolean)
  );
  const pd = await wslRun(
    ["bash", "-c", `test -x '${PD_DIR}/httpx' && echo H; test -x '${PD_DIR}/nuclei' && echo N; test -d '${NUCLEI_TEMPLATES_DIR}' && echo T`],
    { timeout: 8000, maxBuffer: 1000 }
  );
  const pdSet = new Set(pd.out.split("\n").map((s) => s.trim()).filter(Boolean));
  const tools = {
    subfinder: found.has("subfinder"),
    httpx: pdSet.has("H"), // projectdiscovery httpx (user-local); apt httpx is python
    nuclei: pdSet.has("N"),
    nucleiTemplates: pdSet.has("T"),
    ffuf: found.has("ffuf"),
    gobuster: found.has("gobuster"),
    curl: found.has("curl"),
    wordlist: existsSync(WORDLIST_WIN),
  };
  toolsCache = { at: Date.now(), tools };
  return tools;
}

// ---------- target parsing / validation ----------
function parseTarget(raw) {
  const t = S(raw).trim();
  if (!t || t.length > 300) return null;
  let origin = null;
  let hostPort = t;
  if (/^https?:\/\//i.test(t)) {
    let u;
    try {
      u = new URL(t);
    } catch {
      return null;
    }
    origin = u.origin;
    hostPort = u.host; // host[:port]
  }
  const host = hostPort.split(":")[0].toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const isDomain = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(host);
  if (!isIp && !isDomain) return null;
  if (isIp && !host.split(".").every((n) => Number(n) <= 255)) return null;
  if (!origin) origin = `http://${hostPort}`;
  return { raw: t, host, hostPort, origin, isIp };
}

// ---------- built-in probe (httpx fallback / always available) ----------
async function nodeProbe(hosts) {
  const live = [];
  for (const h of hosts.slice(0, 40)) {
    for (const scheme of ["https", "http"]) {
      const url = `${scheme}://${h}`;
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 4000);
        const res = await fetch(url, { redirect: "manual", signal: ctl.signal });
        clearTimeout(t);
        live.push(`${url} [${res.status}]`);
        break;
      } catch {}
    }
  }
  return live;
}

function summarize(stage, output, extra = {}) {
  const lines = String(output || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  if (stage === "subfinder") return `${lines.length} subdomain(s)`;
  if (stage === "httpx") return `${extra.liveCount != null ? extra.liveCount : lines.length} live host(s)`;
  if (stage === "nuclei") return `${lines.length} finding(s)`;
  if (stage === "ffuf") return extra.hits != null ? `${extra.hits} hit(s)` : `${lines.length} line(s)`;
  return `${lines.length} line(s)`;
}

// ---------- pipeline ----------
const activeChildren = new Map(); // runId → kill()

async function executeRun(runId) {
  const get = () => db.prepare("SELECT * FROM recon_runs WHERE id = ?").get(runId);
  const save = (status, results, extra = {}) =>
    db
      .prepare(
        "UPDATE recon_runs SET status = ?, results = ?, updated_at = datetime('now') WHERE id = ?"
      )
      .run(status, JSON.stringify(results), runId);

  let row = get();
  if (!row || row.status !== "running") return;
  const target = parseTarget(row.target);
  if (!target) {
    save("failed", {});
    broadcastEvent({ type: "recon-run", id: runId, status: "failed", error: "invalid target" });
    return;
  }
  const stages = JSON.parse(row.stages || "[]");
  const tools = await detectReconTools();
  const results = {};
  const ctx = { domains: [], live: [] };
  const reg = (fn) => {
    if (fn) activeChildren.set(runId, fn);
  };
  const clearReg = () => activeChildren.delete(runId);

  const emit = (stage, payload) => {
    broadcastEvent({
      type: "recon-run",
      id: runId,
      status: "running",
      stage,
      results: { ...results, [stage]: payload },
    });
  };

  for (const stage of stages) {
    row = get();
    if (!row || row.status !== "running") {
      broadcastEvent({ type: "recon-run", id: runId, status: row?.status || "stopped", results });
      return; // stopped mid-run
    }
    const t0 = Date.now();
    let status = "done";
    let output = "";
    let error = null;
    let extra = {};
    try {
      if (stage === "subfinder") {
        if (!tools.subfinder) {
          status = "skipped";
          error = "subfinder not installed";
        } else {
          const r = await wslRun(
            ["subfinder", "-silent", "-d", target.host, "-timeout", "8", "-max-time", "40"],
            { timeout: 50000, maxBuffer: 2 * 1024 * 1024, register: reg }
          );
          const subs = r.out
            .split("\n")
            .map((s) => s.trim().toLowerCase())
            .filter((s) => s && /^[a-z0-9.-]+$/.test(s))
            .slice(0, 300);
          if (!subs.includes(target.host)) subs.unshift(target.host);
          ctx.domains = [...new Set(subs)];
          output = ctx.domains.join("\n");
          if (!r.ok && !ctx.domains.length) {
            status = "failed";
            error = r.err || `exit ${r.code}`;
          }
        }
      } else if (stage === "httpx") {
        const hosts = (ctx.domains.length ? ctx.domains : [target.hostPort]).slice(0, 60);
        if (tools.httpx) {
          const r = await wslRun(
            [`${PD_DIR}/httpx`, "-silent", "-no-color", "-status-code", "-title", "-timeout", "5", "-retries", "1"],
            { timeout: 70000, maxBuffer: 4 * 1024 * 1024, stdin: hosts.join("\n") + "\n", register: reg }
          );
          const lines = stripAnsi(r.out).split("\n").map((s) => s.trim()).filter(Boolean);
          ctx.live = lines;
          output = lines.join("\n");
          if (!r.ok && !lines.length && r.killed) {
            status = "failed";
            error = "httpx timed out";
          }
        } else {
          ctx.live = await nodeProbe(hosts);
          output = ctx.live.join("\n");
        }
        if (!ctx.live.length && target.origin) ctx.live = [target.origin];
        const liveCount = ctx.live.length;
        extra.liveCount = liveCount;
      } else if (stage === "nuclei") {
        if (!tools.nuclei) {
          status = "skipped";
          error = "nuclei not installed (user-local binary missing)";
        } else if (!tools.nucleiTemplates) {
          status = "skipped";
          error = "nuclei templates missing — run: nuclei -update-templates";
        } else if (!ctx.live.length) {
          status = "skipped";
          error = "no live hosts from previous stage";
        } else {
          const urls = ctx.live.slice(0, 5).map((l) => l.split(/\s|\[/)[0].replace(/\/$/, ""));
          const args = [`${PD_DIR}/nuclei`, "-silent", "-no-color", "-severity", "low,medium,high,critical", "-timeout", "5"];
          for (const u of urls) args.push("-u", u);
          const r = await wslRun(args, { timeout: 150000, maxBuffer: 4 * 1024 * 1024, register: reg });
          output = stripAnsi(r.out);
          if (!r.ok && !r.out.trim() && !r.killed) {
            status = "failed";
            error = r.err || `exit ${r.code}`;
          }
          if (r.killed) {
            status = "failed";
            error = "nuclei timed out (150s)";
          }
        }
      } else if (stage === "ffuf") {
        if (!tools.ffuf) {
          status = "skipped";
          error = "ffuf not installed";
        } else if (!ensureWordlist()) {
          status = "failed";
          error = "cannot write wordlist";
        } else {
          const base = (ctx.live[0] || target.origin || `http://${target.hostPort}`)
            .split(/\s|\[/)[0]
            .replace(/\/$/, "");
          const wslWl = winToWsl(WORDLIST_WIN);
          const r = await wslRun(
            [
              "ffuf",
              "-u",
              `${base}/FUZZ`,
              "-w",
              wslWl,
              "-mc",
              "200,204,301,302,401,403",
              "-t",
              "16",
              "-timeout",
              "5",
              "-of",
              "json",
              "-o",
              "/dev/stdout",
              "-s",
            ],
            { timeout: 180000, maxBuffer: 4 * 1024 * 1024, register: reg }
          );
          // ffuf json (results[]) — tolerate trailing noise
          let hits = [];
          const raw = String(r.out || "");
          const start = raw.indexOf("{");
          if (start >= 0) {
            try {
              const j = JSON.parse(raw.slice(start));
              hits = Array.isArray(j.results) ? j.results : [];
            } catch {}
          }
          extra.hits = hits.length;
          output = hits.length
            ? hits
                .map((h) => `${h.status} ${h.url}${h.length ? ` (${h.length}B)` : ""}`)
                .join("\n")
            : raw.split("\n").filter(Boolean).slice(0, 40).join("\n");
          if (!r.ok && !hits.length && r.killed) {
            status = "failed";
            error = "ffuf timed out";
          }
        }
      } else {
        status = "skipped";
        error = `unknown stage ${stage}`;
      }
    } catch (e) {
      status = "failed";
      error = String(e?.message || e).slice(0, 500);
    }
    clearReg();

    const payload = {
      status,
      ms: Date.now() - t0,
      output: stripAnsi(output).slice(0, 200000),
      error,
      summary: summarize(stage, output, extra),
    };
    results[stage] = payload;
    save("running", results);
    emit(stage, payload);
  }

  const anyDone = Object.values(results).some((r) => r.status === "done");
  const finalStatus = anyDone ? "done" : "failed";
  save(finalStatus, results);
  broadcastEvent({ type: "recon-run", id: runId, status: finalStatus, results, final: true, target: target.raw });
}

// ---------- routes ----------
export default async function registerReconRoutes(app) {
  db.exec(`CREATE TABLE IF NOT EXISTS recon_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    challenge_id INTEGER,
    target TEXT NOT NULL,
    stages TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'running',
    results TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const parseRow = (r) =>
    r
      ? {
          ...r,
          stages: JSON.parse(r.stages || "[]"),
          results: JSON.parse(r.results || "{}"),
        }
      : r;

  app.get("/api/recon/tools", async () => ({ tools: await detectReconTools() }));

  app.get("/api/recon/runs", async (req) => {
    const cid = Number(req.query.challengeId);
    const rows = Number.isFinite(cid) && cid > 0
      ? db.prepare("SELECT * FROM recon_runs WHERE challenge_id = ? ORDER BY id DESC LIMIT 20").all(cid)
      : db.prepare("SELECT * FROM recon_runs ORDER BY id DESC LIMIT 20").all();
    return rows.map(parseRow);
  });

  app.get("/api/recon/runs/:id", async (req, reply) => {
    const row = db.prepare("SELECT * FROM recon_runs WHERE id = ?").get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: "not found" });
    return parseRow(row);
  });

  app.post("/api/recon/runs", async (req, reply) => {
    const target = parseTarget(req.body?.target);
    if (!target) {
      return reply.code(400).send({ error: "invalid target — expected domain, IP, or http(s) URL" });
    }
    let stages = Array.isArray(req.body?.stages)
      ? req.body.stages.map(String).filter((s) => ALL_STAGES.includes(s))
      : [...ALL_STAGES];
    stages = [...new Set(stages)];
    if (!stages.length) return reply.code(400).send({ error: "no valid stages" });
    const cid = Number(req.body?.challengeId);
    const info = db
      .prepare(
        "INSERT INTO recon_runs (challenge_id, target, stages, status) VALUES (?, ?, ?, 'running')"
      )
      .run(Number.isFinite(cid) && cid > 0 ? cid : null, target.raw, JSON.stringify(stages));
    const id = Number(info.lastInsertRowid);
    broadcastEvent({ type: "recon-run", id, status: "running", started: true, target: target.raw, stages });
    setImmediate(() => {
      executeRun(id).catch((e) => {
        try {
          db.prepare("UPDATE recon_runs SET status = 'failed' WHERE id = ?").run(id);
          broadcastEvent({ type: "recon-run", id, status: "failed", error: String(e?.message || e) });
        } catch {}
      });
    });
    return parseRow(db.prepare("SELECT * FROM recon_runs WHERE id = ?").get(id));
  });

  app.post("/api/recon/runs/:id/stop", async (req, reply) => {
    const id = Number(req.params.id);
    const row = db.prepare("SELECT * FROM recon_runs WHERE id = ?").get(id);
    if (!row) return reply.code(404).send({ error: "not found" });
    if (row.status !== "running") return reply.code(400).send({ error: `not running (${row.status})` });
    db.prepare("UPDATE recon_runs SET status = 'stopped', updated_at = datetime('now') WHERE id = ?").run(id);
    const kill = activeChildren.get(id);
    if (kill) {
      try {
        kill();
      } catch {}
    }
    broadcastEvent({ type: "recon-run", id, status: "stopped", final: true });
    return parseRow(db.prepare("SELECT * FROM recon_runs WHERE id = ?").get(id));
  });
}
