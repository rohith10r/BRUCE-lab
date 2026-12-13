import { spawn, execFile } from "child_process";
import { existsSync } from "fs";
import db from "./db.js";

function run(cmd, args, { cwd, timeout = 120000 } = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { cwd, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err?.code ?? 0,
          stdout: stdout?.toString() || "",
          stderr: stderr?.toString() || "",
        });
      }
    );
  });
}

async function dockerStatus() {
  const res = await run("docker", ["version", "--format", "{{.Server.Version}}"], {
    timeout: 8000,
  });
  if (res.ok && res.stdout.trim()) {
    return { installed: true, running: true, version: res.stdout.trim() };
  }
  const ver = await run("docker", ["--version"], { timeout: 8000 });
  return {
    installed: ver.ok,
    running: false,
    version: ver.stdout.trim() || null,
    error: res.stderr.trim().split("\n")[0] || "daemon not reachable",
  };
}

export default function registerDockerRoutes(app) {
  app.get("/api/docker/status", async () => dockerStatus());

  // containers (optionally filtered by compose project label)
  app.get("/api/docker/containers", async () => {
    const res = await run("docker", [
      "ps",
      "-a",
      "--format",
      "{{json .}}",
    ]);
    if (!res.ok) return { error: res.stderr.trim() || "docker unavailable", containers: [] };
    const containers = res.stdout
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    return { containers };
  });

  // compose up/down for a challenge's infra directory
  app.post("/api/docker/compose", async (req, reply) => {
    const { path: dir, action = "up", detach = true } = req.body;
    if (!dir) return reply.code(400).send({ error: "path required" });
    if (!existsSync(dir)) {
      return reply.code(400).send({ error: `path not found: ${dir}` });
    }
    const args = ["compose"];
    if (action === "up") args.push("up");
    else if (action === "down") args.push("down");
    else if (action === "restart") args.push("restart");
    else return reply.code(400).send({ error: "invalid action" });
    if (action === "up" && detach) args.push("-d");

    const res = await run("docker", args, { cwd: dir, timeout: 180000 });
    return {
      ok: res.ok,
      action,
      output: (res.stdout + res.stderr).trim().slice(-8000),
    };
  });

  // logs of a container
  app.get("/api/docker/logs", async (req) => {
    const { id, tail = 100 } = req.query;
    if (!id) return { error: "id required" };
    // validate container id: short alphanumeric (Docker short IDs) or full 64-char hex
    if (!/^[a-f0-9]{12,64}$/i.test(String(id))) {
      return { error: "invalid container id format" };
    }
    const res = await run("docker", ["logs", "--tail", String(tail), id], {
      timeout: 10000,
    });
    return { ok: res.ok, logs: (res.stdout + res.stderr).slice(-20000) };
  });

  // bind a challenge to a compose dir
  app.put("/api/challenges/:id/docker", async (req) => {
    const { docker_path = "" } = req.body;
    db.prepare("UPDATE challenges SET infra = ? WHERE id = ?").run(
      docker_path,
      req.params.id
    );
    return { ok: true };
  });
}
