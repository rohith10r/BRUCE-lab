// Trash — soft delete for the 7 trashable tables + restore/purge API.
// DELETE routes call softDelete(); lists/searches filter deleted_at IS NULL.
// FTS5 (external content) keeps indexing trashed rows — queries exclude them
// via search-time filters; purge issues a real DELETE so the _ad trigger
// removes the row from the index.
import db from "./db.js";
import { unlinkSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { backupNow } from "./backup.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EVIDENCE_DIR = join(__dirname, "..", "..", "..", "data", "evidence");

export const SOFT_TABLES = [
  "challenges",
  "evidence",
  "flags",
  "loot",
  "notes",
  "solutions",
  "snippets",
];

export function isSoftTable(table) {
  return SOFT_TABLES.includes(table);
}

// soft-delete a row; returns better-sqlite3 RunResult ({ changes, ... })
export function softDelete(table, id) {
  if (!isSoftTable(table)) return { changes: 0 };
  return db
    .prepare(
      `UPDATE ${table} SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL`
    )
    .run(id);
}

export default async function registerTrashRoutes(app) {
  // everything currently in the trash, grouped by table
  app.get("/api/trash", async () => {
    const out = {};
    for (const t of SOFT_TABLES) {
      out[t] = db
        .prepare(
          `SELECT * FROM ${t} WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
        )
        .all();
    }
    return out;
  });

  app.post("/api/trash/:table/:id/restore", async (req, reply) => {
    const { table, id } = req.params;
    if (!isSoftTable(table))
      return reply.code(400).send({ error: "unknown table" });
    const info = db
      .prepare(
        `UPDATE ${table} SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL`
      )
      .run(id);
    if (!info.changes) return reply.code(404).send({ error: "not in trash" });
    return { ok: true, table, id: Number(id) };
  });

  app.post("/api/trash/:table/:id/purge", async (req, reply) => {
    const { table, id } = req.params;
    if (!isSoftTable(table))
      return reply.code(400).send({ error: "unknown table" });
    const row = db
      .prepare(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`)
      .get(id);
    if (!row) return reply.code(404).send({ error: "not in trash" });
    // auto-backup before the only irreversible operation — abort purge if
    // the snapshot fails (never lose data without a backup)
    try {
      backupNow();
    } catch (err) {
      return reply
        .code(500)
        .send({ error: `backup failed, purge aborted: ${err.message}` });
    }
    // evidence: the stored file survives soft delete; only purge removes it
    if (table === "evidence" && row.stored) {
      try {
        unlinkSync(join(EVIDENCE_DIR, row.stored));
      } catch {}
    }
    // hard DELETE → FTS _ad trigger drops it from the index
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    return { ok: true, table, id: Number(id) };
  });
}
