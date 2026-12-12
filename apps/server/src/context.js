import db from "./db.js";
import { recentProxyEntries } from "./routes/proxy.js";
import { getCustomPatterns } from "./flags.js";

function safeJson(s, fallback) {
  try {
    const v = JSON.parse(s);
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function clip(s, n) {
  if (!s) return "";
  const str = String(s);
  return str.length > n ? str.slice(0, n) + "\n…(truncated)" : str;
}

/**
 * Build hub context block injected into every AI prompt (Tier 1).
 * challengeId — active challenge (optional)
 * machineId   — active machine from the Forensics section (optional)
 * sessionId   — terminal session for timeline link (optional)
 * extras      — { scrollback, httpHistory } from the client
 */
export function buildHubContext({ challengeId, machineId, sessionId, extras = {} } = {}) {
  const parts = [];

  let ch = null;
  if (challengeId) {
    ch = db
      .prepare(
        "SELECT id, title, platform, category, points, status, infra, tags, burp_notes, description, hints, flag_pattern, requires, started_at, solved_at FROM challenges WHERE id = ? AND deleted_at IS NULL"
      )
      .get(challengeId);
  }

  let machine = null;
  if (machineId) {
    machine = db.prepare("SELECT * FROM machines WHERE id = ?").get(machineId);
  }

  // No challenge and no client extras → stay quiet so simple Q&A isn't derailed
  const hasExtras = !!(extras.scrollback || (extras.httpHistory && extras.httpHistory.length));
  if (!ch && !machine && !hasExtras) return "";

  if (machine) {
    parts.push(
      [
        "## Active machine",
        `- Name: ${machine.name}`,
        machine.ip ? `- IP: ${machine.ip}` : null,
        machine.os ? `- OS: ${machine.os}` : null,
        `- Status: ${machine.status}`,
        machine.notes ? `- Notes: ${clip(machine.notes, 1500)}` : null,
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (ch) {
    const tags = safeJson(ch.tags, []);
    const isStuck = ch.status === "stuck";
    parts.push(
      [
        "## Active challenge",
        `- Title: ${ch.title}`,
        ch.platform ? `- Platform: ${ch.platform}` : null,
        ch.category ? `- Category: ${ch.category}` : null,
        ch.points ? `- Points: ${ch.points}` : null,
        `- Status: ${isStuck ? "STUCK / needs research" : ch.status}`,
        ch.infra ? `- Infrastructure: ${ch.infra}` : null,
        tags.length ? `- Tags: ${tags.join(", ")}` : null,
        ch.started_at ? `- Time tracking started: ${ch.started_at}` : null,
        ch.solved_at ? `- Solved at: ${ch.solved_at}` : null,
      ]
        .filter(Boolean)
        .join("\n")
    );

    // hard-challenge directive: the player is stuck — raise reasoning depth
    if (isStuck) {
      parts.push(
        [
          "## IMPORTANT — this challenge is STUCK (hard, professional CTF)",
          "The player has explicitly marked this challenge as stuck / needing research.",
          "- Reason step-by-step before answering; show your working.",
          "- Consider unconventional, multi-stage attack chains (the obvious path failed).",
          "- NEVER suggest anything listed under Failed attempts below — those are dead ends.",
          "- If a prerequisite (see Dependencies) is unsolved, suggest solving it first.",
          "- Propose concrete next commands/tools, not vague advice.",
        ].join("\n")
      );
    }

    // per-challenge flag format (pro CTFs use exotic patterns)
    if (ch.flag_pattern && ch.flag_pattern.trim()) {
      parts.push(
        `## Challenge flag format\nThe flag matches this regex: /${ch.flag_pattern}/i\nSearch outputs (terminal, HTTP, files) for this pattern.`
      );
    }

    // dependency chain: prerequisites must be solved first
    let reqIds = [];
    try {
      reqIds = ch.requires ? JSON.parse(ch.requires) : [];
    } catch {}
    if (reqIds.length) {
      const prereqs = db
        .prepare(
          `SELECT id, title, status, platform, infra FROM challenges WHERE id IN (${reqIds.map(() => "?").join(",")}) AND deleted_at IS NULL`
        )
        .all(...reqIds);
      if (prereqs.length) {
        parts.push(
          "## Dependencies (solve prerequisites first)\n" +
            prereqs
              .map((p) => `- ${p.title} [${p.status}]${p.infra ? ` — ${p.infra}` : ""}`)
              .join("\n")
        );
        // pull writeups of solved prerequisites — they usually contain the
        // credentials/info needed for this challenge
        const pw = db
          .prepare(
            `SELECT title, writeup FROM solutions WHERE challenge_id IN (${prereqs.map(() => "?").join(",")}) AND deleted_at IS NULL ORDER BY id DESC LIMIT 3`
          )
          .all(...prereqs.map((p) => p.id));
        if (pw.length) {
          parts.push(
            "## Prerequisite writeups (info you may need)\n" +
              pw.map((s) => `### ${s.title}\n${clip(s.writeup, 2000)}`).join("\n\n")
          );
        }
      }
    }

    // failed attempts — dead ends the AI must not repeat
    let failed = [];
    try {
      failed = db
        .prepare(
          `SELECT 'flag' AS kind, flag AS value, created_at FROM submissions WHERE challenge_id = ? AND correct = 0
           UNION ALL
           SELECT kind, value, created_at FROM attempts WHERE challenge_id = ?
           ORDER BY created_at DESC LIMIT 25`
        )
        .all(ch.id, ch.id);
    } catch {}
    if (failed.length) {
      parts.push(
        "## Failed attempts (DEAD ENDS — do NOT repeat these approaches)\n" +
          failed
            .map((f) => `- [${f.kind}] ${clip(f.value, 200)} (${f.created_at})`)
            .join("\n")
      );
    }

    // target IP convenience
    const ip = (ch.infra || "").match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    if (ip) parts.push(`Target IP (also in $TARGET_IP): ${ip[0]}`);

    const notes = db
      .prepare(
        "SELECT title, body, updated_at FROM notes WHERE challenge_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 8"
      )
      .all(ch.id);
    if (notes.length) {
      parts.push(
        "## Notes\n" +
          notes
            .map((n) => `### ${n.title || "(untitled)"}\n${clip(n.body, 1500)}`)
            .join("\n\n")
      );
    }

    if (ch.description && ch.description.trim()) {
      parts.push(`## Description\n${ch.description.trim()}`);
    }

    if (ch.hints) {
      try {
        const hints = JSON.parse(ch.hints || "[]").filter(Boolean);
        if (hints.length) {
          parts.push(
            "## Hints (progressive)\n" +
              hints.map((h, i) => `${i + 1}. ${h}`).join("\n")
          );
        }
      } catch {}
    }

    if (ch.burp_notes && ch.burp_notes.trim()) {
      parts.push(`## Burp / HTTP notes\n${clip(ch.burp_notes, 2500)}`);
    }

    const flags = db
      .prepare(
        "SELECT flag, status, created_at FROM flags WHERE challenge = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 5"
      )
      .all(ch.title);
    if (flags.length) {
      parts.push(
        "## Known flags for this challenge\n" +
          flags.map((f) => `- ${f.flag} (${f.status})`).join("\n")
      );
    }

    const timeline = db
      .prepare(
        "SELECT command, created_at FROM timeline WHERE challenge_id = ? ORDER BY id DESC LIMIT 25"
      )
      .all(ch.id);
    if (timeline.length) {
      parts.push(
        "## Recent commands (timeline)\n" +
          timeline
            .reverse()
            .map((t) => t.command)
            .join("\n")
      );
    }

    // live Web-proxy traffic (fresher than timeline; includes failures + timings)
    const plog = recentProxyEntries(ch.id, 12);
    if (plog.length) {
      parts.push(
        "## Web proxy requests (live, newest first)\n" +
          plog
            .map((e) => {
              const hh = new Date(e.t).toISOString().slice(11, 19);
              const body = e.body ? ` body=${String(e.body).slice(0, 100)}` : "";
              return `- ${hh} ${e.method} ${e.path} → ${e.status || "ERR"} ${e.ms}ms${body}`;
            })
            .join("\n")
      );
    }

    // solutions/writeups for similar past work
    const sols = db
      .prepare(
        "SELECT title, writeup FROM solutions WHERE (challenge_id = ? OR title = ?) AND deleted_at IS NULL ORDER BY id DESC LIMIT 2"
      )
      .all(ch.id, ch.title);
    if (sols.length) {
      parts.push(
        "## Related writeups\n" +
          sols
            .map((s) => `### ${s.title}\n${clip(s.writeup, 2000)}`)
            .join("\n\n")
      );
    }
  }

  // loot (global recent — credentials often shared across challenges)
  const loot = db
    .prepare(
      "SELECT kind, label, value, source FROM loot WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 12"
    )
    .all();
  if (loot.length) {
    parts.push(
      "## Loot vault (recent)\n" +
        loot
          .map((l) => `- [${l.kind}] ${l.label || ""}: ${clip(l.value, 120)}${l.source ? ` (from ${l.source})` : ""}`)
          .join("\n")
    );
  }

  if (extras.scrollback) {
    parts.push(
      `## Terminal scrollback (active tab, last 6000 chars)\n\`\`\`\n${extras.scrollback.slice(-6000)}\n\`\`\``
    );
  }

  if (extras.httpHistory && extras.httpHistory.length) {
    const hist = extras.httpHistory.slice(0, 10);
    parts.push(
      "## HTTP repeater history (most recent first)\n" +
        hist
          .map(
            (h) =>
              `- ${h.method || "?"} ${h.url || h.raw?.split("\n")[0] || ""} → ${h.status ?? "?"} ${h.at || ""}`
          )
          .join("\n")
    );
  }

  // Custom flag patterns (for AI awareness)
  const customPatterns = getCustomPatterns();
  if (customPatterns.length) {
    parts.push(
      "## Custom Flag Patterns (user-defined)\n" +
        customPatterns
          .map((p) => `- ${p.name}: /${p.pattern}/gi`)
          .join("\n") +
        "\n(Flag auto-hunter and AI will search for these patterns)"
    );
  }

  if (!parts.length) return "";
  return parts.join("\n\n");
}

/** Append-only prompt wrapper — context first, then user question. */
export function withHubContext(prompt, contextBlock) {
  if (!contextBlock) return prompt;
  return `${contextBlock}\n\n---\n\nUser question: ${prompt}`;
}
