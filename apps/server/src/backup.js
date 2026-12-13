// Backup — VACUUM INTO export + auto-backup before trash purge.
// Files land in data/backups/, newest 10 kept (pruned after each backup).
import db from "./db.js";
import { mkdirSync, readdirSync, statSync, unlinkSync, createReadStream } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BACKUP_DIR = join(__dirname, "..", "..", "..", "data", "backups");
mkdirSync(BACKUP_DIR, { recursive: true });

const KEEP = 10;

function prune() {
  try {
    const files = readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith(".db"))
      .map((f) => ({ f, mtime: statSync(join(BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const { f } of files.slice(KEEP)) {
      try {
        unlinkSync(join(BACKUP_DIR, f));
      } catch {}
    }
  } catch {}
}

// fresh consistent copy of the live DB (safe while WAL is active)
export function backupNow() {
  const ts = new Date()
    .toISOString()
    .replace(/[-:T.]/g, "")
    .slice(0, 17); // YYYYMMDDHHMMSSmmm — unique under rapid successive backups
  const name = `bruce-lab-backup-${ts}.db`;
  const path = join(BACKUP_DIR, name);
  db.prepare("VACUUM INTO ?").run(path);
  prune();
  const { size } = statSync(path);
  return { name, path, size };
}

export default async function registerBackupRoutes(app) {
  // downloadable snapshot — also becomes the newest file in data/backups/
  app.get("/api/backup/export", async (req, reply) => {
    let snap;
    try {
      snap = backupNow();
    } catch (err) {
      return reply.code(500).send({ error: `backup failed: ${err.message}` });
    }
    reply.header("Content-Type", "application/octet-stream");
    reply.header("Content-Length", String(snap.size));
    reply.header(
      "Content-Disposition",
      `attachment; filename="${snap.name}"`
    );
    return reply.send(createReadStream(snap.path));
  });

  app.get("/api/backup/list", async () => {
    let files = [];
    try {
      files = readdirSync(BACKUP_DIR)
        .filter((f) => f.endsWith(".db"))
        .map((f) => {
          const st = statSync(join(BACKUP_DIR, f));
          return { name: f, size: st.size, mtime: st.mtime.toISOString() };
        })
        .sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
    } catch {}
    return { files, dir: "data/backups", keep: KEEP };
  });
}

