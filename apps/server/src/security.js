// Browser-origin protection for a local-first tool that exposes a shell.
//
// Threat: any website you visit can make your browser talk to
// http://127.0.0.1:4781 (WebSocket, fetch, form posts, DNS rebinding).
// "Bound to 127.0.0.1" does not stop that. These checks do:
//   * Origin allowlist  -> blocks cross-site fetch / WebSocket hijacking
//   * Host allowlist    -> blocks DNS rebinding
// Non-browser clients (curl, scripts, the server calling itself) send no
// Origin header and are allowed, as long as the Host header is a local one.

const LOOPBACK_NAMES = ["localhost", "127.0.0.1", "[::1]"];

function parseList(value) {
  return String(value || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function buildAllowlist(env = process.env) {
  const ports = [env.PORT || "4781", env.WEB_PORT || "5173"].map(String);
  const hosts = new Set();
  const origins = new Set();
  for (const name of LOOPBACK_NAMES) {
    for (const port of ports) {
      hosts.add(`${name}:${port}`);
      origins.add(`http://${name}:${port}`);
    }
  }
  // Extra entries for LAN / reverse-proxy use, e.g.
  // ALLOWED_ORIGINS=http://192.168.56.1:5173  ALLOWED_HOSTS=192.168.56.1:5173
  for (const o of parseList(env.ALLOWED_ORIGINS)) origins.add(o);
  for (const h of parseList(env.ALLOWED_HOSTS)) hosts.add(h);
  for (const o of parseList(env.ALLOWED_ORIGINS)) {
    try {
      hosts.add(new URL(o).host.toLowerCase());
    } catch {}
  }
  return { hosts, origins };
}

export function isAllowedHost(hostHeader, allow) {
  if (!hostHeader) return false;
  return allow.hosts.has(String(hostHeader).toLowerCase());
}

export function isAllowedOrigin(originHeader, allow) {
  if (originHeader === undefined || originHeader === "") return true; // non-browser client
  return allow.origins.has(String(originHeader).toLowerCase());
}

export function registerSecurity(app, env = process.env) {
  const allow = buildAllowlist(env);

  app.addHook("onRequest", async (req, reply) => {
    if (!isAllowedHost(req.headers.host, allow)) {
      return reply.code(403).send({ error: "forbidden host" });
    }
    if (!isAllowedOrigin(req.headers.origin, allow)) {
      return reply.code(403).send({ error: "forbidden origin" });
    }
  });

  return allow;
}

// Keep secrets out of the interactive shell. The shell inherits the server's
// environment by default, which would hand API keys to every terminal tab
// (and to anything running in it).
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i;
export function scrubEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (!SECRET_NAME.test(k)) out[k] = v;
  }
  return out;
}

export function registerSecurityWS(app) {
  const allow = buildAllowlist();

  app.get("/ws/terminal", { websocket: true }, (socket, req) => {
    if (!isAllowedHost(req.headers.host, buildAllowlist())) {
      socket.close(4003, "forbidden host");
      return;
    }
    if (!isAllowedOrigin(req.headers.origin, buildAllowlist())) {
      socket.close(4003, "forbidden origin");
      return;
    }
    // The original handler will continue from terminal.js
  });
}
