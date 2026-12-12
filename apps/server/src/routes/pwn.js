// Pwn toolkit — checksec (pure-Node ELF parser + readelf enrichment),
// ROP gadgets, r2 functions, cyclic/offset helpers. WSL Kali best-effort:
// missing tools are reported, never fatal.
import db from "../db.js";
import { readFileSync, existsSync } from "fs";
import { execFile } from "child_process";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, "..", "..", "..", "..", "data");
const EVIDENCE_DIR = join(dataDir, "evidence");

const S = (v, d = "") => (typeof v === "string" ? v : d);

// ---------- pure-Node checksec (ELF32/64 little-endian) ----------
export function checksecNode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 52) return null;
  if (buf.readUInt32BE(0) !== 0x7f454c46) return null; // \x7fELF
  const is64 = buf[4] === 2;
  const le = buf[5] === 1;
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const u64 = (o) =>
    le ? Number(buf.readBigUInt64LE(o)) : Number(buf.readBigUInt64BE(o));

  const e_type = u16(16);
  const e_machine = u16(18);
  const arch =
    e_machine === 0x3e
      ? "x86-64"
      : e_machine === 0x03
        ? "x86"
        : e_machine === 0xb7
          ? "aarch64"
          : e_machine === 0x28
            ? "arm"
            : `machine 0x${e_machine.toString(16)}`;

  let phoff, phentsize, phnum;
  if (is64) {
    phoff = u64(32);
    phentsize = u16(54);
    phnum = u16(56);
  } else {
    phoff = u32(28);
    phentsize = u16(42);
    phnum = u16(44);
  }

  let nx = false;
  let hasStack = false;
  let relro = false;
  let bindNow = false;
  let dynamic = null; // { offset, filesz }

  for (let i = 0; i < phnum; i++) {
    const off = phoff + i * phentsize;
    if (off + phentsize > buf.length) break;
    const p_type = u32(off);
    if (is64) {
      const p_flags = u32(off + 4);
      if (p_type === 0x6474e551) {
        // PT_GNU_STACK
        hasStack = true;
        if (!(p_flags & 1)) nx = true;
      } else if (p_type === 0x6474e552) relro = true; // PT_GNU_RELRO
      else if (p_type === 2)
        dynamic = { offset: u64(off + 8), filesz: u64(off + 32) };
    } else {
      const p_flags = u32(off + 24);
      if (p_type === 0x6474e551) {
        hasStack = true;
        if (!(p_flags & 1)) nx = true;
      } else if (p_type === 0x6474e552) relro = true;
      else if (p_type === 2)
        dynamic = { offset: u32(off + 4), filesz: u32(off + 16) };
    }
  }

  // BIND_NOW → full RELRO (DT_BIND_NOW / DT_FLAGS DF_BIND_NOW / DT_FLAGS_1 DF_1_NOW)
  if (dynamic && dynamic.offset + dynamic.filesz <= buf.length) {
    const step = is64 ? 16 : 8;
    for (let o = dynamic.offset; o + step <= dynamic.offset + dynamic.filesz; o += step) {
      const tag = is64 ? Number(buf.readBigInt64LE(o)) : u32(o);
      if (tag === 0) break; // DT_NULL
      if (tag === 8) bindNow = true; // DT_BIND_NOW
      if (tag === 30) {
        // DT_FLAGS
        const val = is64 ? Number(buf.readBigUInt64LE(o + 8)) : u32(o + 4);
        if (val & 0x8) bindNow = true; // DF_BIND_NOW
      }
      if (tag === 0x6ffffffb) {
        // DT_FLAGS_1
        const val = is64 ? Number(buf.readBigUInt64LE(o + 8)) : u32(o + 4);
        if (val & 0x1) bindNow = true; // DF_1_NOW
      }
    }
  }

  const canary = buf.includes("__stack_chk_fail");
  return {
    arch,
    bits: is64 ? 64 : 32,
    pie: e_type === 3, // ET_DYN
    type: e_type === 2 ? "EXEC (no-PIE)" : e_type === 3 ? "DYN (PIE)" : `0x${e_type}`,
    nx: hasStack ? nx : null, // no PT_GNU_STACK → old binary, NX unknown
    relro: relro ? (bindNow ? "full" : "partial") : "no",
    canary,
  };
}

// ---------- WSL helpers (args array — no shell interpolation) ----------
function wsl(args, { timeout = 20000, maxBuffer = 8 * 1024 * 1024, binary = false } = {}) {
  return new Promise((resolve) => {
    execFile(
      "wsl.exe",
      ["-d", "kali-linux", "--", ...args],
      { timeout, maxBuffer, encoding: binary ? "buffer" : "utf8" },
      (error, stdout, stderr) => {
        resolve({
          ok: !error && (binary ? !!(stdout && stdout.length) : !!String(stdout || "").trim()),
          out: binary ? stdout : String(stdout || ""),
          err: error
            ? String(error.message || error).slice(0, 300)
            : String(stderr || "").slice(0, 300),
        });
      }
    );
  });
}

// tool availability — direct `which` exec (NO shell: WSL pre-expands $vars
// inside bash -c args on this machine, which broke `"$t"` loop probes)
let toolsCache = { at: 0, tools: null };
async function detectTools() {
  if (toolsCache.tools && Date.now() - toolsCache.at < 60000) {
    return toolsCache.tools;
  }
  const probe = await wsl(
    ["which", "readelf", "ROPgadget", "r2", "gdb", "checksec", "objdump"],
    { timeout: 10000 }
  );
  const found = new Set(
    probe.out
      .split("\n")
      .map((s) => s.trim().split("/").pop())
      .filter(Boolean)
  );
  const tools = {
    readelf: found.has("readelf"),
    ropgadget: found.has("ROPgadget"),
    r2: found.has("r2"),
    gdb: found.has("gdb"),
    checksec: found.has("checksec"),
    objdump: found.has("objdump"),
    ghidra: false, // headless launcher never on PATH — reported as unavailable
  };
  toolsCache = { at: Date.now(), tools };
  return tools;
}

// Windows path → WSL mount path (C:\x\y → /mnt/c/x/y)
function winToWsl(p) {
  const m = String(p).match(/^([A-Za-z]):[\\/](.*)$/);
  if (!m) return null;
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}`;
}

// WSL path whitelist — prevents any injection into bash -lc strings
const SAFE_WSL_PATH = /^[\w./ -]+$/;

function wslPathForEvidence(stored) {
  const win = join(EVIDENCE_DIR, stored);
  return winToWsl(win);
}

// ---------- routes ----------
export default async function registerPwnRoutes(app) {
  app.get("/api/pwn/tools", async () => {
    return { tools: await detectTools() };
  });

  // cyclic de Bruijn pattern (pwntools-compatible: unique 4-byte chunks)
  app.post("/api/pwn/cyclic", async (req, reply) => {
    const length = Math.min(Math.max(Number(req.body?.length) || 64, 4), 4096);
    const alpha = "abcdefghijklmnopqrstuvwxyz";
    let out = "";
    outer: for (const a of alpha)
      for (const b of alpha)
        for (const c of alpha)
          for (const d of alpha) {
            out += a + b + c + d;
            if (out.length >= length) break outer;
          }
    return { length, pattern: out.slice(0, length) };
  });

  // find the offset of a crashed value inside a cyclic pattern
  app.post("/api/pwn/offset", async (req) => {
    const needle = S(req.body?.needle).trim();
    const length = Math.min(Math.max(Number(req.body?.length) || 4096, 4), 4096);
    if (!needle) return { offset: -1, pattern: null };
    // register dumps come as hex ("6161616c") — decode when it clearly is one
    let probe = needle.slice(0, 4);
    if (
      needle.length >= 8 &&
      needle.length % 2 === 0 &&
      /^[0-9a-fA-F]+$/.test(needle)
    ) {
      probe = Buffer.from(needle.slice(0, 8), "hex").toString("latin1");
    }
    const alpha = "abcdefghijklmnopqrstuvwxyz";
    let pattern = "";
    outer: for (const a of alpha)
      for (const b of alpha)
        for (const c of alpha)
          for (const d of alpha) {
            pattern += a + b + c + d;
            if (pattern.length >= length) break outer;
          }
    pattern = pattern.slice(0, length);
    let idx = pattern.indexOf(probe);
    if (idx < 0 && probe === needle.slice(0, 4)) idx = pattern.indexOf(needle);
    return { offset: idx, probe, pattern };
  });

  // full pwn analysis of an evidence file (or an explicit WSL path)
  app.post("/api/pwn/analyze", async (req, reply) => {
    const evidenceId = Number(req.body?.evidenceId);
    const rawPath = S(req.body?.path);

    let buf = null;
    let label = "";
    let wslPath = null;

    if (Number.isFinite(evidenceId) && evidenceId > 0) {
      const ev = db
        .prepare("SELECT * FROM evidence WHERE id = ? AND deleted_at IS NULL")
        .get(evidenceId);
      if (!ev?.stored || !existsSync(join(EVIDENCE_DIR, ev.stored))) {
        return reply.code(404).send({ error: "evidence not found" });
      }
      buf = readFileSync(join(EVIDENCE_DIR, ev.stored));
      label = ev.name || `evidence #${evidenceId}`;
      wslPath = wslPathForEvidence(ev.stored);
    } else if (rawPath) {
      if (!rawPath.startsWith("/") || !SAFE_WSL_PATH.test(rawPath)) {
        return reply
          .code(400)
          .send({ error: "path must be a plain absolute WSL path" });
      }
      const check = await wsl(
        ["bash", "-lc", `test -f '${rawPath}' && echo yes`],
        { timeout: 8000 }
      );
      if (!check.out.includes("yes")) {
        return reply.code(404).send({ error: "file not found in WSL" });
      }
      const cat = await wsl(["cat", "--", rawPath], {
        timeout: 30000,
        maxBuffer: 34 * 1024 * 1024,
        binary: true,
      });
      if (!cat.ok) return reply.code(502).send({ error: cat.err || "cat failed" });
      buf = cat.out; // raw bytes
      label = rawPath;
      wslPath = rawPath;
    } else {
      return reply.code(400).send({ error: "evidenceId or path required" });
    }

    const checksec = checksecNode(buf);
    const tools = await detectTools();
    const errors = [];

    // parallel enrichment — each tool independently best-effort
    const [readelfR, gadgetR, r2R] = await Promise.all([
      tools.readelf && wslPath
        ? wsl(
            [
              "bash",
              "-lc",
              `readelf -hW -lW -dW -- '${wslPath}' 2>/dev/null | head -120`,
            ],
            { timeout: 25000 }
          )
        : Promise.resolve({ ok: false, out: "", err: "readelf unavailable" }),
      tools.ropgadget && wslPath
        ? wsl(["ROPgadget", "--binary", wslPath, "--nojop"], {
            timeout: 40000,
            maxBuffer: 4 * 1024 * 1024,
          })
        : Promise.resolve({ ok: false, out: "", err: "ROPgadget unavailable" }),
      tools.r2 && wslPath
        ? wsl(
            [
              "bash",
              "-lc",
              `r2 -e scr.color=0 -e bin.cache=true -A -q -c 'afl' -- '${wslPath}' 2>/dev/null | head -60`,
            ],
            { timeout: 60000, maxBuffer: 2 * 1024 * 1024 }
          )
        : Promise.resolve({ ok: false, out: "", err: "r2 unavailable" }),
    ]);

    if (!readelfR.ok && tools.readelf) errors.push(`readelf: ${readelfR.err}`);
    if (!gadgetR.ok && tools.ropgadget)
      errors.push(`ROPgadget: ${gadgetR.err}`);
    if (!r2R.ok && tools.r2) errors.push(`r2: ${r2R.err}`);

    const gadgetLines = gadgetR.ok
      ? gadgetR.out
          .split("\n")
          .filter((l) => l.trim())
          .slice(0, 80)
      : [];
    const funcLines = r2R.ok
      ? r2R.out
          .split("\n")
          .filter((l) => l.trim())
          .slice(0, 60)
      : [];

    return {
      label,
      wslPath,
      size: buf.length,
      isElf: !!checksec,
      checksec,
      tools,
      readelf: readelfR.ok ? readelfR.out : null,
      readelfErr: readelfR.ok ? null : readelfR.err,
      gadgets: gadgetLines,
      gadgetErr: gadgetR.ok ? null : gadgetR.err,
      functions: funcLines,
      functionErr: r2R.ok ? null : r2R.err,
      errors,
    };
  });
}
