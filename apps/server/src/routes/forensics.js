import db from "../db.js";
import { hunt } from "../flags.js";
import { softDelete } from "../trash.js";
import { broadcastEvent } from "../flags.js";
import { createHash, createDecipheriv } from "crypto";
import { execFile } from "child_process";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  createReadStream,
  unlinkSync,
} from "fs";
import { join, dirname, basename, extname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
// routes/ → src → server → apps → bruce-lab root
const dataDir = join(__dirname, "..", "..", "..", "..", "data");
const EVIDENCE_DIR = join(dataDir, "evidence");
mkdirSync(EVIDENCE_DIR, { recursive: true });

const MAX_BYTES = 25 * 1024 * 1024; // hard cap per evidence file
const S = (v, d = "") => {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return d;
};

// ---------- path / command helpers ----------

function wslPath(p) {
  const m = String(p).replace(/\\/g, "/").match(/^([A-Za-z]):\/(.*)$/);
  if (m) return `/mnt/${m[1].toLowerCase()}/${m[2]}`;
  return String(p).replace(/\\/g, "/");
}
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// Best-effort tool run inside Kali WSL. Never throws — resolves with ok/out/err.
function runWsl(script, timeout = 9000) {
  return new Promise((resolve) => {
    try {
      execFile(
        "wsl.exe",
        ["-d", "kali-linux", "--", "bash", "-lc", script],
        { timeout, killSignal: "SIGKILL", maxBuffer: 2 * 1024 * 1024, windowsHide: true },
        (err, stdout, stderr) => {
          const out = String(stdout || "");
          const e = String(stderr || "");
          if (err && (err.killed || err.signal)) {
            resolve({ ok: false, out, err: "timeout" });
          } else if (err) {
            resolve({ ok: false, out, err: (e || err.message || "failed").slice(0, 400) });
          } else {
            resolve({ ok: true, out, err: e.slice(0, 200) });
          }
        }
      );
    } catch (err) {
      resolve({ ok: false, out: "", err: String(err.message || err) });
    }
  });
}

// ---------- pure-Node analysis ----------

const MAGIC_PATTERNS = [
  { sig: Buffer.from([0x7f, 0x45, 0x4c, 0x46]), mime: "application/x-elf", label: "ELF executable" },
  { sig: Buffer.from("MZ"), mime: "application/x-dosexec", label: "DOS/PE executable" },
  { sig: Buffer.from([0x89, 0x50, 0x4e, 0x47]), mime: "image/png", label: "PNG image" },
  { sig: Buffer.from([0xff, 0xd8, 0xff]), mime: "image/jpeg", label: "JPEG image" },
  { sig: Buffer.from("GIF8"), mime: "image/gif", label: "GIF image" },
  { sig: Buffer.from([0x25, 0x50, 0x44, 0x46]), mime: "application/pdf", label: "PDF document" },
  { sig: Buffer.from([0x50, 0x4b, 0x03, 0x04]), mime: "application/zip", label: "ZIP archive (or OOXML/jar)" },
  { sig: Buffer.from([0x1f, 0x8b]), mime: "application/gzip", label: "gzip archive" },
  { sig: Buffer.from("Rar!\x1a\x07"), mime: "application/x-rar", label: "RAR archive" },
  { sig: Buffer.from([0x37, 0x7a, 0xbc, 0xaf]), mime: "application/x-7z", label: "7z archive" },
  { sig: Buffer.from("BZh"), mime: "application/x-bzip2", label: "bzip2 archive" },
  { sig: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), mime: "application/x-ole", label: "OLE compound (doc/xls/ppt)" },
  { sig: Buffer.from("SQLite format 3\0"), mime: "application/vnd.sqlite3", label: "SQLite database" },
  { sig: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), mime: "video/webm", label: "MKV/WebM media" },
  { sig: Buffer.from("ID3"), mime: "audio/mpeg", label: "MP3 audio" },
  { sig: Buffer.from([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65]), mime: "application/vnd.sqlite3", label: "SQLite database" },
];

function detectMagic(buf) {
  if (buf.length >= 8 && buf.slice(4, 8).toString("latin1") === "ftyp") {
    return { mime: "video/mp4", label: "MP4 media" };
  }
  if (buf.length >= 262 && buf.slice(257, 262).toString("latin1") === "ustar") {
    return { mime: "application/x-tar", label: "tar archive" };
  }
  for (const p of MAGIC_PATTERNS) {
    if (buf.length >= p.sig.length && buf.slice(0, p.sig.length).equals(p.sig)) {
      return { mime: p.mime, label: p.label };
    }
  }
  // printable text heuristic
  const head = buf.slice(0, 2048);
  let printable = 0;
  for (const b of head) {
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)) printable++;
  }
  if (head.length && printable / head.length > 0.9) {
    return { mime: "text/plain", label: "text / script (printable)" };
  }
  return { mime: "application/octet-stream", label: "unknown binary" };
}

function shannonEntropy(buf) {
  if (!buf.length) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < buf.length; i++) counts[buf[i]]++;
  let h = 0;
  const n = buf.length;
  for (let i = 0; i < 256; i++) {
    if (!counts[i]) continue;
    const p = counts[i] / n;
    h -= p * Math.log2(p);
  }
  return Math.round(h * 1000) / 1000;
}

function entropySeries(buf, blocks = 128) {
  const out = [];
  // ≥16B per block so small files show real variance (1-byte blocks are always 0)
  const size = Math.max(16, Math.ceil(buf.length / blocks));
  for (let i = 0; i * size < buf.length && out.length < blocks; i++) {
    out.push(shannonEntropy(buf.subarray(i * size, Math.min((i + 1) * size, buf.length))));
  }
  return out;
}

function extractStrings(buf, minLen = 5, cap = 4000) {
  const found = [];
  let cur = "";
  for (let i = 0; i < buf.length && found.length < cap; i++) {
    const b = buf[i];
    if (b >= 32 && b < 127) {
      cur += String.fromCharCode(b);
    } else {
      if (cur.length >= minLen) found.push(cur);
      cur = "";
    }
  }
  if (cur.length >= minLen && found.length < cap) found.push(cur);
  let text = found.join("\n");
  if (text.length > 150000) text = text.slice(0, 150000) + "\n…(truncated)";
  return { text, count: found.length };
}

function hexdump(buf, len = 512) {
  const slice = buf.slice(0, len);
  const lines = [];
  for (let off = 0; off < slice.length; off += 16) {
    const row = slice.subarray(off, off + 16);
    const hex = Array.from(row, (b) => b.toString(16).padStart(2, "0"))
      .join(" ")
      .padEnd(47, " ");
    const ascii = Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${off.toString(16).padStart(8, "0")}  ${hex}  |${ascii}|`);
  }
  return lines.join("\n");
}

// ---------- Phase 2: ransomware triage + key sweep ----------

const SUSPICIOUS_EXT = new Set([
  ".locked", ".encrypted", ".enc", ".encr", ".crypt", ".crypt1", ".cry", ".crypted",
  ".wnx", ".wncry", ".wcry", ".wcyd", ".zepto", ".cerber", ".zzzz", ".locky",
  ".onion", ".ecc", ".ezz", ".exx", ".xxx", ".ttt", ".micro", ".dharma",
  ".wallet", ".ransom", ".aes", ".crypto", ".encrypted~",
]);
const PLAIN_EXT = new Set([
  ".txt", ".md", ".png", ".jpg", ".jpeg", ".gif", ".pdf", ".zip", ".py", ".js",
  ".json", ".csv", ".html", ".css", ".c", ".h", ".go", ".rs", ".php", ".sql",
  ".nmap", ".log", ".yml", ".yaml", ".ini", ".cfg", ".sh", ".ps1", ".xml",
]);
const NOTE_PHRASES = [
  "your files have been encrypted",
  "all your files",
  "have been encrypted",
  "decrypt your files",
  "recover your files",
  "restore your files",
  "bitcoin address",
  "btc wallet",
  "ransom",
  "tor browser",
  "onion link",
  "do not restart",
  "your personal files",
  "payment",
];

function triage(buf, name, a) {
  const ext = (extname(name) || "").toLowerCase();
  const reasons = [];
  const suspiciousExt = SUSPICIOUS_EXT.has(ext);
  const plainExt = PLAIN_EXT.has(ext);
  if (suspiciousExt) reasons.push(`suspicious extension "${ext}"`);
  const lowerStrings = (a.strings || "").toLowerCase();
  const noteHits = NOTE_PHRASES.filter((p) => lowerStrings.includes(p));
  if (noteHits.length >= 2) reasons.push(`ransom-note language (${noteHits.slice(0, 3).join("; ")})`);
  const highEntropy = a.entropy.overall >= 7.2;
  if (highEntropy) reasons.push(`very high entropy ${a.entropy.overall} (encrypted/compressed content)`);
  const headerUnknown = a.magic.label.startsWith("unknown");
  if (headerUnknown && highEntropy) reasons.push("unknown header + high entropy → content likely ciphered");
  if (headerUnknown && plainExt) reasons.push(`claims plain extension "${ext}" but content is not recognized`);
  const intactKnownHeader = !headerUnknown && !["text / script (printable)", "unknown binary"].includes(a.magic.label);
  if (intactKnownHeader && !suspiciousExt) reasons.push(`header intact (${a.magic.label}) — possible unencrypted twin or partially-encrypted set`);
  const verdict =
    noteHits.length >= 2 || (suspiciousExt && highEntropy)
      ? "ransomware-likely"
      : highEntropy && headerUnknown
      ? "encrypted-content-likely"
      : reasons.length
      ? "suspicious"
      : "looks-normal";
  return { ext, verdict, suspiciousExt, noteHits, reasons };
}

function keySweep(buf) {
  const cands = [];
  const seen = new Set();
  const push = (kind, value, offset) => {
    const v = String(value);
    if (v.length < 16 || seen.has(v)) return;
    seen.add(v);
    if (cands.length < 60) cands.push({ kind, value: v.slice(0, 120), offset });
  };

  const latin = buf.toString("latin1"); // byte-preserving scan
  let m;
  const pemRe = /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]{0,400}?-----END/g;
  while ((m = pemRe.exec(latin)) && cands.length < 60) push("pem-private-key", m[0].slice(0, 80) + "…", m.index);

  const hexRe = /\b(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{64})\b/g;
  let n = 0;
  while ((m = hexRe.exec(latin)) && n < 30 && cands.length < 60) {
    push("hex-key-32b", m[0], m.index);
    n++;
  }

  const b64Re = /\b[A-Za-z0-9+/]{40,44}={0,2}\b/g;
  n = 0;
  while ((m = b64Re.exec(latin)) && n < 25 && cands.length < 60) {
    push("base64-keyish", m[0], m.index);
    n++;
  }

  const ctxRe = /(?:aes|key|seed|secret|password|passphrase)[^\n]{0,40}?([A-Za-z0-9+/=_-]{16,64})/gi;
  n = 0;
  while ((m = ctxRe.exec(latin)) && n < 25 && cands.length < 60) {
    push("context-key", m[1], m.index);
    n++;
  }
  return cands;
}

// ---------- Phase 2: built-in YARA ----------

const BUILTIN_YARA = `
rule Ransom_Note_Text {
  meta:
    description = "generic ransom note language"
  strings:
    $a = "your files have been encrypted" nocase ascii
    $b = "all your files are now encrypted" nocase ascii
    $c = "decrypt your files" nocase ascii
    $d = "recover your files" nocase ascii
    $e = "restore your files" nocase ascii
    $f = "your personal files" nocase ascii
    $g = "files have been locked" nocase ascii
    $h = "bitcoin address" nocase ascii
  condition: any of them
}

rule Ransom_Family_Strings {
  meta:
    description = "known ransomware family markers"
  strings:
    $w1 = "WanaDecrypt0r" ascii nocase
    $w2 = "WANACRY" ascii
    $w3 = "wcry" ascii nocase
    $c1 = "Cerber" ascii nocase
    $p1 = "Petya" ascii nocase
    $m1 = "Maze ransomware" ascii nocase
    $r1 = "REvil" ascii
    $k1 = "GandCrab" ascii nocase
    $h1 = "Hive ransomware" ascii nocase
    $s1 = "Conti ransomware" ascii nocase
    $d1 = "Dharma ransomware" ascii nocase
  condition: any of them
}

rule Suspicious_Crypto_APIs {
  meta:
    description = "crypto API imports (2+ = worth a look)"
  strings:
    $a = "CryptEncrypt" ascii
    $b = "CryptDecrypt" ascii
    $c = "CryptGenKey" ascii
    $d = "CryptDestroyKey" ascii
    $e = "openssl_encrypt" ascii
    $f = "CryptoJS" ascii
    $g = "bcrypt" ascii
  condition: 2 of them
}

rule Encrypted_Extension_Mentions {
  meta:
    description = "encrypted-extension / cipher mentions"
  strings:
    $e1 = ".encrypted" nocase ascii
    $e2 = ".locked" nocase ascii
    $e3 = ".wncry" nocase ascii
    $e4 = ".crypt1" nocase ascii
    $e5 = "aes-256-cbc" nocase ascii
    $e6 = "chacha20" nocase ascii
    $e7 = "salsa20" nocase ascii
  condition: 2 of them
}
`;

// ---------- Phase 2: decrypt ----------

function rc4(key, data) {
  const Sarr = new Uint8Array(256);
  for (let i = 0; i < 256; i++) Sarr[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + Sarr[i] + key[i % key.length]) & 0xff;
    [Sarr[i], Sarr[j]] = [Sarr[j], Sarr[i]];
  }
  const out = Buffer.allocUnsafe(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + Sarr[i]) & 0xff;
    [Sarr[i], Sarr[j]] = [Sarr[j], Sarr[i]];
    out[k] = data[k] ^ Sarr[(Sarr[i] + Sarr[j]) & 0xff];
  }
  return out;
}

function parseKey(str, fmt) {
  const s = String(str || "");
  if (fmt === "hex") {
    const clean = s.replace(/\s+/g, "");
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2) {
      throw new Error("hex key needs even-length hex chars");
    }
    return Buffer.from(clean, "hex");
  }
  return Buffer.from(s, "utf8");
}

function decryptBuffer(algo, keyBuf, ivBuf, data) {
  if (algo === "xor") {
    if (!keyBuf.length) throw new Error("XOR key required");
    const out = Buffer.allocUnsafe(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i] ^ keyBuf[i % keyBuf.length];
    return out;
  }
  if (algo === "rc4") {
    if (!keyBuf.length) throw new Error("RC4 key required");
    return rc4(keyBuf, data);
  }
  if (algo.startsWith("aes-")) {
    const bits = keyBuf.length * 8;
    if (![128, 192, 256].includes(bits)) {
      throw new Error(`AES key must be 16/24/32 bytes (got ${keyBuf.length}) — use hex or utf8`);
    }
    const mode = algo.slice(4); // ecb | cbc | ctr
    if ((mode === "cbc" || mode === "ctr") && (!ivBuf || ivBuf.length !== 16)) {
      throw new Error(`${mode.toUpperCase()} needs a 16-byte IV (32 hex chars)`);
    }
    const d = createDecipheriv(`aes-${bits}-${mode}`, keyBuf, mode === "ecb" ? null : ivBuf);
    d.setAutoPadding(true);
    return Buffer.concat([d.update(data), d.final()]);
  }
  throw new Error(`unknown algo ${algo}`);
}

// ---------- full analysis ----------

async function analyzeNode(buf) {
  const magic = detectMagic(buf);
  const strings = extractStrings(buf);
  return {
    size: buf.length,
    md5: createHash("md5").update(buf).digest("hex"),
    sha256: createHash("sha256").update(buf).digest("hex"),
    magic,
    entropy: {
      overall: shannonEntropy(buf),
      blocks: entropySeries(buf),
    },
    strings: strings.text,
    stringCount: strings.count,
    hexdump: hexdump(buf, 512),
    headerHex: buf.slice(0, 32).toString("hex"),
  };
}

async function analyzeFull(row, buf, { wsl = true } = {}) {
  const a = await analyzeNode(buf);
  a.triage = triage(buf, row.name, a);
  a.keys = keySweep(buf);
  a.wsl = {};
  if (wsl) {
    const p = wslPath(join(EVIDENCE_DIR, row.stored));
    const [fileR, exifR, binwR] = await Promise.all([
      runWsl(`file -b ${shq(p)}`, 8000),
      runWsl(`exiftool -s -s -s ${shq(p)} 2>/dev/null | head -40`, 9000),
      runWsl(`binwalk ${shq(p)} 2>/dev/null | head -25`, 9000),
    ]);
    a.wsl = {
      file: fileR.ok ? fileR.out.trim() : null,
      fileErr: fileR.ok ? null : fileR.err,
      exiftool: exifR.ok && exifR.out.trim() ? exifR.out.trim() : null,
      exifErr: exifR.ok && !exifR.out.trim() ? "no output (tool missing?)" : exifR.ok ? null : exifR.err,
      binwalk: binwR.ok && binwR.out.trim() ? binwR.out.trim() : null,
      binwalkErr: binwR.ok && !binwR.out.trim() ? "no output (tool missing?)" : binwR.ok ? null : binwR.err,
    };
  } else {
    a.wsl = { skipped: "derived file — static Node analysis only" };
  }
  return a;
}

function saveAnalysis(id, analysis) {
  db.prepare("UPDATE evidence SET analysis = ?, sha256 = ?, md5 = ?, size = ? WHERE id = ?").run(
    JSON.stringify(analysis),
    analysis.sha256 || "",
    analysis.md5 || "",
    analysis.size || 0,
    id
  );
}

function getRow(id) {
  return db
    .prepare("SELECT * FROM evidence WHERE id = ? AND deleted_at IS NULL")
    .get(id);
}

function fullRow(row) {
  if (!row) return null;
  let analysis = {};
  try {
    analysis = JSON.parse(row.analysis || "{}");
  } catch {}
  const { stored, analysis: _a, ...rest } = row;
  return { ...rest, analysis };
}

// ---------- routes ----------

export default async function registerForensicsRoutes(app) {
  // --- evidence CRUD ---

  app.post(
    "/api/evidence",
    { bodyLimit: 36 * 1024 * 1024 },
    async (req, reply) => {
      const name = basename(S(req.body?.name)).slice(0, 200) || "unnamed";
      const kind = ["file", "memory", "note", "encrypted"].includes(S(req.body?.kind))
        ? S(req.body?.kind)
        : "file";
      const b64 = S(req.body?.dataBase64);
      if (!b64) return reply.code(400).send({ error: "dataBase64 required" });
      if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
        return reply.code(400).send({ error: "invalid base64 payload" });
      }
      const buf = Buffer.from(b64.replace(/\s+/g, ""), "base64");
      if (!buf.length) return reply.code(400).send({ error: "empty file" });
      if (buf.length > MAX_BYTES) {
        return reply.code(413).send({ error: `file too large (max ${MAX_BYTES / 1024 / 1024}MB)` });
      }
      const info = db
        .prepare("INSERT INTO evidence (name, kind, size) VALUES (?, ?, ?)")
        .run(name, kind, buf.length);
      const id = Number(info.lastInsertRowid);
      const stored = `${id}.bin`;
      writeFileSync(join(EVIDENCE_DIR, stored), buf);
      db.prepare("UPDATE evidence SET stored = ? WHERE id = ?").run(stored, id);
      // flag auto-hunter: raw file bytes (latin1 keeps ASCII patterns intact)
      try {
        hunt(`forensics ${name}`, buf.toString("latin1"), {});
      } catch {}
      // emit event for Alerts tab
      try {
        broadcastEvent({ type: "evidence-uploaded", detail: { name, kind, id } });
      } catch {}
      return fullRow(getRow(id));
    }
  );

  app.get("/api/evidence", async () => {
    const rows = db
      .prepare(
        "SELECT id, name, kind, size, sha256, md5, analysis, created_at FROM evidence WHERE deleted_at IS NULL ORDER BY id DESC"
      )
      .all();
    return rows.map((r) => {
      let analyzed = false;
      try {
        analyzed = Object.keys(JSON.parse(r.analysis || "{}")).length > 0;
      } catch {}
      const { analysis, ...rest } = r;
      return { ...rest, analyzed };
    });
  });

  app.get("/api/evidence/:id", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row) return reply.code(404).send({ error: "not found" });
    return fullRow(row);
  });

  app.delete("/api/evidence/:id", async (req) => {
    // soft delete: the stored file stays on disk until the row is purged
    // from the trash (see /api/trash/:table/:id/purge)
    softDelete("evidence", req.params.id);
    return { ok: true };
  });

  app.get("/api/evidence/:id/download", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored || !existsSync(join(EVIDENCE_DIR, row.stored))) {
      return reply.code(404).send({ error: "not found" });
    }
    return reply
      .header("Content-Type", "application/octet-stream")
      .header("Content-Disposition", `attachment; filename="${encodeURIComponent(row.name)}"`)
      .send(createReadStream(join(EVIDENCE_DIR, row.stored)));
  });

  // --- analyze (Node static + WSL best-effort) ---

  app.post("/api/evidence/:id/analyze", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const path = join(EVIDENCE_DIR, row.stored);
    if (!existsSync(path)) return reply.code(404).send({ error: "file missing on disk" });
    const buf = readFileSync(path);
    const analysis = await analyzeFull(row, buf, { wsl: S(req.body?.wsl, "1") !== "0" });
    saveAnalysis(row.id, analysis);
    // flag auto-hunter: decoded/extracted content (strings, decompressed data)
    try {
      hunt(`forensics ${row.name} analysis`, JSON.stringify(analysis), {});
    } catch {}
    return fullRow(getRow(row.id));
  });

  // --- Phase 2: YARA scan (built-in ruleset or custom rules text) ---

  app.post("/api/evidence/:id/yara", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const custom = S(req.body?.rules).trim();
    let rulesPath = join(EVIDENCE_DIR, "rules_builtin.yar");
    if (custom) {
      if (custom.length > 100000) return reply.code(400).send({ error: "rules too large" });
      rulesPath = join(EVIDENCE_DIR, `${row.id}.custom.yar`);
      writeFileSync(rulesPath, custom, "utf8");
    } else if (!existsSync(rulesPath)) {
      writeFileSync(rulesPath, BUILTIN_YARA, "utf8");
    }
    const filePath = wslPath(join(EVIDENCE_DIR, row.stored));
    const r = await runWsl(`yara -w -s ${shq(wslPath(rulesPath))} ${shq(filePath)} 2>&1 | head -80`, 12000);
    if (custom) {
      try {
        unlinkSync(rulesPath);
      } catch {}
    }
    const out = (r.out || "").trim();
    // `| head` masks the exit code, so match the message itself, not r.ok
    if (/command not found|No such file or directory/i.test(r.err + out)) {
      return { available: false, error: "yara not installed in Kali — apt install yara" };
    }
    if (!r.ok && /syntax error/i.test(r.err + out)) {
      return { available: true, error: (r.err || out).slice(0, 500), matches: [] };
    }
    const matches = out
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 80);
    return { available: true, builtin: !custom, matches };
  });

  // --- Phase 2: decrypt workbench → new evidence file ---

  app.post("/api/evidence/:id/decrypt", { bodyLimit: 36 * 1024 * 1024 }, async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const algo = S(req.body?.algo, "xor");
    const keyFormat = S(req.body?.keyFormat, "utf8") === "hex" ? "hex" : "utf8";
    try {
      const src = readFileSync(join(EVIDENCE_DIR, row.stored));
      const keyBuf = parseKey(req.body?.key, keyFormat);
      const ivBuf = req.body?.iv ? parseKey(req.body.iv, "hex") : null;
      const out = decryptBuffer(algo, keyBuf, ivBuf, src);

      const name = `${row.name} [${algo} decrypted]`.slice(0, 200);
      const info = db
        .prepare("INSERT INTO evidence (name, kind, size) VALUES (?, 'file', ?)")
        .run(name, out.length);
      const newId = Number(info.lastInsertRowid);
      const stored = `${newId}.bin`;
      writeFileSync(join(EVIDENCE_DIR, stored), out);
      db.prepare("UPDATE evidence SET stored = ? WHERE id = ?").run(stored, newId);
      const analysis = await analyzeFull({ name, stored }, out, { wsl: false });
      saveAnalysis(newId, analysis);
      // flag auto-hunter: decrypted plaintext is prime flag territory
      try {
        hunt(`forensics ${name}`, out.toString("latin1"), {});
      } catch {}
      return {
        evidence: fullRow(getRow(newId)),
        preview: {
          entropy: analysis.entropy.overall,
          magic: analysis.magic.label,
          stringsHead: (analysis.strings || "").split("\n").slice(0, 12).join("\n"),
          hexdump: analysis.hexdump.split("\n").slice(0, 8).join("\n"),
        },
      };
    } catch (err) {
      return reply.code(400).send({ error: String(err.message || err) });
    }
  });

  // --- Phase 3: machines CRUD ---

  app.get("/api/machines", async () => {
    return db.prepare("SELECT * FROM machines ORDER BY id DESC").all();
  });

  app.post("/api/machines", async (req, reply) => {
    const name = S(req.body?.name).slice(0, 200);
    if (!name) return reply.code(400).send({ error: "name required" });
    const ip = S(req.body?.ip).slice(0, 64);
    const os = S(req.body?.os).slice(0, 100);
    const status = ["todo", "running", "owned"].includes(S(req.body?.status))
      ? S(req.body?.status)
      : "todo";
    const notes = S(req.body?.notes).slice(0, 20000);
    const info = db
      .prepare("INSERT INTO machines (name, ip, os, status, notes) VALUES (?, ?, ?, ?, ?)")
      .run(name, ip, os, status, notes);
    return db.prepare("SELECT * FROM machines WHERE id = ?").get(info.lastInsertRowid);
  });

  app.put("/api/machines/:id", async (req, reply) => {
    const row = db.prepare("SELECT * FROM machines WHERE id = ?").get(req.params.id);
    if (!row) return reply.code(404).send({ error: "not found" });
    const name = S(req.body?.name, row.name).slice(0, 200) || row.name;
    const ip = S(req.body?.ip, row.ip).slice(0, 64);
    const os = S(req.body?.os, row.os).slice(0, 100);
    const status = ["todo", "running", "owned"].includes(S(req.body?.status, row.status))
      ? S(req.body?.status, row.status)
      : row.status;
    const notes = S(req.body?.notes, row.notes).slice(0, 20000);
    db.prepare(
      "UPDATE machines SET name = ?, ip = ?, os = ?, status = ?, notes = ? WHERE id = ?"
    ).run(name, ip, os, status, notes, row.id);
    return db.prepare("SELECT * FROM machines WHERE id = ?").get(row.id);
  });

  app.delete("/api/machines/:id", async (req) => {
    db.prepare("DELETE FROM machines WHERE id = ?").run(req.params.id);
    return { ok: true };
  });

  // ===== CTF-LEVEL FORENSICS EXTENSIONS =====

  // --- Steganography analysis ---
  app.post("/api/evidence/:id/stego", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const path = wslPath(join(EVIDENCE_DIR, row.stored));
    
    async function runCheck(name, cmd, timeout = 15000) {
      const r = await runWsl(cmd, timeout);
      return {
        tool: name,
        ok: r.ok && !/not found|command not found/i.test(r.err + r.out),
        output: r.ok ? r.out.trim() : null,
        error: r.ok ? null : (r.err || r.out).slice(0, 500)
      };
    }

    const checks = await Promise.all([
      runCheck("zsteg", `zsteg -a ${shq(path)} 2>&1 | head -40`, 15000),
      runCheck("steghide-info", `steghide info ${shq(path)} 2>&1`, 10000),
      runCheck("exiftool-deep", `exiftool -s -s -s -G ${shq(path)} 2>&1 | head -60`, 10000),
      runCheck("strings-stego", `strings ${shq(path)} 2>&1 | grep -iE 'steg|hidden|secret|flag|password|key' | head -20`, 8000)
    ]);
    
    const hasStego = checks.some(r => r.ok && r.output && r.output.length > 0);
    
    return { 
      available: hasStego, 
      checks,
      summary: hasStego ? "Potential steganography detected" : "No obvious steganography found"
    };
  });

  // --- Archive extraction & carving ---
  app.post("/api/evidence/:id/extract", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const path = wslPath(join(EVIDENCE_DIR, row.stored));
    const method = S(req.body?.method, "binwalk"); // binwalk, foremost, scalpel
    
    let cmd = "";
    const extractId = `${row.id}_${Date.now()}`;
    const outDirWin = join(EVIDENCE_DIR, `extract_${extractId}`);
    const outDir = wslPath(outDirWin);
    
    try {
      if (method === "binwalk") {
        cmd = `mkdir -p ${shq(outDir)} && cd ${shq(outDir)} && binwalk -e ${shq(path)} 2>&1`;
      } else if (method === "foremost") {
        cmd = `mkdir -p ${shq(outDir)} && foremost -i ${shq(path)} -o ${shq(outDir)} 2>&1`;
      } else if (method === "scalpel") {
        cmd = `mkdir -p ${shq(outDir)} && scalpel -o ${shq(outDir)} ${shq(path)} 2>&1`;
      } else {
        return reply.code(400).send({ error: "unknown method" });
      }
      
      const r = await runWsl(cmd, 60000);
      
      // List extracted files
      const listR = await runWsl(`find ${shq(outDir)} -type f 2>/dev/null | head -50`, 5000);
      const files = listR.ok ? listR.out.trim().split("\n").filter(Boolean) : [];
      
      // Flag hunt on extracted files
      let extractedFlags = [];
      for (const f of files.slice(0, 20)) {
        const catR = await runWsl(`cat ${shq(f)} 2>/dev/null | head -200`, 3000);
        if (catR.ok && catR.out) {
          const flags = hunt(`extract ${method} ${row.name}`, catR.out, {});
          extractedFlags.push(...flags);
        }
      }
      
      return {
        method,
        outputDir: outDirWin,
        extractedFiles: files.length,
        files: files.slice(0, 20),
        flagsFound: extractedFlags,
        rawOutput: r.ok ? r.out.slice(0, 2000) : r.err?.slice(0, 1000)
      };
    } catch (err) {
      return reply.code(500).send({ error: String(err.message || err) });
    }
  });

  // --- Network capture analysis ---
  app.post("/api/evidence/:id/pcap", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const path = wslPath(join(EVIDENCE_DIR, row.stored));
    
    async function runCheck(name, cmd, timeout = 15000) {
      const r = await runWsl(cmd, timeout);
      return {
        tool: name,
        ok: r.ok && !/not found|command not found/i.test(r.err + r.out),
        output: r.ok ? r.out.trim() : null,
        error: r.ok ? null : (r.err || r.out).slice(0, 500)
      };
    }

    const checks = await Promise.all([
      runCheck("tshark-protocols", `tshark -r ${shq(path)} -q -z io,phs 2>&1 | head -30`, 15000),
      runCheck("tshark-http-objects", `tshark -r ${shq(path)} --export-objects http,/tmp/http_objects_${row.id} 2>&1 && ls -la /tmp/http_objects_${row.id} 2>/dev/null | head -20`, 15000),
      runCheck("tshark-conversations", `tshark -r ${shq(path)} -q -z conv,ip 2>&1 | head -30`, 15000),
      runCheck("strings-flag-hunt", `strings ${shq(path)} 2>&1 | grep -iE 'flag\\{|password|secret|key|token' | head -20`, 8000)
    ]);
    
    const hasTshark = checks.some(r => r.tool === "tshark-protocols" && r.ok);
    
    return {
      available: hasTshark,
      checks,
      summary: hasTshark ? "PCAP analysis complete" : "tshark not available in Kali"
    };
  });

  // --- Crypto analysis helpers ---
  app.post("/api/evidence/:id/crypto", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const buf = readFileSync(join(EVIDENCE_DIR, row.stored));
    const text = buf.toString("latin1");
    
    const findings = {
      rsaKeys: [],
      eccKeys: [],
      pgpKeys: [],
      certificates: [],
      hashes: [],
      jwt: [],
      base64Blobs: [],
      hexBlobs: []
    };
    
    const latin = text;
    
    // RSA private keys
    const pemRe = /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]{0,400}?-----/g;
    let m;
    while ((m = pemRe.exec(latin)) && findings.rsaKeys.length < 10) {
      findings.rsaKeys.push({ offset: m.index, preview: m[0].slice(0, 80) + "..." });
    }
    
    // Certificates
    const certRe = /-----BEGIN CERTIFICATE-----[\s\S]{0,1000}?-----/g;
    while ((m = certRe.exec(latin)) && findings.certificates.length < 10) {
      findings.certificates.push({ offset: m.index, preview: m[0].slice(0, 80) + "..." });
    }
    
    // JWT tokens
    const jwtRe = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
    while ((m = jwtRe.exec(latin)) && findings.jwt.length < 10) {
      const parts = m[0].split(".");
      try {
        const header = JSON.parse(Buffer.from(parts[0], "base64").toString());
        findings.jwt.push({ offset: m.index, token: m[0].slice(0, 60) + "...", header });
      } catch {
        findings.jwt.push({ offset: m.index, token: m[0].slice(0, 60) + "..." });
      }
    }
    
    // Long base64 blobs (potential encrypted data)
    const b64Re = /\b[A-Za-z0-9+/]{100,}={0,2}\b/g;
    while ((m = b64Re.exec(latin)) && findings.base64Blobs.length < 20) {
      findings.base64Blobs.push({ offset: m.index, length: m[0].length, preview: m[0].slice(0, 60) + "..." });
    }
    
    // Long hex blobs
    const hexRe = /\b[0-9a-fA-F]{64,}\b/g;
    while ((m = hexRe.exec(latin)) && findings.hexBlobs.length < 20) {
      findings.hexBlobs.push({ offset: m.index, length: m[0].length, preview: m[0].slice(0, 60) + "..." });
    }
    
    // Hashes (MD5, SHA1, SHA256)
    const hashRe = /\b[a-fA-F0-9]{32}\b|\b[a-fA-F0-9]{40}\b|\b[a-fA-F0-9]{64}\b/g;
    while ((m = hashRe.exec(latin)) && findings.hashes.length < 30) {
      const len = m[0].length;
      let type = "unknown";
      if (len === 32) type = "MD5";
      else if (len === 40) type = "SHA1";
      else if (len === 64) type = "SHA256";
      findings.hashes.push({ offset: m.index, hash: m[0], type });
    }
    
    return { findings, fileSize: buf.length };
  });

  // --- Image deep analysis ---
  app.post("/api/evidence/:id/image", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const path = wslPath(join(EVIDENCE_DIR, row.stored));
    
    const checks = [];
    
    // exiftool full
    checks.push(runWsl(`exiftool ${shq(path)} 2>&1`, 10000).then(r => ({
      tool: "exiftool-full",
      ok: r.ok && !/not found|command not found/i.test(r.err + r.out),
      output: r.ok ? r.out.trim() : null,
      error: r.ok ? null : (r.err || r.out).slice(0, 500)
    })));
    
    // identify (ImageMagick)
    checks.push(runWsl(`identify -verbose ${shq(path)} 2>&1 | head -60`, 10000).then(r => ({
      tool: "identify",
      ok: r.ok && !/not found|command not found/i.test(r.err + r.out),
      output: r.ok ? r.out.trim() : null,
      error: r.ok ? null : (r.err || r.out).slice(0, 500)
    })));
    
    // stegdetect (JPEG)
    checks.push(runWsl(`stegdetect ${shq(path)} 2>&1`, 8000).then(r => ({
      tool: "stegdetect",
      ok: r.ok && !/not found|command not found/i.test(r.err + r.out),
      output: r.ok ? r.out.trim() : null,
      error: r.ok ? null : (r.err || r.out).slice(0, 500)
    })));
    
    // file with more detail
    checks.push(runWsl(`file -b ${shq(path)} 2>&1`, 5000).then(r => ({
      tool: "file-detailed",
      ok: r.ok && !/not found|command not found/i.test(r.err + r.out),
      output: r.ok ? r.out.trim() : null,
      error: r.ok ? null : (r.err || r.out).slice(0, 500)
    })));
    
    const results = await Promise.all(checks);
    
    return {
      checks: results,
      summary: "Image deep analysis complete"
    };
  });

  // --- Quick hash verification ---
  app.post("/api/evidence/:id/verify-hash", async (req, reply) => {
    const row = getRow(req.params.id);
    if (!row?.stored) return reply.code(404).send({ error: "not found" });
    const { hash, algorithm = "sha256" } = req.body;
    
    if (!hash) return reply.code(400).send({ error: "hash required" });
    
    const buf = readFileSync(join(EVIDENCE_DIR, row.stored));
    const computed = createHash(algorithm).update(buf).digest("hex");
    
    return {
      match: computed.toLowerCase() === hash.toLowerCase(),
      computed,
      expected: hash.toLowerCase(),
      algorithm
    };
  });
}

