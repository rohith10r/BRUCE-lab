// RAG Knowledge Reuse — FTS5-based search across all CTF data (no external API)
// Indexes: challenges, solutions, evidence, snippets, loot, flags, automations, machines, timeline
import db from "../db.js";
import { broadcastEvent } from "../flags.js";
import { SOFT_TABLES } from "../trash.js";

function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(ddl);
}

// FTS5 virtual tables for each source
const ftsTables = {
  challenges: {
    columns: "title, platform, category, infra, burp_notes",
    content: "challenges",
    contentRowid: "id",
    triggerCols: "title, platform, category, infra, burp_notes",
  },
  solutions: {
    columns: "title, platform, category, tags, infra, writeup",
    content: "solutions",
    contentRowid: "id",
    triggerCols: "title, platform, category, tags, infra, writeup",
  },
  evidence: {
    columns: "name, kind, analysis",
    content: "evidence",
    contentRowid: "id",
    triggerCols: "name, kind, analysis",
  },
  snippets: {
    columns: "category, name, body",
    content: "snippets",
    contentRowid: "id",
    triggerCols: "category, name, body",
  },
  loot: {
    columns: "kind, label, value, source",
    content: "loot",
    contentRowid: "id",
    triggerCols: "kind, label, value, source",
  },
  flags: {
    columns: "flag, challenge, platform",
    content: "flags",
    contentRowid: "id",
    triggerCols: "flag, challenge, platform",
  },
  automations: {
    columns: "name, description, steps",
    content: "automations",
    contentRowid: "id",
    triggerCols: "name, description, steps",
  },
  machines: {
    columns: "name, ip, os, notes",
    content: "machines",
    contentRowid: "id",
    triggerCols: "name, ip, os, notes",
  },
  timeline: {
    columns: "command, session_id",
    content: "timeline",
    contentRowid: "id",
    triggerCols: "command, session_id",
  },
};

// Create FTS5 tables and triggers
for (const [name, cfg] of Object.entries(ftsTables)) {
  db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS ${name}_fts USING fts5(
  ${cfg.columns},
  content=${cfg.content}, content_rowid=${cfg.contentRowid}
);
`);
  // AFTER INSERT trigger
  db.exec(`
CREATE TRIGGER IF NOT EXISTS ${name}_ai AFTER INSERT ON ${cfg.content} BEGIN
  INSERT INTO ${name}_fts(rowid, ${cfg.triggerCols})
  VALUES (new.id, ${cfg.triggerCols.split(", ").map((c) => "new." + c.trim()).join(", ")});
END;
`);
  // AFTER DELETE trigger
  db.exec(`
CREATE TRIGGER IF NOT EXISTS ${name}_ad AFTER DELETE ON ${cfg.content} BEGIN
  INSERT INTO ${name}_fts(${name}_fts, rowid, ${cfg.triggerCols})
  VALUES ('delete', old.id, ${cfg.triggerCols.split(", ").map((c) => "old." + c.trim()).join(", ")});
END;
`);
  // AFTER UPDATE trigger
  db.exec(`
CREATE TRIGGER IF NOT EXISTS ${name}_au AFTER UPDATE ON ${cfg.content} BEGIN
  INSERT INTO ${name}_fts(${name}_fts, rowid, ${cfg.triggerCols})
  VALUES ('delete', old.id, ${cfg.triggerCols.split(", ").map((c) => "old." + c.trim()).join(", ")});
  INSERT INTO ${name}_fts(rowid, ${cfg.triggerCols})
  VALUES (new.id, ${cfg.triggerCols.split(", ").map((c) => "new." + c.trim()).join(", ")});
END;
`);
}

// Rebuild FTS5 from scratch
function rebuildFts(table) {
  const cfg = ftsTables[table];
  if (!cfg) return false;
  db.exec(`INSERT INTO ${table}_fts(${table}_fts) VALUES('rebuild');`);
  return true;
}

// Extract searchable text from row
function extractText(table, row) {
  switch (table) {
    case "challenges": {
      const parts = [row.title, row.category, row.platform, row.infra, row.burp_notes];
      const sol = db.prepare("SELECT writeup FROM solutions WHERE challenge_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1").get(row.id);
      if (sol?.writeup) parts.push(sol.writeup);
      return parts.filter(Boolean).join(" ");
    }
    case "solutions":
      return [row.title, row.steps, row.tools, row.writeup, row.infra].filter(Boolean).join(" ");
    case "evidence": {
      let a = {};
      try { a = JSON.parse(row.analysis || "{}"); } catch {}
      return [row.name, row.kind, a.identifiers?.join?.(" "), a.strings?.slice?.(0, 50)?.join?.(" ")].filter(Boolean).join(" ");
    }
    case "snippets":
      return `${row.category} ${row.name} ${row.body}`;
    case "loot":
      return `${row.kind} ${row.label} ${row.value} ${row.source}`;
    case "flags":
      return `${row.flag} ${row.challenge} ${row.platform}`;
    case "automations":
      return `${row.name} ${row.description} ${row.steps}`;
    case "machines":
      return `${row.name} ${row.ip} ${row.os} ${row.notes}`;
    case "timeline":
      return row.command;
    default:
      return "";
  }
}

// Simple keyword ranking: count term occurrences + boost exact phrase
function rankResults(query, rows) {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 2)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return rows;
  return rows
    .map((r) => {
      const hay = (r.content || "").toLowerCase();
      let score = 0;
      for (const t of terms) {
        const re = new RegExp("\\b" + t + "\\b", "gi");
        const matches = (hay.match(re) || []).length;
        score += matches;
      }
      // boost if query appears as phrase
      if (hay.includes(query.toLowerCase())) score += 10;
      // recency boost (newer first)
      const age = r.created_at ? Date.now() - new Date(r.created_at).getTime() : 0;
      score += Math.max(0, 5 - age / (24 * 3600 * 1000)); // up to +5 for <1 day old
      return { ...r, score };
    })
    .sort((a, b) => b.score - a.score);
}

export default async function registerRagRoutes(app) {
  // Initial rebuild on startup (non-blocking)
  setImmediate(() => {
    for (const t of Object.keys(ftsTables)) rebuildFts(t);
  });

  app.get("/api/rag/status", async () => {
    const tables = {};
    for (const [name, cfg] of Object.entries(ftsTables)) {
      const total = db.prepare(`SELECT COUNT(*) as c FROM ${cfg.content}`).get().c;
      const ftsCount = db.prepare(`SELECT COUNT(*) as c FROM ${name}_fts`).get().c;
      tables[name] = { total, indexed: ftsCount, status: total === ftsCount ? "synced" : "syncing" };
    }
    return { tables, engine: "fts5" };
  });

  app.post("/api/rag/index", async (req, reply) => {
    const table = req.body?.table;
    if (table) {
      if (!ftsTables[table]) return reply.code(400).send({ error: "unknown table" });
      rebuildFts(table);
      const total = db.prepare(`SELECT COUNT(*) as c FROM ${ftsTables[table].content}`).get().c;
      const ftsCount = db.prepare(`SELECT COUNT(*) as c FROM ${table}_fts`).get().c;
      return { table, total, indexed: ftsCount };
    }
    for (const t of Object.keys(ftsTables)) rebuildFts(t);
    return await app.inject({ method: "GET", url: "/api/rag/status" }).then((r) => r.json());
  });

  // Keyword search across tables
  app.post("/api/rag/search", async (req, reply) => {
    const query = String(req.body?.query || "").slice(0, 500);
    const k = Math.min(Math.max(Number(req.body?.k) || 10, 1), 50);
    const tables = Array.isArray(req.body?.tables) ? req.body.tables : Object.keys(ftsTables);
    if (!query.trim()) return reply.code(400).send({ error: "empty query" });

    const results = [];
    for (const table of tables) {
      const cfg = ftsTables[table];
      if (!cfg) continue;
      const ftsName = `${table}_fts`;
      // soft-deleted rows stay in the external-content index but must not
      // surface in results (purge issues a real DELETE → _ad trigger)
      const delFilter = SOFT_TABLES.includes(table)
        ? ` AND ${cfg.content}.deleted_at IS NULL`
        : "";
      // FTS5 match query: escape special chars, use OR for multiple terms
      const terms = query.split(/\s+/).filter((t) => t.length > 1);
      const matchQuery = terms.map((t) => `"${t.replace(/"/g, '""')}"*`).join(" OR ");
      try {
        const rows = db.prepare(
          `SELECT ${cfg.content}.*, ${ftsName}.rank FROM ${cfg.content}
           JOIN ${ftsName} ON ${cfg.content}.id = ${ftsName}.rowid
           WHERE ${ftsName} MATCH ?${delFilter}
           ORDER BY ${ftsName}.rank LIMIT ?`
        ).all(matchQuery, k);
        for (const r of rows) {
          results.push({
            source_table: table,
            source_id: r.id,
            content: extractText(table, r),
            metadata: { title: r.title || r.name || r.kind || "", table },
            rank: r.rank,
            created_at: r.created_at,
          });
        }
      } catch (e) {
        // fallback: LIKE search if FTS5 match syntax fails
        const like = `%${query}%`;
        const rows = db.prepare(
          `SELECT * FROM ${cfg.content} WHERE ${cfg.columns.split(", ")[0]} LIKE ?${delFilter} LIMIT ?`
        ).all(like, k);
        for (const r of rows) {
          results.push({
            source_table: table,
            source_id: r.id,
            content: extractText(table, r),
            metadata: { title: r.title || r.name || r.kind || "", table },
            rank: 0,
            created_at: r.created_at,
          });
        }
      }
    }

    const ranked = rankResults(query, results).slice(0, k);
    return { query, results: ranked, engine: "fts5" };
  });

  // Convenience: get RAG context for a challenge (search with challenge's terms)
  app.get("/api/rag/context/:challengeId", async (req, reply) => {
    const cid = Number(req.params.challengeId);
    if (!cid) return reply.code(400).send({ error: "invalid challengeId" });
    const c = db
      .prepare("SELECT * FROM challenges WHERE id = ? AND deleted_at IS NULL")
      .get(cid);
    if (!c) return reply.code(404).send({ error: "challenge not found" });

    // Build query from challenge
    const query = `${c.title} ${c.category} ${c.infra}`.slice(0, 500);
    const terms = query.split(/\s+/).filter((t) => t.length > 1);
    const matchQuery = terms.map((t) => `"${t.replace(/"/g, '""')}"*`).join(" OR ");

    const results = [];
    for (const [table, cfg] of Object.entries(ftsTables)) {
      const ftsName = `${table}_fts`;
      const delFilter = SOFT_TABLES.includes(table)
        ? ` AND ${cfg.content}.deleted_at IS NULL`
        : "";
      try {
        const rows = db.prepare(
          `SELECT ${cfg.content}.*, ${ftsName}.rank FROM ${cfg.content}
           JOIN ${ftsName} ON ${cfg.content}.id = ${ftsName}.rowid
           WHERE ${ftsName} MATCH ?${delFilter}
           ORDER BY ${ftsName}.rank LIMIT 12`
        ).all(matchQuery);
        for (const r of rows) {
          results.push({
            source_table: table,
            source_id: r.id,
            content: extractText(table, r),
            metadata: { title: r.title || r.name || r.kind || "", table },
            rank: r.rank,
            created_at: r.created_at,
          });
        }
      } catch {}
    }

    const ranked = rankResults(query, results).slice(0, 12);
    return { challenge: c, context: ranked };
  });

  // Re-index a specific row (call after INSERT/UPDATE)
  app.post("/api/rag/refresh/:table/:id", async (req, reply) => {
    const table = req.params.table;
    const id = Number(req.params.id);
    if (!ftsTables[table]) return reply.code(404).send({ error: "unknown table" });
    const row = db.prepare(`SELECT * FROM ${ftsTables[table].content} WHERE id = ?`).get(id);
    if (!row) return reply.code(404).send({ error: "not found" });
    rebuildFts(table); // simple full rebuild for now
    return { ok: true, table, id };
  });
}