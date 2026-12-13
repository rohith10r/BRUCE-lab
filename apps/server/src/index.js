import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import apiRoutes from "./routes/api.js";
import registerTerminalWS from "./terminal.js";
import registerAIRoutes from "./ai.js";
import registerDockerRoutes from "./docker.js";
import registerScanRoutes from "./scans.js";
import { registerMcpRoutes, shutdown as shutdownMcp } from "./mcp.js";
import registerProxyRoutes from "./routes/proxy.js";
import registerForensicsRoutes from "./routes/forensics.js";
import registerPwnRoutes from "./routes/pwn.js";
import registerReconRoutes from "./routes/recon.js";
import registerRagRoutes from "./routes/rag.js";
import registerAutomationsRoutes from "./automations.js";
import registerTrashRoutes from "./trash.js";
import registerBackupRoutes from "./backup.js";
import { registerFlagEvents } from "./flags.js";
import { registerSecurity, buildAllowlist } from "./security.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const publicDir = join(__dirname, "..", "public");
const isProd = process.env.NODE_ENV === "production";

export async function createApp() {
  const app = Fastify({ logger: { level: "warn" } });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (buildAllowlist().origins.has(String(origin).toLowerCase())) return cb(null, true);
      return cb(null, false);
    },
  });
  await app.register(websocket);

  if (isProd) {
    await app.register(fastifyStatic, {
      root: publicDir,
      prefix: "/",
      decorateReply: false,
    });
  }

  // Allow DELETE/PUT with content-type: application/json and an empty body
  // (Fastify otherwise rejects with FST_ERR_CTP_EMPTY_JSON_BODY).
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (req, body, done) => {
      if (!body || !String(body).trim()) return done(null, {});
      try {
        done(null, JSON.parse(body));
      } catch (err) {
        err.statusCode = 400;
        done(err);
      }
    }
  );

  // Security: Host/Origin allowlist for all HTTP requests
  app.addHook("onRequest", async (req, reply) => {
    const allow = buildAllowlist();
    if (!req.headers.host || !allow.hosts.has(String(req.headers.host).toLowerCase())) {
      return reply.code(403).send({ error: "forbidden host" });
    }
    const origin = req.headers.origin;
    if (origin && !allow.origins.has(String(origin).toLowerCase())) {
      return reply.code(403).send({ error: "forbidden origin" });
    }
  });

await app.register(apiRoutes);
await app.register(registerTrashRoutes);
await app.register(registerBackupRoutes);
await app.register(registerTerminalWS);
await app.register(registerAIRoutes);
await app.register(registerDockerRoutes);
await app.register(registerScanRoutes);
await app.register(registerMcpRoutes);
await app.register(registerProxyRoutes);
await app.register(registerForensicsRoutes);
await app.register(registerPwnRoutes);
await app.register(registerReconRoutes);
await app.register(registerRagRoutes);
await app.register(registerAutomationsRoutes);
registerFlagEvents(app);

app.get("/api/health", async () => ({ ok: true, ts: Date.now() }));

function cleanup() {
  try {
    shutdownMcp();
  } catch {}
}
process.on("SIGINT", () => {
  cleanup();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});

return app;
}

const PORT = process.env.PORT || 4781;
const HOST = process.env.HOST || "127.0.0.1";
const app = await createApp();
await app.ready();
app.listen({ port: PORT, host: HOST }).catch((err) => {
  console.error(err);
  process.exit(1);
});

console.log(`bruce-lab server → http://localhost:${PORT} (bound ${HOST})`);

