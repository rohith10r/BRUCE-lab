import pty from "node-pty";
import os from "os";
import db from "./db.js";
import { scanTermChunk, forgetTerm } from "./flags.js";
import { scrubEnv } from "./security.js";
import { kaliArgv, kaliShell } from "./lib/kali.js";
import { buildAllowlist, isAllowedHost, isAllowedOrigin } from "./security.js";

const isWin = os.platform() === "win32";

// crude line capture: accumulate printable input, log on Enter
const lineBuffers = new Map();
const escState = new Map(); // sessionId -> remaining bytes to skip in escape seq

function feedLine(sessionId, data) {
  let buf = lineBuffers.get(sessionId) || "";
  let esc = escState.get(sessionId) || 0;
  for (const ch of data) {
    const code = ch.charCodeAt(0);
    if (esc > 0) {
      // inside an escape sequence: consume until final byte (0x40–0x7E)
      if (code >= 0x40 && code <= 0x7e) esc = 0;
      else esc++;
      continue;
    }
    if (code === 27) {
      esc = 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      const cmd = buf.replace(/\s+$/, "");
      if (cmd.trim().length > 0 && cmd.length < 500) {
        try {
          const link = db
            .prepare("SELECT challenge_id FROM session_challenge WHERE session_id = ?")
            .get(sessionId);
          const info = db
            .prepare(
              "INSERT INTO timeline (session_id, challenge_id, command) VALUES (?, ?, ?)"
            )
            .run(sessionId, link?.challenge_id ?? null, cmd);
          // keep timeline bounded — prune every 100th insert
          if (info.lastInsertRowid % 100 === 0) {
            db.prepare(
              "DELETE FROM timeline WHERE id NOT IN (SELECT id FROM timeline ORDER BY id DESC LIMIT 20000)"
            ).run();
          }
        } catch {}
      }
      buf = "";
    } else if (code === 8 || code === 127) {
      buf = buf.slice(0, -1);
    } else if (code >= 32 && code < 127) {
      buf += ch;
    }
  }
  lineBuffers.set(sessionId, buf);
  escState.set(sessionId, esc);
}

function spawnShell() {
  const base = {
    name: "xterm-color",
    cols: 120,
    rows: 30,
    env: scrubEnv(process.env),
    // Workaround: ConPTY console-list agent crashes (AttachConsole failed)
    // when the server runs headless/backgrounded.
    useConpty: false,
  };

  if (isWin) {
    try {
      // Explicit interactive login shell — full Kali environment (tools, PATH, prompt)
      const [cmd, args] = kaliArgv(["bash", "-li"]);
      return pty.spawn(cmd, args, {
        ...base,
        cwd: "C:\\",
      });
    } catch {}
    try {
      return pty.spawn("powershell.exe", ["-NoLogo"], {
        ...base,
        cwd: os.homedir(),
      });
    } catch {}
    return pty.spawn("cmd.exe", [], { ...base, cwd: os.homedir() });
  }

  return pty.spawn(process.env.SHELL || "/bin/bash", ["-l"], {
    ...base,
    cwd: os.homedir(),
  });
}

export default function registerTerminalWS(app) {
  const sessions = new Map();

  app.get("/api/terminals", async () => {
    return [...sessions.keys()];
  });

  app.get("/ws/terminal", { websocket: true }, (socket, req) => {
    // Security: Host/Origin check for WebSocket
    const allow = buildAllowlist();
    if (!req.headers.host || !allow.hosts.has(String(req.headers.host).toLowerCase())) {
      socket.close(4003, "forbidden host");
      return;
    }
    const origin = req.headers.origin;
    if (origin && !allow.origins.has(String(origin).toLowerCase())) {
      socket.close(4003, "forbidden origin");
      return;
    }

    let term = null;
    const id = `term_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const send = (obj) => {
      try {
        socket.send(JSON.stringify(obj));
      } catch {}
    };

    socket.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      switch (msg.type) {
        case "spawn": {
          if (term) return;
          if (sessions.size >= 10) {
            send({
              type: "data",
              data: "\x1b[31m[bruce-lab] session limit reached (10) — close a tab first\x1b[0m\r\n",
            });
            send({ type: "exit", exitCode: -1 });
            return;
          }
          try {
            term = spawnShell();
          } catch (err) {
            send({
              type: "data",
              data: `\x1b[31m[bruce-lab] failed to spawn shell: ${err.message}\x1b[0m\r\n`,
            });
            send({ type: "exit", exitCode: -1 });
            return;
          }
          sessions.set(id, term);
          send({ type: "ready", id });

          term.onData((data) => {
            send({ type: "data", data });
            scanTermChunk(id, data);
          });
          term.onExit(({ exitCode }) => {
            sessions.delete(id);
            lineBuffers.delete(id);
            escState.delete(id);
            forgetTerm(id);
            send({ type: "exit", exitCode });
          });
          break;
        }
        case "input":
          if (term && typeof msg.data === "string") {
            feedLine(id, msg.data);
          }
          term?.write(msg.data);
          break;
        case "resize":
          if (term && msg.cols > 0 && msg.rows > 0) {
            const cols = Math.min(Math.max(20, msg.cols | 0), 500);
            const rows = Math.min(Math.max(5, msg.rows | 0), 200);
            term.resize(cols, rows);
          }
          break;
        case "kill":
          term?.kill();
          sessions.delete(id);
          lineBuffers.delete(id);
          escState.delete(id);
          break;
      }
    });

    socket.on("close", () => {
      term?.kill();
      sessions.delete(id);
      lineBuffers.delete(id);
      escState.delete(id);
    });
  });
}


