import test from "node:test";
import assert from "node:assert/strict";
import { buildAllowlist, isAllowedHost, isAllowedOrigin, scrubEnv } from "../src/security.js";

const allow = buildAllowlist({ PORT: "4781", WEB_PORT: "5173" });

test("local hosts are allowed", () => {
  for (const h of ["localhost:4781", "127.0.0.1:5173", "[::1]:4781", "LOCALHOST:5173"]) {
    assert.equal(isAllowedHost(h, allow), true, h);
  }
});

test("DNS-rebinding style hosts are rejected", () => {
  for (const h of ["evil.example.com", "evil.example.com:4781", "localhost.evil.com:4781", "", undefined]) {
    assert.equal(isAllowedHost(h, allow), false, String(h));
  }
});

test("local web origins are allowed, other sites are rejected", () => {
  assert.equal(isAllowedOrigin("http://localhost:5173", allow), true);
  assert.equal(isAllowedOrigin("http://127.0.0.1:4781", allow), true);
  assert.equal(isAllowedOrigin("https://evil.example.com", allow), false);
  assert.equal(isAllowedOrigin("http://localhost:9999", allow), false);
  assert.equal(isAllowedOrigin("null", allow), false); // sandboxed iframes / file://
});

test("requests without Origin (curl, scripts) are allowed", () => {
  assert.equal(isAllowedOrigin(undefined, allow), true);
});

test("ALLOWED_ORIGINS extends both allowlists", () => {
  const a = buildAllowlist({ PORT: "4781", WEB_PORT: "5173", ALLOWED_ORIGINS: "http://192.168.56.1:5173" });
  assert.equal(isAllowedOrigin("http://192.168.56.1:5173", a), true);
  assert.equal(isAllowedHost("192.168.56.1:5173", a), true);
});

test("scrubEnv removes secrets but keeps normal variables", () => {
  const out = scrubEnv({ PATH: "/bin", HOME: "/home/x", OPENAI_API_KEY: "sk-1", GITHUB_TOKEN: "t", DB_PASSWORD: "p", SHELL: "/bin/bash" });
  assert.deepEqual(Object.keys(out).sort(), ["HOME", "PATH", "SHELL"]);
});