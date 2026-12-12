// Live web-challenge reverse proxy.
// Serves challenge traffic under /proxy/<challengeId>/... so the UI can embed
// it in an iframe (challenges send X-Frame-Options: DENY — we strip that and
// rewrite every root-relative/absolute URL back through the proxy).
import db from "../db.js";
import { hunt } from "../flags.js";

const logs = new Map(); // challengeId -> entries[] (newest first)
const MAX_LOG = 120;
const jars = new Map(); // challengeId -> Map<cookieName, value> (shared with repeater)
// ad-hoc targets typed into the web address bar (negative ids, single slot -1)
const customTargets = new Map();
const tlLast = new Map(); // challengeId -> { cmd, t } (timeline dedupe)
let tlCount = 0;
const STATIC_RE =
  /\.(?:css|js|mjs|map|png|jpe?g|gif|svg|ico|woff2?|ttf|otf|eot|mp[34]|webm|wav)(?:[?#]|$)/i;

const HOP = new Set([
  "host", "connection", "content-length", "accept-encoding",
  "transfer-encoding", "keep-alive", "upgrade", "te", "trailer",
]);
const STRIP_RESP = new Set([
  "x-frame-options", "content-security-policy", "content-security-policy-report-only",
  "content-length", "content-encoding", "transfer-encoding", "connection",
  "keep-alive", "set-cookie",
]);

function targetBase(ch) {
  const u = String(ch.url || "").trim();
  if (/^https?:\/\//i.test(u)) return u.replace(/\/+$/, "");
  const m = String(ch.infra || "").match(/https?:\/\/[^\s)\]"']+/i);
  if (m) return m[0].replace(/[.,;]+$/, "").replace(/\/+$/, "");
  return null;
}

function pushLog(id, entry) {
  let arr = logs.get(id);
  if (!arr) {
    arr = [];
    logs.set(id, arr);
  }
  arr.unshift(entry);
  if (arr.length > MAX_LOG) arr.length = MAX_LOG;
}

// --- session cookie jar: proxy absorbs Set-Cookie, /api/http/send reuses it ---
export function jarCookieHeader(id) {
  const m = jars.get(Number(id));
  if (!m || !m.size) return "";
  return [...m.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

export function absorbSetCookie(id, list) {
  if (!list || !list.length) return;
  let m = jars.get(id);
  if (!m) {
    m = new Map();
    jars.set(id, m);
  }
  for (const sc of list) {
    const first = String(sc).split(";")[0];
    const eq = first.indexOf("=");
    if (eq < 1) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    let dead = /;\s*max-age=0\b/i.test(sc);
    const exp = /;\s*expires=([^;]+)/i.exec(sc);
    if (!dead && exp) {
      const t = Date.parse(exp[1]);
      dead = Number.isFinite(t) && t <= Date.now();
    }
    if (dead || value === "") m.delete(name);
    else {
      m.set(name, value);
      if (m.size > 60) m.delete(m.keys().next().value);
    }
  }
}

export function recentProxyEntries(id, n = 15) {
  return (logs.get(Number(id)) || []).slice(0, n);
}

// Durable attack-path entries → timeline table (AI context, writeup export,
// Timeline panel). Skips static assets; dedupes rapid repeats.
function recordTimeline(id, method, rest, status) {
  const isMutation = method !== "GET" && method !== "HEAD";
  if (!isMutation && STATIC_RE.test(rest)) return;
  const clean = String(rest).split("#")[0];
  const p = clean.length > 140 ? clean.slice(0, 140) + "…" : clean;
  const cmd = `web ${method} ${p} → ${status || "ERR"}`;
  const now = Date.now();
  const last = tlLast.get(id);
  if (last && last.cmd === cmd && now - last.t < 4000) return;
  tlLast.set(id, { cmd, t: now });
  try {
    db.prepare(
      "INSERT INTO timeline (session_id, challenge_id, command) VALUES ('web', ?, ?)"
    ).run(id, cmd);
    if (++tlCount % 100 === 0) {
      db.prepare(
        "DELETE FROM timeline WHERE id NOT IN (SELECT id FROM timeline ORDER BY id DESC LIMIT 5000)"
      ).run();
    }
  } catch {}
}

// Rewrite root-relative and target-absolute URLs so navigation stays inside
// /proxy/<id>/. Applied to HTML (attrs + inline JS), JS (fetch/xhr/location),
// and CSS (url()/@import).
function rewritePaths(buf, id, base, ctype) {
  const p = `/proxy/${id}`;
  const isHtml = /text\/html/i.test(ctype);
  const isJs = /javascript|ecmascript/i.test(ctype);
  const isCss = /text\/css/i.test(ctype);
  if (!isHtml && !isJs && !isCss) return buf;
  let s = buf.toString("utf8");
  if (base) s = s.split(base).join(p);

  if (isHtml) {
    s = s.replace(/(href|src|action|formaction|poster)\s*=\s*(["'])\//gi, `$1=$2${p}/`);
    s = s.replace(/(srcset\s*=\s*)(["'])([^"']*)/gi, (_m, pre, q, val) =>
      pre + q + val.replace(/(^|,\s*)\//g, `$1${p}/`)
    );
    s = s.replace(/url\(\s*(["']?)\//gi, `url($1${p}/`);
    s = s.replace(/(<base\s[^>]*href\s*=\s*)(["'])\//gi, `$1$2${p}/`);
    s = s.replace(/(content\s*=\s*["'][^"']*url\s*=\s*)(["']?)\//gi, `$1$2${p}/`);
  }
  if (isHtml || isJs) {
    s = s.replace(/(fetch\s*\(\s*)(["'])\//g, `$1$2${p}/`);
    s = s.replace(/(\.open\s*\(\s*["'][A-Za-z]+["']\s*,\s*)(["'])\//g, `$1$2${p}/`);
    s = s.replace(/(location\.(?:href|assign|replace)\s*(?:\(\s*)?)(["'])\//gi, `$1$2${p}/`);
    s = s.replace(/(window\.location\s*=\s*)(["'])\//gi, `$1$2${p}/`);
  }
  if (isCss) {
    s = s.replace(/url\(\s*(["']?)\//gi, `url($1${p}/`);
    s = s.replace(/(@import\s+)(["'])\//g, `$1$2${p}/`);
  }
  return Buffer.from(s, "utf8");
}

async function proxyHandler(req, reply) {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id === 0) return reply.code(400).send({ error: "bad id" });
  let base;
  if (id < 0) {
    base = customTargets.get(id) || null;
    if (!base) {
      return reply
        .code(400)
        .send({ error: "no custom target — POST /api/proxy/target { url } first" });
    }
  } else {
    const ch = db
      .prepare("SELECT * FROM challenges WHERE id = ? AND deleted_at IS NULL")
      .get(id);
    if (!ch) return reply.code(404).send({ error: "challenge not found" });
    base = targetBase(ch);
    if (!base) {
      return reply
        .code(400)
        .send({ error: "challenge has no http URL — set url or include http://... in infra" });
    }
  }

  // rebuild upstream path from the raw URL (preserves encoding + query)
  const marker = `/proxy/${id}`;
  const raw = req.raw.url || "";
  const idx = raw.indexOf(marker);
  let rest = idx >= 0 ? raw.slice(idx + marker.length) : "/";
  if (!rest) rest = "/";
  if (rest[0] !== "/" && rest[0] !== "?") rest = "/" + rest;
  if (rest[0] === "?") rest = "/" + rest;
  const upstream = base + rest;

  const method = req.method.toUpperCase();
  const fwd = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (HOP.has(k.toLowerCase())) continue;
    fwd[k] = v;
  }
  if (fwd.origin) fwd.origin = base;
  if (fwd.referer) {
    fwd.referer = String(fwd.referer).replace(/^https?:\/\/[^/]+\/proxy\/-?\d+/, base);
  }
  // browser didn't send cookies (cleared/private) → fall back to server jar
  const jarC = jarCookieHeader(id);
  if (jarC && !("cookie" in fwd)) fwd.cookie = jarC;
  const reqCtype = fwd["content-type"] || "";

  let body;
  if (method !== "GET" && method !== "HEAD") {
    const b = req.body;
    if (b == null || b === "") body = undefined;
    else if (Buffer.isBuffer(b)) body = b;
    else if (typeof b === "string") body = b.length ? b : undefined;
    else body = JSON.stringify(b); // application/json was parsed by Fastify
  }
  let reqBody;
  if (body != null) {
    const s = Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
    if (s) reqBody = s.length > 2000 ? s.slice(0, 2000) + "…" : s;
  }
  const logExtra = { body: reqBody, ctype: reqCtype || undefined };

  const t0 = Date.now();
  let res;
  try {
    res = await fetch(upstream, {
      method,
      headers: fwd,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    pushLog(id, { t: t0, method, path: rest, status: 0, ms: Date.now() - t0, size: 0, ...logExtra });
    if (id > 0) recordTimeline(id, method, rest, 0);
    return reply
      .code(502)
      .type("text/plain; charset=utf-8")
      .send(`proxy error: ${e.message || e}\nupstream: ${upstream}`);
  }

  const ms = Date.now() - t0;
  const ctype = res.headers.get("content-type") || "";
  let payload = Buffer.from(await res.arrayBuffer());
  payload = rewritePaths(payload, id, base, ctype);

  // flag auto-hunter: scan text-ish responses (HTML/JS often hide flags)
  if (
    /text\/|json|javascript|xml|svg/i.test(ctype) &&
    payload.length <= 2_000_000
  ) {
    try {
      hunt(`web ${method} ${rest}`, payload.toString("utf8"), {
        challengeId: id > 0 ? id : null,
      });
    } catch {}
  }

  res.headers.forEach((v, k) => {
    const lk = k.toLowerCase();
    if (STRIP_RESP.has(lk)) return;
    if (lk === "location") {
      let loc = v;
      if (loc.startsWith(base)) loc = marker + loc.slice(base.length);
      else if (loc.startsWith("/")) loc = marker + loc;
      else if (/^https?:\/\//i.test(loc)) {
        try {
          const u = new URL(loc);
          if (u.origin === new URL(base).origin) loc = `${marker}${u.pathname}${u.search}`;
        } catch {}
      }
      reply.header("location", loc);
      return;
    }
    reply.header(k, v);
  });

  const getSetCookie =
    typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  if (getSetCookie.length) {
    absorbSetCookie(id, getSetCookie);
    const fixed = getSetCookie.map((sc) => {
      let s = sc.replace(/;\s*Path=[^;]*/i, `; Path=${marker}`);
      if (!/;\s*Path=/i.test(s)) s += `; Path=${marker}`;
      s = s.replace(/;\s*Domain=[^;]*/i, "");
      return s;
    });
    reply.header("set-cookie", fixed);
  }

  pushLog(id, {
    t: t0,
    method,
    path: rest,
    status: res.status,
    ms,
    size: payload.length,
    ...logExtra,
  });
  if (id > 0) recordTimeline(id, method, rest, res.status);

  reply.header("cache-control", "no-store");
  return reply.code(res.status).send(payload);
}

export default async function registerProxyRoutes(app) {
  // Encapsulated: only /proxy/* routes get raw-body parsers so requests are
  // forwarded byte-for-byte (the challenge app decides what's valid JSON).
  await app.register(async (instance) => {
    instance.removeAllContentTypeParsers();
    const raw = (_req, body, done) => done(null, body);
    instance.addContentTypeParser("application/json", { parseAs: "buffer" }, raw);
    instance.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "buffer" }, raw);
    instance.addContentTypeParser("*", { parseAs: "buffer" }, raw);
    instance.all("/proxy/:id", proxyHandler);
    instance.all("/proxy/:id/*", proxyHandler);
  });

  app.get("/api/proxy/:id/log", async (req) => {
    const id = Number(req.params.id);
    return { entries: Number.isFinite(id) ? logs.get(id) || [] : [] };
  });

  app.delete("/api/proxy/:id/log", async (req) => {
    logs.delete(Number(req.params.id));
    return { ok: true };
  });

  // Register the URL typed into the web address bar as a browseable target.
  // Uses negative ids (/proxy/-1/…) so request log, cookies, repeater and
  // URL rewriting all keep working for arbitrary hosts.
  app.post("/api/proxy/target", async (req, reply) => {
    const { url } = req.body || {};
    const u = String(url || "").trim();
    if (!/^https?:\/\//i.test(u)) return reply.code(400).send({ error: "http(s) URL required" });
    let origin;
    try {
      origin = new URL(u).origin;
    } catch {
      return reply.code(400).send({ error: "bad URL" });
    }
    customTargets.set(-1, origin);
    return { id: -1, base: origin };
  });

  app.delete("/api/proxy/target", async () => {
    customTargets.delete(-1);
    return { ok: true };
  });
}
