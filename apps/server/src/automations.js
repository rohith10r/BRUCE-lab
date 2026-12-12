// Automations executor — runs saved playbooks step-by-step with variable
// substitution, live /ws/events progress, flag hunting on output, and
// timeline capture. Steps execute sequentially (Kali WSL bash by default,
// PowerShell with shell:"win"); a failed step aborts the remaining ones.
// Pattern mirrors routes/recon.js: own runs table, executeRun loop,
// activeChildren kill registry, broadcastEvent progress.
import db from "./db.js";
import { broadcastEvent, hunt } from "./flags.js";
import { spawn } from "child_process";

const activeChildren = new Map(); // runId → kill()
const STEP_TIMEOUT_MS = 120000;
const OUTPUT_CAP = 256 * 1024;

const S = (v, d = "") => (typeof v === "string" ? v : d);

// ---------- shell exec (args array — no double shell interpolation) ----------
function runShell(cmd, { shell = "kali", timeout = STEP_TIMEOUT_MS, register = null } = {}) {
  return new Promise((resolve) => {
    const argv =
      shell === "win"
        ? ["powershell.exe", "-NoLogo", "-NoProfile", "-Command", cmd]
        : ["wsl.exe", "-d", "kali-linux", "--", "bash", "-lc", cmd];
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      resolve({ ok: false, out: "", err: String(err.message || err), code: -1, timeout: false });
      return;
    }
    if (register) {
      try {
        register(() => {
          try {
            child.kill();
          } catch {}
        });
      } catch {}
    }
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {}
    }, timeout);
    child.stdout.on("data", (d) => {
      if (out.length < OUTPUT_CAP) out += d.toString().slice(0, OUTPUT_CAP - out.length);
    });
    child.stderr.on("data", (d) => {
      if (err.length < 4000) err += d.toString().slice(0, 4000 - err.length);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, out, err: String(e.message || e), code: -1, timeout: timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, out, err, code, timeout: timedOut });
    });
    try {
      child.stdin?.end();
    } catch {}
  });
}

// ---------- variables ----------
const VAR_RE = /\{\{(\w+)\}\}/g;

function substitute(text, vars) {
  return String(text).replace(VAR_RE, (m, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m
  );
}

function findUnresolved(text) {
  const left = [];
  for (const m of String(text).matchAll(VAR_RE)) {
    if (!left.includes(m[1])) left.push(m[1]);
  }
  return left;
}

// ---------- run lifecycle ----------
async function executeRun(runId) {
  const get = () => db.prepare("SELECT * FROM automation_runs WHERE id = ?").get(runId);
  let row = get();
  if (!row || row.status !== "running") return;

  const automationId = row.automation_id;
  const steps = JSON.parse(row.steps || "[]");
  const vars = JSON.parse(row.vars || "{}");
  const shell = row.shell === "win" ? "win" : "kali";
  const challengeId = row.challenge_id ?? null;
  const results = [];

  const emit = (payload) =>
    broadcastEvent({
      type: "automation-run",
      id: runId,
      automationId,
      ...payload,
    });

  const saveResults = () => {
    try {
      db.prepare(
        "UPDATE automation_runs SET results = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(JSON.stringify(results), runId);
    } catch {}
  };

  const finish = (status, error = null) => {
    try {
      db.prepare(
        "UPDATE automation_runs SET status = ?, error = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(status, error, runId);
    } catch {}
    // WS stays light: summaries only — clients fetch /runs/:id for outputs
    emit({
      status,
      final: true,
      error,
      results: results.map(({ output, ...rest }) => rest),
    });
  };

  for (let i = 0; i < steps.length; i++) {
    row = get();
    if (!row || row.status !== "running") {
      finish(row?.status === "stopped" ? "stopped" : row?.status || "stopped");
      return;
    }

    const cmd = substitute(steps[i], vars);
    const left = findUnresolved(cmd);
    if (left.length) {
      finish("failed", `unresolved variable(s) ${left.map((v) => `{{${v}}}`).join(", ")} in step ${i + 1}`);
      return;
    }

    // mark the in-flight step so a reload can reconstruct "running" state
    try {
      db.prepare(
        "UPDATE automation_runs SET current_step = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(i, runId);
    } catch {}
    emit({ status: "running", step: i, stepCount: steps.length, event: "step-start" });

    const t0 = Date.now();
    const r = await runShell(cmd, {
      shell,
      register: (fn) => activeChildren.set(runId, fn),
    });
    activeChildren.delete(runId);
    const duration = Date.now() - t0;

    row = get();
    const stopped = !row || row.status === "stopped";
    const stepStatus = stopped ? "stopped" : r.timeout ? "failed" : r.ok ? "done" : "failed";
    const stepError = r.timeout
      ? "timeout"
      : r.ok
        ? null
        : r.err || `exit ${r.code}`;
    const result = {
      index: i,
      cmd,
      status: stepStatus,
      output: r.out || "",
      error: stepError,
      duration_ms: duration,
    };
    results.push(result);
    saveResults();

    // auto-vault flags found in step output (same hunter as terminal/evidence)
    if (result.output) {
      try {
        hunt("automation", result.output, { challengeId });
      } catch {}
    }
    // every executed command lands in the timeline (writeup + AI + FTS);
    // session_id is NOT NULL — sentinel marks automation-origin commands
    try {
      db.prepare(
        "INSERT INTO timeline (session_id, challenge_id, command) VALUES (?, ?, ?)"
      ).run(`automation:${runId}`, challengeId, cmd);
    } catch {}

    emit({
      status: stopped ? "stopped" : "running",
      step: i,
      event: "step-end",
      stepResult: {
        index: i,
        status: stepStatus,
        duration_ms: duration,
        error: stepError,
      },
    });

    if (stopped) {
      finish("stopped");
      return;
    }
    if (stepStatus === "failed") {
      finish("failed", `step ${i + 1} failed${stepError ? `: ${stepError}` : ""}`);
      return;
    }
  }

  finish("done");
}

export default async function registerAutomationsRoutes(app) {
  db.exec(`CREATE TABLE IF NOT EXISTS automation_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    automation_id INTEGER NOT NULL,
    challenge_id INTEGER,
    target TEXT,
    shell TEXT NOT NULL DEFAULT 'kali',
    vars TEXT NOT NULL DEFAULT '{}',
    steps TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'running',
    current_step INTEGER NOT NULL DEFAULT 0,
    results TEXT NOT NULL DEFAULT '[]',
    error TEXT,
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const parseRun = (r, { withOutput = true } = {}) => {
    if (!r) return r;
    const results = JSON.parse(r.results || "[]");
    return {
      ...r,
      vars: JSON.parse(r.vars || "{}"),
      steps: JSON.parse(r.steps || "[]"),
      results: withOutput
        ? results
        : results.map(({ output, ...rest }) => rest),
    };
  };

  const getAutomation = (id) =>
    db.prepare("SELECT * FROM automations WHERE id = ?").get(Number(id));

  // run detail — full step outputs
  app.get("/api/automations/runs/:id", async (req, reply) => {
    const row = db
      .prepare("SELECT * FROM automation_runs WHERE id = ?")
      .get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: "not found" });
    return parseRun(row);
  });

  // run history for one automation — summaries only (no outputs)
  app.get("/api/automations/:id/runs", async (req) => {
    const rows = db
      .prepare(
        "SELECT * FROM automation_runs WHERE automation_id = ? ORDER BY id DESC LIMIT 20"
      )
      .all(Number(req.params.id));
    return rows.map((r) => parseRun(r, { withOutput: false }));
  });

  // start a run
  app.post("/api/automations/:id/run", async (req, reply) => {
    const automation = getAutomation(req.params.id);
    if (!automation) return reply.code(404).send({ error: "automation not found" });

    const steps = JSON.parse(automation.steps || "[]").filter(
      (s) => typeof s === "string" && s.trim()
    );
    if (!steps.length) return reply.code(400).send({ error: "automation has no steps" });

    const target = S(req.body?.target).trim().slice(0, 300);
    const shell = req.body?.shell === "win" ? "win" : "kali";
    const cid = Number(req.body?.challengeId);
    const challengeId = Number.isFinite(cid) && cid > 0 ? cid : null;
    const rawVars = req.body?.vars && typeof req.body.vars === "object" ? req.body.vars : {};
    const vars = {};
    for (const [k, v] of Object.entries(rawVars)) {
      if (/^\w+$/.test(k)) vars[k] = String(v).slice(0, 500);
    }
    if (target) vars.TARGET = target;

    // fail fast: never execute a literal {{VAR}}
    for (let i = 0; i < steps.length; i++) {
      const left = findUnresolved(substitute(steps[i], vars));
      if (left.length) {
        return reply.code(400).send({
          error: `unresolved variable(s) ${left.map((v) => `{{${v}}}`).join(", ")} in step ${i + 1} — provide it in vars or as target`,
        });
      }
    }

    const running = db
      .prepare(
        "SELECT id FROM automation_runs WHERE automation_id = ? AND status = 'running'"
      )
      .get(automation.id);
    if (running) {
      return reply.code(409).send({ error: `run ${running.id} already in progress` });
    }

    const info = db
      .prepare(
        `INSERT INTO automation_runs
           (automation_id, challenge_id, target, shell, vars, steps, status, current_step)
         VALUES (?, ?, ?, ?, ?, ?, 'running', 0)`
      )
      .run(
        automation.id,
        challengeId,
        target || null,
        shell,
        JSON.stringify(vars),
        JSON.stringify(steps)
      );
    const id = Number(info.lastInsertRowid);
    broadcastEvent({
      type: "automation-run",
      id,
      automationId: automation.id,
      status: "running",
      event: "run-start",
      stepCount: steps.length,
      target: target || null,
      shell,
    });
    setImmediate(() => {
      executeRun(id).catch((e) => {
        try {
          db.prepare(
            "UPDATE automation_runs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?"
          ).run(String(e?.message || e), id);
          broadcastEvent({
            type: "automation-run",
            id,
            automationId: automation.id,
            status: "failed",
            final: true,
            error: String(e?.message || e),
          });
        } catch {}
      });
    });
    return parseRun(
      db.prepare("SELECT * FROM automation_runs WHERE id = ?").get(id)
    );
  });

  // stop a running run
  app.post("/api/automations/runs/:id/stop", async (req, reply) => {
    const id = Number(req.params.id);
    const row = db.prepare("SELECT * FROM automation_runs WHERE id = ?").get(id);
    if (!row) return reply.code(404).send({ error: "not found" });
    if (row.status !== "running") {
      return reply.code(400).send({ error: `not running (${row.status})` });
    }
    db.prepare(
      "UPDATE automation_runs SET status = 'stopped', updated_at = datetime('now') WHERE id = ?"
    ).run(id);
    const kill = activeChildren.get(id);
    if (kill) {
      try {
        kill();
      } catch {}
    }
    broadcastEvent({
      type: "automation-run",
      id,
      automationId: row.automation_id,
      status: "stopped",
      final: true,
    });
    return parseRun(db.prepare("SELECT * FROM automation_runs WHERE id = ?").get(id));
  });
}
