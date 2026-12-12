import db from "./db.js";
import { hunt } from "./flags.js";

db.exec(`
CREATE TABLE IF NOT EXISTS scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  challenge_id INTEGER,
  name TEXT DEFAULT '',
  raw TEXT NOT NULL,
  ports TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (challenge_id) REFERENCES challenges(id) ON DELETE SET NULL
);
`);

// parse common nmap output formats into a sorted port list
export function parsePorts(raw) {
  const found = new Map(); // key -> display string
  const re = /(\d{1,5})\/(tcp|udp)\s+(open\S*)\s*(\S+)?/gi;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const key = `${m[1]}/${m[2]}`;
    const svc = m[4] ? ` ${m[4]}` : "";
    if (!found.has(key)) {
      found.set(key, `${key} ${m[3]}${svc}`);
    }
  }
  return [...found.values()].sort(
    (a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b)
  );
}

export function diffPorts(prev, curr) {
  const p = new Set(prev);
  const c = new Set(curr);
  return {
    added: [...c].filter((x) => !p.has(x)),
    removed: [...p].filter((x) => !c.has(x)),
    same: [...c].filter((x) => p.has(x)),
  };
}

// corrupt rows must not 500 the whole list
function safePorts(s) {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export default function registerScanRoutes(app) {
  app.post("/api/scans", async (req, reply) => {
    const challenge_id = Number.isFinite(Number(req.body?.challenge_id))
      ? Number(req.body.challenge_id)
      : null;
    const name = typeof req.body?.name === "string" ? req.body.name.slice(0, 200) : "";
    const raw = typeof req.body?.raw === "string" ? req.body.raw : "";
    if (!raw.trim()) return reply.code(400).send({ error: "raw required" });
    const ports = parsePorts(raw);
    const info = db
      .prepare(
        "INSERT INTO scans (challenge_id, name, raw, ports) VALUES (?, ?, ?, ?)"
      )
      .run(challenge_id, name, raw, JSON.stringify(ports));
    // flag auto-hunter: scan output (nmap scripts, nuclei, ffuf…)
    try {
      hunt(`scan ${name || "unnamed"}`, raw, { challengeId: challenge_id });
    } catch {}
    const row = db.prepare("SELECT * FROM scans WHERE id = ?").get(info.lastInsertRowid);
    return { ...row, ports };
  });

  app.get("/api/scans", async (req) => {
    const { challenge_id } = req.query;
    if (challenge_id) {
      return db
        .prepare(
          "SELECT id, challenge_id, name, ports, created_at FROM scans WHERE challenge_id = ? ORDER BY id DESC"
        )
        .all(challenge_id)
        .map((r) => ({ ...r, ports: safePorts(r.ports) }));
    }
    return db
      .prepare(
        "SELECT id, challenge_id, name, ports, created_at FROM scans ORDER BY id DESC LIMIT 100"
      )
      .all()
      .map((r) => ({ ...r, ports: safePorts(r.ports) }));
  });

  app.get("/api/scans/:id", async (req) => {
    const row = db.prepare("SELECT * FROM scans WHERE id = ?").get(req.params.id);
    if (!row) return { error: "not found" };
    return { ...row, ports: safePorts(row.ports) };
  });

  // diff latest two scans of a challenge (or explicit ids)
  app.get("/api/scans/diff", async (req) => {
    const { challenge_id, base, head } = req.query;
    let a, b;
    if (base && head) {
      a = db.prepare("SELECT * FROM scans WHERE id = ?").get(base);
      b = db.prepare("SELECT * FROM scans WHERE id = ?").get(head);
    } else if (challenge_id) {
      const rows = db
        .prepare(
          "SELECT * FROM scans WHERE challenge_id = ? ORDER BY id DESC LIMIT 2"
        )
        .all(challenge_id);
      b = rows[0];
      a = rows[1];
    } else {
      return { error: "challenge_id or base+head required" };
    }
    if (!a || !b) return { error: "need two scans to diff" };
    const pa = safePorts(a.ports);
    const pb = safePorts(b.ports);
    return {
      base: { id: a.id, name: a.name, created_at: a.created_at, ports: pa },
      head: { id: b.id, name: b.name, created_at: b.created_at, ports: pb },
      diff: diffPorts(pa, pb),
    };
  });

  app.delete("/api/scans/:id", async (req) => {
    db.prepare("DELETE FROM scans WHERE id = ?").run(req.params.id);
    return { ok: true };
  });
}
