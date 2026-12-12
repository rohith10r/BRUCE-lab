// Flag auto-hunter: scans everything the hub sees — proxy responses, terminal
// output, evidence files, scan results, repeater responses, AI tool results —
// for flag patterns. New hits are vaulted instantly, broadcast to the UI over
// /ws/events, and auto-verified against every challenge's official flag hash
// (correct → submission row + status solved + client notified).
import crypto from "crypto";
import db from "./db.js";

// ===== EXTENSIBLE FLAG PATTERN SYSTEM =====
// Load custom patterns from DB (table: flag_patterns) on startup
let customPatterns = [];

function loadCustomPatterns() {
  try {
    const rows = db.prepare("SELECT pattern, name, enabled FROM flag_patterns WHERE enabled = 1").all();
    customPatterns = rows.map(r => ({
      name: r.name,
      regex: new RegExp(r.pattern, "gi"),
    }));
  } catch {
    customPatterns = [];
  }
}
loadCustomPatterns();

// Built-in NAMED patterns (default CTF formats)
const BUILTIN_NAMED =
  /\b(?:flag|ctf|htb|thm|picoctf|ductf|pctf|hitcon|defcon|google|dice|corctf|uiuctf|n1ctf|0ctf|plaid|asis|sect|seccon|neverlan|pwnable|linctf|umass|b01lers|idek|glacier|patriotctf|greyhat|flagbot)\{[^{}\n]{3,120}\}/gi;

// Built-in GENERIC: prefix{content} with entropy check
const BUILTIN_GENERIC = /\b[A-Za-z][A-Za-z0-9_]{1,29}\{([^{}\n]{4,120})\}/g;

function genericLooksLikeFlag(content) {
  if (!/^[A-Za-z0-9_\-!@#$%^&*+=.?/|~]+$/.test(content)) return false;
  if (/\d/.test(content) || content.includes("_") || /[A-Z]/.test(content)) {
    return true;
  }
  return content.length >= 12;
}

// Bare token patterns (no braces): high-entropy alphanumeric strings
// e.g., 2fgH56gHk78, a1b2c3d4e5f6, SHA256-looking tokens
const BARE_TOKEN = /\b(?=.*[A-Z])(?=.*[a-z])(?=.*\d)[A-Za-z0-9]{12,64}\b/g;

// CSI + OSC escape sequences (terminal colors etc.) must not split a match.
const ANSI_RE =
  /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

// CSS-like patterns that should NOT be treated as flags
const CSS_LIKE = /\b(?:body|div|span|class|id|color|margin|padding|display|border|font|width|height|background|position|top|left|right|bottom|z-index|overflow|float|clear)\s*\{/gi;

export function findFlags(text) {
  if (typeof text !== "string" || text.length < 6) return [];
  const out = [];
  const seen = new Set();
  let m;

  // Skip CSS-like content entirely
  if (CSS_LIKE.test(text) && !/flag\{|picoCTF\{|CTF\{|HTB\{|THM\{/i.test(text)) {
    return [];
  }

  // 1. Built-in NAMED patterns
  BUILTIN_NAMED.lastIndex = 0;
  while ((m = BUILTIN_NAMED.exec(text)) !== null) {
    if (!seen.has(m[0])) {
      seen.add(m[0]);
      out.push(m[0]);
    }
    if (out.length >= 50) return out;
  }

  // 2. Built-in GENERIC (prefix{content})
  BUILTIN_GENERIC.lastIndex = 0;
  while ((m = BUILTIN_GENERIC.exec(text)) !== null) {
    if (!genericLooksLikeFlag(m[1])) continue;
    // Reject CSS-like property{value} patterns (only lowercase letters and hyphens)
    if (/^[a-z-]+$/.test(m[0].split("{")[0])) continue;
    if (!seen.has(m[0])) {
      seen.add(m[0]);
      out.push(m[0]);
    }
    if (out.length >= 50) return out;
  }

  // 3. Custom patterns from DB (fully extensible)
  for (const { name, regex } of customPatterns) {
    regex.lastIndex = 0;
    while ((m = regex.exec(text)) !== null) {
      if (!seen.has(m[0])) {
        seen.add(m[0]);
        out.push(m[0]);
      }
      if (out.length >= 50) return out;
    }
  }

  // 4. Bare high-entropy tokens (no braces) — only in flag/token/secret context
  if (/\b(?:flag|token|secret|key|password|passwd|cred|api[_-]?key)\b/gi.test(text)) {
    BARE_TOKEN.lastIndex = 0;
    while ((m = BARE_TOKEN.exec(text)) !== null) {
      if (!seen.has(m[0])) {
        seen.add(m[0]);
        out.push(m[0]);
      }
      if (out.length >= 50) return out;
    }
  }

  return out;
}

// API to manage custom patterns at runtime
export function reloadCustomPatterns() {
  loadCustomPatterns();
}

export function getCustomPatterns() {
  return customPatterns.map(({ name, regex }) => ({ name, pattern: regex.source }));
}

const clients = new Set();

// generic /ws/events broadcast (flag finds, agent-run progress…)
export function broadcastEvent(obj) {
  const s = JSON.stringify(obj);
  for (const socket of clients) {
    try {
      socket.send(s);
    } catch {}
  }
}

export function broadcastFlagEvent(obj) {
  broadcastEvent(obj);
}

// Global UI event channel (flag finds, auto-solves). Registered once in index.js.
export function registerFlagEvents(app) {
  app.get("/ws/events", { websocket: true }, (socket) => {
    clients.add(socket);
    socket.on("close", () => clients.delete(socket));
    socket.on("error", () => clients.delete(socket));
  });
}

// Scan `text`, vault anything new, auto-verify against official hashes,
// notify the UI. Returns the flags newly added to the vault.
export function hunt(source, text, { challengeId = null } = {}) {
  if (typeof text !== "string" || text.length < 6) return [];
  const clean = text.length > 4_000_000 ? text.slice(0, 4_000_000) : text;

  // load challenge once (flag pattern + label)
  let challengeRow = null;
  if (challengeId) {
    try {
      challengeRow = db
        .prepare("SELECT flag_pattern, title, platform FROM challenges WHERE id = ? AND deleted_at IS NULL")
        .get(challengeId);
    } catch {}
  }

  // per-challenge flag regex first — pro CTFs use exotic formats the
  // built-ins never match (hex-only, custom prefix, base64-in-braces…)
  const flags = [];
  const seenLocal = new Set();
  if (challengeRow?.flag_pattern) {
    try {
      const re = new RegExp(challengeRow.flag_pattern, "gi");
      let m;
      while ((m = re.exec(clean)) !== null) {
        const hit = m[0];
        if (!seenLocal.has(hit)) {
          seenLocal.add(hit);
          flags.push(hit);
        }
        if (flags.length >= 50) break;
      }
    } catch {}
  }

  for (const f of findFlags(clean)) {
    if (!seenLocal.has(f)) {
      seenLocal.add(f);
      flags.push(f);
    }
  }
  if (!flags.length) return [];

  const title = challengeRow?.title || "";
  const platform = challengeRow?.platform || "";

  const fresh = [];
  const alreadyVaulted = [];
  for (const flag of flags) {
    try {
      const exists = db
        .prepare("SELECT id FROM flags WHERE flag = ? AND deleted_at IS NULL")
        .get(flag);
      if (exists) {
        alreadyVaulted.push(flag);
        continue;
      }
      db.prepare(
        "INSERT INTO flags (flag, challenge, platform, points, status) VALUES (?, ?, ?, ?, 'found')"
      ).run(flag, title, platform, 0);
      fresh.push(flag);
    } catch {}
  }

  // auto-verify: check EVERY hit (fresh or already-vaulted) against official
  // hashes — a challenge created after a flag was first seen still auto-solves.
  // Only broadcast the solve on the open→solved transition (no toast spam on
  // repeated traffic).
  let solved = null;
  try {
    const challenges = db
      .prepare("SELECT * FROM challenges WHERE official_flag_hash != '' AND deleted_at IS NULL")
      .all();
    for (const flag of flags) {
      const h = crypto
        .createHash("sha256")
        .update(flag.trim())
        .digest("hex");
      const match = challenges.find((c) => c.official_flag_hash === h);
      if (!match) continue;
      // already solved → don't spam submissions or re-broadcast
      if (match.status === "solved") continue;
      try {
        db.prepare(
          "INSERT INTO submissions (challenge_id, flag, correct) VALUES (?, ?, 1)"
        ).run(match.id, flag);
        db.prepare(
          "UPDATE challenges SET status = 'solved' WHERE id = ?"
        ).run(match.id);
      } catch {}
      let tags = [];
      try {
        tags = match.tags ? JSON.parse(match.tags) : [];
      } catch {}
      solved = {
        id: match.id,
        title: match.title,
        platform: match.platform || "",
        category: match.category || "",
        tags,
        infra: match.infra || "",
        flag,
      };
      break;
    }
  } catch {}

  // Broadcast for ALL flags found (fresh + already vaulted)
  // UI can distinguish via flags.fresh vs flags.alreadyVaulted
  if (fresh.length || alreadyVaulted.length || solved) {
    broadcastFlagEvent({
      type: "flag-found",
      flags: fresh,
      alreadyVaulted,
      source,
      solved,
      at: Date.now(),
    });
  }
  return fresh;
}

// Terminal chunk scanner: strips ANSI, carries a short tail so a flag split
// across two PTY chunks is still caught, attributes hits to the session's
// bound challenge (session_challenge link, 5s cache), dedupes via the vault.
const termCarry = new Map();
const termChallenge = new Map(); // id -> { cid, t }

function sessionChallengeId(id) {
  const now = Date.now();
  const c = termChallenge.get(id);
  if (c && now - c.t < 5000) return c.cid;
  let cid = null;
  try {
    const link = db
      .prepare("SELECT challenge_id FROM session_challenge WHERE session_id = ?")
      .get(id);
    cid = link?.challenge_id ?? null;
  } catch {}
  termChallenge.set(id, { cid, t: now });
  return cid;
}

export function scanTermChunk(id, data) {
  try {
    const text = String(data).replace(ANSI_RE, "");
    const prev = termCarry.get(id) || "";
    const joined = prev + text;
    termCarry.set(id, joined.slice(-160));
    if (joined.length < 6 || !joined.includes("{")) return;
    hunt("terminal", joined, { challengeId: sessionChallengeId(id) });
  } catch {}
}

export function forgetTerm(id) {
  termCarry.delete(id);
  termChallenge.delete(id);
}
