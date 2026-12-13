import db from "../db.js";
import { jarCookieHeader, absorbSetCookie } from "./proxy.js";
import { hunt } from "../flags.js";
import { softDelete } from "../trash.js";

function parseRow(row) {
  if (!row) return row;
  let requires = [];
  try {
    requires = row.requires ? JSON.parse(row.requires) : [];
  } catch {}
  return {
    ...row,
    tags: row.tags ? JSON.parse(row.tags) : [],
    steps: row.steps ? JSON.parse(row.steps) : undefined,
    tools: row.tools ? JSON.parse(row.tools) : undefined,
    requires,
  };
}

// Safe coercers — better-sqlite3 throws (500) on object/array binds
const S = (v, d = "") => {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return d;
};
const N = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

// SSRF guard: block cloud-metadata / link-local targets (private ranges stay
// allowed — CTF targets live there)
function badTarget(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    if (h === "metadata.google.internal" || h === "metadata.goog") return true;
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (m && Number(m[1]) === 169 && Number(m[2]) === 254) return true;
    return false;
  } catch {
    return true;
  }
}

export default async function routes(app) {
  app.get("/api/flags", async () => {
    const rows = db
      .prepare("SELECT * FROM flags WHERE deleted_at IS NULL ORDER BY created_at DESC")
      .all();
    return rows;
  });

  app.post("/api/flags", async (req, reply) => {
    const flag = S(req.body?.flag);
    if (!flag) return reply.code(400).send({ error: "flag required" });
    // dedupe: the auto-hunter may have vaulted this flag already (trashed
    // copies don't count — re-adding a deleted flag creates a fresh row)
    const dup = db
      .prepare("SELECT * FROM flags WHERE flag = ? AND deleted_at IS NULL")
      .get(flag);
    if (dup) return { ...dup, duplicate: true };
    const challenge = S(req.body?.challenge);
    const platform = S(req.body?.platform);
    const points = N(req.body?.points);
    const status = S(req.body?.status, "solved") || "solved";
    const info = db
      .prepare(
        "INSERT INTO flags (flag, challenge, platform, points, status) VALUES (?, ?, ?, ?, ?)"
      )
      .run(flag, challenge, platform, points, status);
    return db.prepare("SELECT * FROM flags WHERE id = ?").get(info.lastInsertRowid);
  });

  app.delete("/api/flags/:id", async (req) => {
    softDelete("flags", req.params.id);
    return { ok: true };
  });

  // HTTP repeater proxy (avoids browser CORS; used by HttpRepeater)
  app.post("/api/http/send", async (req, reply) => {
    const {
      url,
      method = "GET",
      headers = {},
      body = "",
      redirect = "follow",
      challenge_id,
    } = req.body || {};
    if (!url || !/^https?:\/\//i.test(url))
      return reply.code(400).send({ error: "absolute http(s) url required" });
    if (badTarget(url))
      return reply.code(400).send({ error: "target not allowed (metadata/link-local)" });
    const m = String(method).toUpperCase();
    // shared session jar with the Web proxy: attach cookies unless overridden
    const cid = Number(challenge_id);
    const useJar = Number.isFinite(cid) && cid > 0;
    const fwdHeaders = { ...headers };
    if (useJar) {
      const hasCookie = Object.keys(fwdHeaders).some(
        (k) => k.toLowerCase() === "cookie"
      );
      const jarC = jarCookieHeader(cid);
      if (jarC && !hasCookie) fwdHeaders.cookie = jarC;
    }
    try {
      const res = await fetch(url, {
        method: m,
        headers: fwdHeaders,
        body: m === "GET" || m === "HEAD" ? undefined : body,
        redirect: redirect === "manual" ? "manual" : "follow",
      });
      if (useJar && typeof res.headers.getSetCookie === "function") {
        absorbSetCookie(cid, res.headers.getSetCookie());
      }
      const text = await res.text();
      // flag auto-hunter: repeater responses are hand-crafted flag hunting
      try {
        hunt(`repeater ${m} ${url}`, text, {
          challengeId: Number.isFinite(cid) && cid > 0 ? cid : null,
        });
      } catch {}
      const hdrs = {};
      res.headers.forEach((v, k) => (hdrs[k] = v));
      return {
        status: res.status,
        statusText: res.statusText,
        headers: hdrs,
        body: text.slice(0, 50000),
        truncated: text.length > 50000,
        jar: useJar,
      };
    } catch (err) {
      return reply.code(502).send({ error: String(err.message || err) });
    }
  });

  // Fuzzer (Burp Intruder-lite): replace FUZZ marker in url/body/header values
  app.post("/api/http/fuzz", async (req, reply) => {
    const {
      url,
      method = "GET",
      headers = {},
      body = "",
      payloads = [],
      timeoutMs = 6000,
    } = req.body || {};
    if (!url || !/^https?:\/\//i.test(url))
      return reply.code(400).send({ error: "absolute http(s) url required" });
    if (badTarget(url))
      return reply.code(400).send({ error: "target not allowed (metadata/link-local)" });
    if (!Array.isArray(payloads) || !payloads.length)
      return reply.code(400).send({ error: "payloads required" });
    if (payloads.length > 300)
      return reply.code(400).send({ error: "max 300 payloads" });
    const m = String(method).toUpperCase();
    const timeout = Math.min(Number(timeoutMs) || 6000, 15000);
    const out = [];
    let idx = 0;
    async function worker() {
      while (idx < payloads.length) {
        const i = idx++;
        const p = String(payloads[i]);
        const t0 = Date.now();
        // raw insertion at the FUZZ position (Burp Intruder-style) — encode
        // payloads yourself if the position needs it
        const u = url.split("FUZZ").join(p);
        const h = {};
        for (const [k, v] of Object.entries(headers))
          h[k] = String(v).split("FUZZ").join(p);
        const b =
          m === "GET" || m === "HEAD"
            ? undefined
            : String(body).split("FUZZ").join(p);
        try {
          const ctl = new AbortController();
          const to = setTimeout(() => ctl.abort(), timeout);
          const res = await fetch(u, {
            method: m,
            headers: h,
            body: b,
            redirect: "manual",
            signal: ctl.signal,
          });
          clearTimeout(to);
          const text = await res.text();
          out.push({
            i,
            payload: p,
            status: res.status,
            length: text.length,
            timeMs: Date.now() - t0,
            location: res.headers.get("location") || "",
          });
        } catch (err) {
          out.push({
            i,
            payload: p,
            status: 0,
            length: 0,
            timeMs: Date.now() - t0,
            error: String(err.message || err),
          });
        }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker(), worker()]);
    out.sort((a, b) => a.i - b.i);
    return { results: out.map(({ i, ...r }) => r) };
  });

  app.get("/api/notes", async (req) => {
    const { challenge_id } = req.query;
    if (challenge_id) {
      return db
        .prepare(
          "SELECT * FROM notes WHERE challenge_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC"
        )
        .all(challenge_id);
    }
    return db
      .prepare("SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC")
      .all();
  });

  app.post("/api/notes", async (req, reply) => {
    // Number(null) === 0 — must not coerce null/"" to 0 (FK would fail)
    const rawCh = req.body?.challenge_id;
    const challenge_id =
      rawCh == null || rawCh === "" || !Number.isFinite(Number(rawCh)) || Number(rawCh) === 0
        ? null
        : Number(rawCh);
    if (challenge_id != null) {
      const exists = db
        .prepare("SELECT 1 FROM challenges WHERE id = ? AND deleted_at IS NULL")
        .get(challenge_id);
      if (!exists) return reply.code(400).send({ error: "unknown challenge_id" });
    }
    const title = S(req.body?.title).slice(0, 500);
    const body = S(req.body?.body).slice(0, 500000);
    const info = db
      .prepare("INSERT INTO notes (challenge_id, title, body) VALUES (?, ?, ?)")
      .run(challenge_id, title, body);
    return db.prepare("SELECT * FROM notes WHERE id = ?").get(info.lastInsertRowid);
  });

  app.put("/api/notes/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return reply.code(400).send({ error: "bad id" });
    const exists = db
      .prepare("SELECT id FROM notes WHERE id = ? AND deleted_at IS NULL")
      .get(id);
    if (!exists) return reply.code(404).send({ error: "note not found" });
    const title = req.body?.title !== undefined ? S(req.body.title).slice(0, 500) : null;
    const body = req.body?.body !== undefined ? S(req.body.body).slice(0, 500000) : null;
    db.prepare(
      "UPDATE notes SET title = COALESCE(?, title), body = COALESCE(?, body), updated_at = datetime('now') WHERE id = ?"
    ).run(title, body, id);
    return db.prepare("SELECT * FROM notes WHERE id = ?").get(id);
  });

  app.delete("/api/notes/:id", async (req) => {
    softDelete("notes", req.params.id);
    return { ok: true };
  });

  app.get("/api/challenges", async (req) => {
    const { mode, event_id } = req.query;
    let sql = `SELECT c.*,
      ((SELECT COUNT(*) FROM submissions s WHERE s.challenge_id = c.id AND s.correct = 0)
       + (SELECT COUNT(*) FROM attempts a WHERE a.challenge_id = c.id)) AS attempt_count
      FROM challenges c`;
    const args = [];
    const where = ["c.deleted_at IS NULL"];
    if (mode) {
      where.push("c.mode = ?");
      args.push(mode);
    }
    if (event_id) {
      where.push("c.event_id = ?");
      args.push(event_id);
    }
    sql += " WHERE " + where.join(" AND ");
    sql += " ORDER BY c.created_at DESC";
    return db.prepare(sql).all(...args).map(parseRow);
  });

  app.get("/api/challenges/:id", async (req, reply) => {
    const row = db
      .prepare(
        `SELECT c.*,
          ((SELECT COUNT(*) FROM submissions s WHERE s.challenge_id = c.id AND s.correct = 0)
           + (SELECT COUNT(*) FROM attempts a WHERE a.challenge_id = c.id)) AS attempt_count
          FROM challenges c WHERE c.id = ? AND c.deleted_at IS NULL`
      )
      .get(req.params.id);
    if (!row) return reply.code(404).send({ error: "not found" });
    return parseRow(row);
  });

  app.post("/api/challenges", async (req, reply) => {
    const mode = S(req.body?.mode, "practice") || "practice";
    const title = S(req.body?.title).slice(0, 300);
    if (!title) return reply.code(400).send({ error: "title required" });
    const platform = S(req.body?.platform).slice(0, 200);
    const category = S(req.body?.category).slice(0, 100);
    const points = N(req.body?.points);
    const status = S(req.body?.status, "open") || "open";
    const infra = S(req.body?.infra).slice(0, 2000);
    const url = S(req.body?.url).slice(0, 500);
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map((t) => S(t)).filter(Boolean).slice(0, 30)
      : [];
    const event_id = Number.isFinite(Number(req.body?.event_id))
      ? Number(req.body.event_id)
      : null;
    const official_flag = S(req.body?.official_flag);
    const description = S(req.body?.description).slice(0, 5000);
    const hints = Array.isArray(req.body?.hints) ? JSON.stringify(req.body.hints) : '[]';
    const flag_pattern = S(req.body?.flag_pattern).slice(0, 500);
    const requires = Array.isArray(req.body?.requires)
      ? req.body.requires.map((r) => Number(r)).filter((n) => Number.isFinite(n) && n > 0).slice(0, 20)
      : [];
    const crypto = await import("crypto");
    const hash = official_flag
      ? crypto.createHash("sha256").update(official_flag.trim()).digest("hex")
      : "";
    const info = db
      .prepare(
        `INSERT INTO challenges (mode, title, platform, category, points, status, infra, url, tags, event_id, official_flag_hash, description, hints, flag_pattern, requires)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(mode, title, platform, category, points, status, infra, url, JSON.stringify(tags), event_id, hash, description, hints, flag_pattern, JSON.stringify(requires));
    return parseRow(db.prepare("SELECT * FROM challenges WHERE id = ?").get(info.lastInsertRowid));
  });

  app.put("/api/challenges/:id", async (req) => {
    const { title, platform, category, points, status, infra, url, tags, burp_notes, description, hints, flag_pattern, requires } = req.body;
    const updates = [];
    const args = [];
    if (title !== undefined) { updates.push("title = ?"); args.push(title); }
    if (platform !== undefined) { updates.push("platform = ?"); args.push(platform); }
    if (category !== undefined) { updates.push("category = ?"); args.push(category); }
    if (points !== undefined) { updates.push("points = ?"); args.push(points); }
    if (status !== undefined) { updates.push("status = ?"); args.push(status); }
    if (infra !== undefined) { updates.push("infra = ?"); args.push(infra); }
    if (url !== undefined) { updates.push("url = ?"); args.push(url); }
    if (tags !== undefined) { updates.push("tags = ?"); args.push(JSON.stringify(tags)); }
    if (burp_notes !== undefined) { updates.push("burp_notes = ?"); args.push(burp_notes); }
    if (description !== undefined) { updates.push("description = ?"); args.push(description); }
    if (hints !== undefined) { updates.push("hints = ?"); args.push(Array.isArray(hints) ? JSON.stringify(hints) : hints); }
    if (flag_pattern !== undefined) { updates.push("flag_pattern = ?"); args.push(S(flag_pattern).slice(0, 500)); }
    if (requires !== undefined) {
      const ids = Array.isArray(requires)
        ? requires.map((r) => Number(r)).filter((n) => Number.isFinite(n) && n > 0).slice(0, 20)
        : [];
      updates.push("requires = ?"); args.push(JSON.stringify(ids));
    }
    // time tracker: clock starts on first active status, stops on solve
    if (status !== undefined) {
      const cur = db.prepare("SELECT status, started_at, solved_at FROM challenges WHERE id = ?").get(req.params.id);
      if (cur) {
        if (status === "solved" && !cur.solved_at) {
          updates.push("solved_at = COALESCE(solved_at, datetime('now'))");
          if (!cur.started_at) updates.push("started_at = COALESCE(started_at, datetime('now'))");
        } else if (status !== "open" && status !== "solved" && !cur.started_at) {
          updates.push("started_at = COALESCE(started_at, datetime('now'))");
        } else if (status !== "solved" && cur.solved_at) {
          updates.push("solved_at = NULL"); // reopened
        }
      }
    }
    if (!updates.length) return parseRow(db.prepare("SELECT * FROM challenges WHERE id = ?").get(req.params.id));
    args.push(req.params.id);
    db.prepare(`UPDATE challenges SET ${updates.join(", ")} WHERE id = ?`).run(...args);
    return parseRow(db.prepare("SELECT * FROM challenges WHERE id = ?").get(req.params.id));
  });

  app.delete("/api/challenges/:id", async (req) => {
    softDelete("challenges", req.params.id);
    return { ok: true };
  });

  app.post("/api/challenges/:id/verify", async (req) => {
    const { flag } = req.body;
    const row = db
      .prepare(
        "SELECT official_flag_hash, started_at, solved_at FROM challenges WHERE id = ? AND deleted_at IS NULL"
      )
      .get(req.params.id);
    if (!row?.official_flag_hash) return { correct: false, reason: "no official flag set" };
    const crypto = await import("crypto");
    const hash = crypto.createHash("sha256").update((flag || "").trim()).digest("hex");
    const correct = hash === row.official_flag_hash;
    db.prepare(
      "INSERT INTO submissions (challenge_id, flag, correct) VALUES (?, ?, ?)"
    ).run(req.params.id, flag, correct ? 1 : 0);
    // attempt log: wrong flags are recorded so the AI never repeats them
    if (!correct && flag && String(flag).trim()) {
      try {
        db.prepare(
          "INSERT INTO attempts (challenge_id, kind, value) VALUES (?, 'flag', ?)"
        ).run(req.params.id, String(flag).trim().slice(0, 500));
      } catch {}
    }
    // time tracker: first verify starts the clock; a solve stops it
    try {
      if (!row.started_at) {
        db.prepare("UPDATE challenges SET started_at = datetime('now') WHERE id = ?").run(req.params.id);
      }
      if (correct && !row.solved_at) {
        db.prepare("UPDATE challenges SET solved_at = datetime('now'), status = 'solved' WHERE id = ?").run(req.params.id);
      }
    } catch {}
    return { correct };
  });

  // ---- attempt log (wrong flags + failed payloads) ----
  app.get("/api/challenges/:id/attempts", async (req) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return [];
    return db
      .prepare(
        `SELECT 'flag' AS source, id, 'flag' AS kind, flag AS value, created_at
           FROM submissions WHERE challenge_id = ? AND correct = 0
         UNION ALL
         SELECT 'attempt', id, kind, value, created_at
           FROM attempts WHERE challenge_id = ?
         ORDER BY created_at DESC
         LIMIT 100`
      )
      .all(id, id);
  });

  app.post("/api/challenges/:id/attempts", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return reply.code(400).send({ error: "bad id" });
    const exists = db
      .prepare("SELECT started_at FROM challenges WHERE id = ? AND deleted_at IS NULL")
      .get(id);
    if (!exists) return reply.code(404).send({ error: "challenge not found" });
    const kind = req.body?.kind === "flag" ? "flag" : "payload";
    const value = S(req.body?.value).trim().slice(0, 2000);
    if (!value) return reply.code(400).send({ error: "value required" });
    const info = db.prepare("INSERT INTO attempts (challenge_id, kind, value) VALUES (?, ?, ?)").run(id, kind, value);
    // first failed attempt starts the clock
    if (!exists.started_at) {
      db.prepare("UPDATE challenges SET started_at = datetime('now') WHERE id = ?").run(id);
    }
    return db
      .prepare(
        "SELECT 'attempt' AS source, id, kind, value, created_at FROM attempts WHERE id = ?"
      )
      .get(info.lastInsertRowid);
  });

  app.delete("/api/attempts/:id", async (req) => {
    db.prepare("DELETE FROM attempts WHERE id = ?").run(Number(req.params.id));
    return { ok: true };
  });

  app.get("/api/events", async () => {
    return db.prepare("SELECT * FROM events ORDER BY created_at DESC").all();
  });

  app.post("/api/events", async (req) => {
    const { name, platform = "manual", url = "", starts_at = null, ends_at = null } = req.body;
    if (!name) return { error: "name required" };
    const info = db
      .prepare("INSERT INTO events (name, platform, url, starts_at, ends_at) VALUES (?, ?, ?, ?, ?)")
      .run(name, platform, url, starts_at, ends_at);
    return db.prepare("SELECT * FROM events WHERE id = ?").get(info.lastInsertRowid);
  });

  app.delete("/api/events/:id", async (req) => {
    db.prepare("DELETE FROM events WHERE id = ?").run(req.params.id);
    return { ok: true };
  });

  app.get("/api/solutions", async () => {
    return db
      .prepare("SELECT * FROM solutions WHERE deleted_at IS NULL ORDER BY created_at DESC")
      .all()
      .map(parseRow);
  });

  app.post("/api/solutions", async (req) => {
    const {
      challenge_id = null,
      title,
      platform = "",
      category = "",
      tags = [],
      infra = "",
      steps = [],
      tools = [],
      writeup = "",
    } = req.body;
    if (!title) return { error: "title required" };
    const info = db
      .prepare(
        `INSERT INTO solutions (challenge_id, title, platform, category, tags, infra, steps, tools, writeup)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        challenge_id,
        title,
        platform,
        category,
        JSON.stringify(tags),
        infra,
        JSON.stringify(steps),
        JSON.stringify(tools),
        writeup
      );
    return parseRow(
      db.prepare("SELECT * FROM solutions WHERE id = ?").get(info.lastInsertRowid)
    );
  });

  app.put("/api/solutions/:id", async (req) => {
    const { title, platform, category, tags, infra, steps, tools, writeup } = req.body;
    db.prepare(
      `UPDATE solutions SET
        title = COALESCE(?, title),
        platform = COALESCE(?, platform),
        category = COALESCE(?, category),
        tags = COALESCE(?, tags),
        infra = COALESCE(?, infra),
        steps = COALESCE(?, steps),
        tools = COALESCE(?, tools),
        writeup = COALESCE(?, writeup)
       WHERE id = ?`
    ).run(
      title ?? null,
      platform ?? null,
      category ?? null,
      tags ? JSON.stringify(tags) : null,
      infra ?? null,
      steps ? JSON.stringify(steps) : null,
      tools ? JSON.stringify(tools) : null,
      writeup ?? null,
      req.params.id
    );
    return parseRow(db.prepare("SELECT * FROM solutions WHERE id = ?").get(req.params.id));
  });

  app.delete("/api/solutions/:id", async (req) => {
    softDelete("solutions", req.params.id);
    return { ok: true };
  });

  app.get("/api/solutions/search", async (req) => {
    const { q = "", tags = "" } = req.query;
    const tagList = tags.split(",").map((t) => t.trim()).filter(Boolean);
    let rows = [];
    if (q) {
      const ftsQ = q
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => `"${t}"*`)
        .join(" OR ");
      try {
        rows = db
          .prepare(
            `SELECT s.*, bm25(solutions_fts) AS rank
             FROM solutions_fts JOIN solutions s ON s.id = solutions_fts.rowid
             WHERE solutions_fts MATCH ? AND s.deleted_at IS NULL ORDER BY rank LIMIT 20`
          )
          .all(ftsQ);
      } catch {
        rows = [];
      }
    } else {
      rows = db
        .prepare(
          "SELECT * FROM solutions WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 20"
        )
        .all();
    }
    if (tagList.length) {
      rows = rows.filter((r) => {
        const t = JSON.parse(r.tags || "[]");
        return tagList.every((tag) => t.includes(tag));
      });
    }
    return rows.map(parseRow);
  });

  app.post("/api/solutions/:id/embed", async (req) => {
    const { embedding } = req.body;
    db.prepare("UPDATE solutions SET embedding = ? WHERE id = ?").run(
      JSON.stringify(embedding),
      req.params.id
    );
    return { ok: true };
  });

  app.get("/api/automations", async () => {
    return db
      .prepare("SELECT * FROM automations ORDER BY created_at DESC")
      .all()
      .map(parseRow);
  });

  app.post("/api/automations", async (req) => {
    const { name, description = "", steps = [] } = req.body;
    if (!name) return { error: "name required" };
    const info = db
      .prepare("INSERT INTO automations (name, description, steps) VALUES (?, ?, ?)")
      .run(name, description, JSON.stringify(steps));
    return parseRow(db.prepare("SELECT * FROM automations WHERE id = ?").get(info.lastInsertRowid));
  });

  app.put("/api/automations/:id", async (req) => {
    const { name, description, steps } = req.body;
    db.prepare(
      `UPDATE automations SET
        name = COALESCE(?, name),
        description = COALESCE(?, description),
        steps = COALESCE(?, steps)
       WHERE id = ?`
    ).run(
      name ?? null,
      description ?? null,
      steps ? JSON.stringify(steps) : null,
      req.params.id
    );
    return parseRow(db.prepare("SELECT * FROM automations WHERE id = ?").get(req.params.id));
  });

  app.delete("/api/automations/:id", async (req) => {
    db.prepare("DELETE FROM automations WHERE id = ?").run(req.params.id);
    return { ok: true };
  });

  app.get("/api/submissions", async (req) => {
    const { challenge_id } = req.query;
    if (challenge_id) {
      return db
        .prepare("SELECT * FROM submissions WHERE challenge_id = ? ORDER BY created_at DESC")
        .all(challenge_id);
    }
    return db.prepare("SELECT * FROM submissions ORDER BY created_at DESC").all();
  });

  app.get("/api/timeline", async (req) => {
    const { session_id, limit = 200 } = req.query;
    if (session_id) {
      return db
        .prepare(
          "SELECT * FROM timeline WHERE session_id = ? ORDER BY id DESC LIMIT ?"
        )
        .all(session_id, Number(limit))
        .reverse();
    }
    return db
      .prepare(
        `SELECT t.*, c.title AS challenge_title
         FROM timeline t LEFT JOIN challenges c ON c.id = t.challenge_id AND c.deleted_at IS NULL
         ORDER BY t.id DESC LIMIT ?`
      )
      .all(Number(limit))
      .reverse();
  });

  app.delete("/api/timeline", async (req) => {
    const { session_id } = req.query;
    if (session_id) {
      db.prepare("DELETE FROM timeline WHERE session_id = ?").run(session_id);
    } else {
      db.prepare("DELETE FROM timeline").run();
    }
    return { ok: true };
  });

  // bind a terminal session's command log to a challenge (for writeup export)
  app.post("/api/timeline/link", async (req) => {
    const { session_id, challenge_id } = req.body;
    if (!session_id) return { error: "session_id required" };
    db.prepare(
      `INSERT INTO session_challenge (session_id, challenge_id) VALUES (?, ?)
       ON CONFLICT(session_id) DO UPDATE SET challenge_id = excluded.challenge_id`
    ).run(session_id, challenge_id ?? null);
    db.prepare("UPDATE timeline SET challenge_id = ? WHERE session_id = ?").run(
      challenge_id ?? null,
      session_id
    );
    return { ok: true };
  });

  // one-click: turn a session's command log into a Memory solution
  app.post("/api/timeline/save-memory", async (req) => {
    const {
      session_id,
      title,
      platform = "",
      category = "",
      tags = [],
      steps,
    } = req.body;
    const hasSteps = Array.isArray(steps) && steps.length > 0;
    if (!session_id && !hasSteps) return { error: "session_id required" };
    const rows = hasSteps
      ? steps.map((s) => ({ command: String(s) }))
      : db
          .prepare(
            "SELECT command FROM timeline WHERE session_id = ? ORDER BY id ASC"
          )
          .all(session_id);
    if (!rows.length) return { error: "no commands logged for this session" };
    const tools = rows
      .map((r) => r.command.trim().split(/\s+/)[0])
      .filter((t) => t && t !== "web")
      .filter((t, i, a) => a.indexOf(t) === i)
      .slice(0, 12);
    const info = db
      .prepare(
        `INSERT INTO solutions (title, platform, category, tags, steps, tools, writeup)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        title || `Session solve — ${new Date().toISOString().slice(0, 16)}`,
        platform,
        category,
        JSON.stringify(tags),
        JSON.stringify(rows.map((r) => r.command)),
        JSON.stringify(tools),
        ""
      );
    return parseRow(
      db.prepare("SELECT * FROM solutions WHERE id = ?").get(info.lastInsertRowid)
    );
  });

  app.get("/api/loot", async () => {
    return db
      .prepare("SELECT * FROM loot WHERE deleted_at IS NULL ORDER BY created_at DESC")
      .all();
  });

  app.post("/api/loot", async (req, reply) => {
    const { kind = "cred", label = "", value, source = "" } = req.body;
    if (!value) return reply.code(400).send({ error: "value required" });
    const info = db
      .prepare("INSERT INTO loot (kind, label, value, source) VALUES (?, ?, ?, ?)")
      .run(kind, label, value, source);
    return db.prepare("SELECT * FROM loot WHERE id = ?").get(info.lastInsertRowid);
  });

  app.delete("/api/loot/:id", async (req) => {
    softDelete("loot", req.params.id);
    return { ok: true };
  });

  app.get("/api/snippets", async () => {
    return db
      .prepare("SELECT * FROM snippets WHERE deleted_at IS NULL ORDER BY category, name")
      .all();
  });

  app.post("/api/snippets", async (req, reply) => {
    const { category = "general", name, body } = req.body;
    if (!name || !body)
      return reply.code(400).send({ error: "name and body required" });
    const info = db
      .prepare("INSERT INTO snippets (category, name, body) VALUES (?, ?, ?)")
      .run(category, name, body);
    return db.prepare("SELECT * FROM snippets WHERE id = ?").get(info.lastInsertRowid);
  });

  app.delete("/api/snippets/:id", async (req) => {
    softDelete("snippets", req.params.id);
    return { ok: true };
  });

  // Combined writeup export: challenge + notes + flags + memory + timeline → markdown
  app.get("/api/challenges/:id/export", async (req, reply) => {
    const c = db
      .prepare("SELECT * FROM challenges WHERE id = ? AND deleted_at IS NULL")
      .get(req.params.id);
    if (!c) return reply.code(404).send({ error: "not found" });

    const notes = db
      .prepare(
        "SELECT * FROM notes WHERE challenge_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC"
      )
      .all(c.id);
    const flags = db
      .prepare(
        "SELECT * FROM flags WHERE challenge = ? AND deleted_at IS NULL ORDER BY created_at DESC"
      )
      .all(c.title);
    const submissions = db
      .prepare(
        "SELECT * FROM submissions WHERE challenge_id = ? ORDER BY created_at DESC"
      )
      .all(c.id);
    const solutions = db
      .prepare(
        "SELECT * FROM solutions WHERE (challenge_id = ? OR title = ?) AND deleted_at IS NULL ORDER BY created_at DESC"
      )
      .all(c.id, c.title);
    const timeline = db
      .prepare(
        `SELECT t.* FROM timeline t
         WHERE t.challenge_id = ?
            OR t.session_id IN (SELECT session_id FROM session_challenge WHERE challenge_id = ?)
         ORDER BY t.id ASC`
      )
      .all(c.id, c.id);

    const L = [];
    L.push(`# ${c.title}`, "");
    const meta = [
      c.platform && `**Platform:** ${c.platform}`,
      c.category && `**Category:** ${c.category}`,
      c.points && `**Points:** ${c.points}`,
      `**Status:** ${c.status}`,
      c.created_at && `**Date:** ${c.created_at.slice(0, 10)}`,
    ].filter(Boolean);
    L.push(meta.join("  \n"), "");
    if (c.tags && JSON.parse(c.tags || "[]").length) {
      L.push(`**Tags:** ${JSON.parse(c.tags).map((t) => `\`${t}\``).join(" ")}`, "");
    }
    if (c.infra) L.push(`## Infrastructure\n\n\`\`\`\n${c.infra}\n\`\`\`\n`);
    if (c.burp_notes) L.push(`## Burp / Collaborator\n\n${c.burp_notes}\n`);

    if (flags.length) {
      L.push("## Flags", "");
      for (const f of flags) L.push(`- \`${f.flag}\` — ${f.status}${f.points ? ` (${f.points} pts)` : ""}`);
      L.push("");
    }
    if (submissions.length) {
      L.push("## Submissions", "");
      for (const s of submissions)
        L.push(`- \`${s.flag}\` → ${s.correct ? "✅ correct" : "❌ wrong"} (${s.created_at})`);
      L.push("");
    }
    if (notes.length) {
      L.push("## Notes", "");
      for (const n of notes) L.push(`### ${n.title || "Untitled"}\n\n${n.body || "*empty*"}\n`);
    }
    if (solutions.length) {
      for (const s of solutions) {
        L.push(`## Memory — ${s.title}`, "");
        let steps = [];
        try { steps = JSON.parse(s.steps || "[]"); } catch {}
        let tools = [];
        try { tools = JSON.parse(s.tools || "[]"); } catch {}
        if (tools.length) L.push(`**Tools:** ${tools.join(", ")}`, "");
        if (steps.length) {
          L.push("### Attack path");
          steps.forEach((st, i) => L.push(`${i + 1}. ${st}`));
          L.push("");
        }
        if (s.writeup) L.push(`### Writeup\n\n${s.writeup}\n`);
      }
    }
    if (timeline.length) {
      L.push("## Command timeline", "", "```bash");
      for (const t of timeline) L.push(t.command);
      L.push("```", "");
    }
    L.push("---", "*Exported from Bruce Lab*");

    reply.header("Content-Type", "text/markdown; charset=utf-8");
    reply.header(
      "Content-Disposition",
      `attachment; filename="${c.title.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase().slice(0, 60) || "writeup"}.md"`
    );
    return L.join("\n");
  });

  // ===== CUSTOM FLAG PATTERNS API =====
  app.get("/api/flag-patterns", async () => {
    return db.prepare("SELECT id, name, pattern, enabled, created_at FROM flag_patterns ORDER BY created_at DESC").all();
  });

  app.post("/api/flag-patterns", async (req, reply) => {
    const { name, pattern, enabled = 1 } = req.body;
    if (!name || !pattern) return reply.code(400).send({ error: "name and pattern required" });
    try {
      new RegExp(pattern);
    } catch (e) {
      return reply.code(400).send({ error: `invalid regex: ${e.message}` });
    }
    const info = db
      .prepare("INSERT INTO flag_patterns (name, pattern, enabled) VALUES (?, ?, ?)")
      .run(name, pattern, enabled ? 1 : 0);
    const row = db.prepare("SELECT * FROM flag_patterns WHERE id = ?").get(info.lastInsertRowid);
    // Reload patterns in flag hunter
    const { reloadCustomPatterns } = await import("../flags.js");
    reloadCustomPatterns();
    return row;
  });

  app.put("/api/flag-patterns/:id", async (req, reply) => {
    const id = Number(req.params.id);
    const { name, pattern, enabled } = req.body;
    const updates = [];
    const args = [];
    if (name !== undefined) {
      updates.push("name = ?");
      args.push(name);
    }
    if (pattern !== undefined) {
      try {
        new RegExp(pattern);
      } catch (e) {
        return reply.code(400).send({ error: `invalid regex: ${e.message}` });
      }
      updates.push("pattern = ?");
      args.push(pattern);
    }
    if (enabled !== undefined) {
      updates.push("enabled = ?");
      args.push(enabled ? 1 : 0);
    }
    if (!updates.length) return reply.code(400).send({ error: "no fields to update" });
    args.push(id);
    db.prepare(`UPDATE flag_patterns SET ${updates.join(", ")} WHERE id = ?`).run(...args);
    const { reloadCustomPatterns } = await import("../flags.js");
    reloadCustomPatterns();
    return db.prepare("SELECT * FROM flag_patterns WHERE id = ?").get(id);
  });

  app.delete("/api/flag-patterns/:id", async (req) => {
    db.prepare("DELETE FROM flag_patterns WHERE id = ?").run(req.params.id);
    const { reloadCustomPatterns } = await import("../flags.js");
    reloadCustomPatterns();
    return { ok: true };
  });

  // Test a pattern against sample text
  app.post("/api/flag-patterns/test", async (req) => {
    const { pattern, text } = req.body;
    if (!pattern || !text) return { error: "pattern and text required" };
    try {
      const regex = new RegExp(pattern, "gi");
      const matches = [];
      let m;
      regex.lastIndex = 0;
      while ((m = regex.exec(text)) !== null && matches.length < 20) {
        matches.push(m[0]);
      }
      return { matches };
    } catch (e) {
      return { error: e.message };
    }
  });
}

