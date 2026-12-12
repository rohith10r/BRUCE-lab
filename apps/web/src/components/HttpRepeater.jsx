import React, { useState, useEffect } from "react";
import {
  Send,
  ClipboardPlus,
  Loader2,
  History,
  Crosshair,
  Zap,
} from "lucide-react";
import { api } from "../api.js";

const SAMPLE = `GET / HTTP/1.1
Host: example.com

`;

const WORDLISTS = {
  paths: [
    "admin","login","dashboard","api","api/v1","robots.txt","sitemap.xml",
    ".git",".git/config",".env",".htaccess",".DS_Store","server-status",
    "backup","backup.zip","dump.sql","db.sql","config.php.bak","wp-admin",
    "wp-login.php","phpinfo.php","info.php","test","debug","console",
    "upload","uploads","files","static","assets","images","hidden","secret",
    "private","tmp","temp","old","bak","actuator","actuator/env","swagger",
    "graphql",".well-known/security.txt","readme.md","LICENSE","server-info",
  ],
  sqli: [
    "'","\"","1' OR '1'='1","1 OR 1=1","admin'--","1'; WAITFOR DELAY '0:0:5'--",
    "' UNION SELECT NULL--","1' AND SLEEP(5)--","') OR ('1'='1",
    "1' ORDER BY 10--","' OR ''='",
  ],
  xss: [
    "<script>alert(1)</script>", "\"><img src=x onerror=alert(1)>",
    "<svg onload=alert(1)>", "{{7*7}}", "${7*7}", "javascript:alert(1)",
    "<iframe src=javascript:alert(1)>",
  ],
  lfi: [
    "../../../../etc/passwd", "....//....//etc/passwd", "/etc/passwd",
    "..%2f..%2f..%2fetc%2fpasswd", "..\\..\\..\\windows\\win.ini",
    "/proc/self/environ", "php://filter/convert.base64-encode/resource=index.php",
  ],
  cmdi: [
    "; ls", "| id", "$(id)", "`id`", "|| whoami", "& cat /etc/passwd",
    "%0aid", "'; sleep 5;",
  ],
};

const WL_LABELS = {
  paths: "paths (dir bust)",
  sqli: "sqli probes",
  xss: "xss probes",
  lfi: "lfi / traversal",
  cmdi: "command injection",
  custom: "custom…",
};

function parseRaw(raw, scheme) {
  const normalized = raw.replace(/\r\n/g, "\n");
  const nl = normalized.indexOf("\n");
  if (nl < 0) throw new Error("missing request line");
  const first = normalized.slice(0, nl).trim();
  const m = first.match(/^([A-Za-z]+)\s+(\S+)(?:\s+HTTP\/\d\.\d)?$/);
  if (!m) throw new Error("request line must look like: GET /path HTTP/1.1");
  const method = m[1].toUpperCase();
  const target = m[2];
  const rest = normalized.slice(nl + 1);
  const blank = rest.search(/\n\s*\n/);
  const headerBlock = blank >= 0 ? rest.slice(0, blank) : rest;
  const body = blank >= 0 ? rest.slice(blank).replace(/^\n\s*\n/, "") : "";
  const headers = {};
  for (const line of headerBlock.split("\n")) {
    if (!line.trim()) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  let url;
  if (/^https?:\/\//i.test(target)) url = target;
  else {
    const host = headers["Host"] || headers["host"];
    if (!host) throw new Error("need a Host header (or use an absolute URL)");
    url = `${scheme}://${host}${target.startsWith("/") ? target : "/" + target}`;
  }
  return { method, url, headers, body };
}

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem("ctf-http-history") || "[]");
  } catch {
    return [];
  }
}

export default function HttpRepeater({ onLog, challenge, incoming, onConsumed }) {
  const [tab, setTab] = useState("send");
  const [raw, setRaw] = useState(SAMPLE);
  const [scheme, setScheme] = useState("http");
  const [follow, setFollow] = useState(true);
  const [useJar, setUseJar] = useState(true);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState(null);
  const [sent, setSent] = useState(null);
  const [history, setHistory] = useState(loadHistory);
  const [showHistory, setShowHistory] = useState(false);
  // fuzzer
  const [fuzzRaw, setFuzzRaw] = useState(`GET /FUZZ HTTP/1.1\nHost: example.com\n\n`);
  const [fuzzList, setFuzzList] = useState("paths");
  const [custom, setCustom] = useState("");
  const [fuzzing, setFuzzing] = useState(false);
  const [fuzzErr, setFuzzErr] = useState("");
  const [fuzzRes, setFuzzRes] = useState(null);

  // request loaded from the Web section's request log
  useEffect(() => {
    if (!incoming) return;
    try {
      const lines = [
        `${(incoming.method || "GET").toUpperCase()} ${incoming.path || "/"} HTTP/1.1`,
      ];
      if (incoming.host) lines.push(`Host: ${incoming.host}`);
      if (incoming.ctype) lines.push(`Content-Type: ${incoming.ctype}`);
      let r = lines.join("\n") + "\n";
      if (incoming.body) r += "\n" + incoming.body;
      setRaw(r);
      setScheme(incoming.scheme || "http");
      setTab("send");
      setRes(null);
      setErr("");
    } catch {}
    onConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const infraIp = (challenge?.infra || "").match(
    /\b(?:\d{1,3}\.){3}\d{1,3}\b/
  )?.[0];

  function targetParts() {
    const infra = challenge?.infra || "";
    const ip = infra.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0];
    if (!ip) return null;
    const portM = infra.match(/(\d+)\/tcp/) || infra.match(/:(\d{2,5})/);
    const port = portM ? Number(portM[1]) : 80;
    const https = port === 443;
    const host = port === 80 || port === 443 ? ip : `${ip}:${port}`;
    return { ip, port, https, host };
  }

  function prefillTarget() {
    const t = targetParts();
    if (!t) return;
    setScheme(t.https ? "https" : "http");
    setRaw(`GET / HTTP/1.1\nHost: ${t.host}\n\n`);
    setFuzzRaw(`GET /FUZZ HTTP/1.1\nHost: ${t.host}\n\n`);
    setRes(null);
    setFuzzRes(null);
    setErr("");
    setFuzzErr("");
  }

  function pushHistory(entry) {
    const h = [entry, ...history.filter((x) => x.raw !== entry.raw)].slice(0, 15);
    setHistory(h);
    try {
      localStorage.setItem("ctf-http-history", JSON.stringify(h));
    } catch {}
  }

  async function send() {
    setErr("");
    setLoading(true);
    setRes(null);
    try {
      const req = parseRaw(raw, scheme);
      const out = await api("/http/send", {
        method: "POST",
        body: {
          url: req.url,
          method: req.method,
          headers: req.headers,
          body: req.body,
          redirect: follow ? "follow" : "manual",
          ...(useJar && challenge?.id ? { challenge_id: challenge.id } : {}),
        },
      });
      setRes(out);
      setSent(req);
      pushHistory({
        raw,
        scheme,
        status: out.status,
        at: new Date().toISOString().slice(11, 19),
      });
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function fuzz() {
    setFuzzErr("");
    setFuzzRes(null);
    setFuzzing(true);
    try {
      const req = parseRaw(fuzzRaw, scheme);
      const lines = (fuzzList === "custom" ? custom : (WORDLISTS[fuzzList] || []))
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const payloads = (fuzzList === "custom" ? lines : WORDLISTS[fuzzList]).slice(0, 300);
      if (!payloads.length) throw new Error("no payloads — pick a list or add custom lines");
      if (!req.url.includes("FUZZ") && !req.body.includes("FUZZ") &&
          !Object.values(req.headers).some((v) => v.includes("FUZZ")))
        throw new Error("put FUZZ somewhere: URL, body, or a header value");
      const out = await api("/http/fuzz", {
        method: "POST",
        body: {
          url: req.url,
          method: req.method,
          headers: req.headers,
          body: req.body,
          payloads,
        },
      });
      setFuzzRes(out.results);
    } catch (e) {
      setFuzzErr(e.message);
    } finally {
      setFuzzing(false);
    }
  }

  function logToBurp() {
    if (!res || !sent || !onLog) return;
    const headerLines = Object.entries(sent.headers)
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");
    const summary = [
      `# repeater ${new Date().toISOString().slice(0, 19)}`,
      `${sent.method} ${sent.url}`,
      headerLines,
      sent.body ? `\n${sent.body}` : "",
      `\n→ ${res.status} ${res.statusText || ""} · ${res.body?.length || 0}B`,
    ].join("\n");
    onLog(summary);
  }

  const anomaly =
    fuzzRes && fuzzRes.length > 1
      ? new Set(
          fuzzRes
            .filter(
              (r) =>
                r.status !== fuzzRes[0].status ||
                Math.abs((r.length || 0) - (fuzzRes[0].length || 0)) >
                  Math.max(40, fuzzRes[0].length * 0.2)
            )
            .map((r) => r.payload)
        )
      : new Set();

  return (
    <div className="card p-3">
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="label mr-auto">
          {tab === "send" ? "HTTP repeater" : "Fuzzer"}
        </span>
        <button
          onClick={() => setTab("send")}
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            tab === "send" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
          }`}
        >
          send
        </button>
        <button
          onClick={() => setTab("fuzz")}
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            tab === "fuzz" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
          }`}
          title="Payload fuzzing"
        >
          fuzz
        </button>
        <button
          onClick={() => setShowHistory((h) => !h)}
          className={`rounded p-1 ${showHistory ? "text-accent" : "text-muted hover:text-ink"}`}
          title="Request history (stored locally)"
        >
          <History size={11} />
        </button>
        <button
          onClick={prefillTarget}
          disabled={!infraIp}
          className="rounded p-1 text-muted hover:text-accent disabled:opacity-30"
          title={
            infraIp
              ? `Build request from ${infraIp}`
              : "challenge has no target IP in infra"
          }
        >
          <Crosshair size={11} />
        </button>
        <select
          value={scheme}
          onChange={(e) => setScheme(e.target.value)}
          className="rounded border border-edge bg-raised px-1 py-0.5 text-[10px] text-muted outline-none"
          title="scheme for relative targets"
        >
          <option value="http">http</option>
          <option value="https">https</option>
        </select>
        <button
          onClick={logToBurp}
          disabled={!res}
          className="text-[10px] text-muted hover:text-ok disabled:opacity-40"
          title="Append this request/response summary to Burp notes"
        >
          <ClipboardPlus size={11} className="mr-0.5 inline" />
          burp
        </button>
      </div>

      {showHistory && (
        <div className="mb-2 max-h-24 space-y-0.5 overflow-y-auto rounded border border-edge bg-raised p-1">
          {history.length === 0 && (
            <div className="px-1.5 py-1 text-[10px] text-muted">
              no history yet
            </div>
          )}
          {history.map((h, i) => (
            <button
              key={i}
              onClick={() => {
                setRaw(h.raw);
                setScheme(h.scheme || "http");
                setShowHistory(false);
                setRes(null);
                setErr("");
              }}
              className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left font-mono text-[10px] hover:bg-panel"
            >
              <span
                className={`rounded px-1 ${
                  h.status < 300
                    ? "bg-ok/15 text-ok"
                    : h.status < 400
                    ? "bg-warn/15 text-warn"
                    : "bg-bad/15 text-bad"
                }`}
              >
                {h.status}
              </span>
              <span className="flex-1 truncate text-muted">
                {h.raw.split("\n")[0]}
              </span>
              <span className="text-muted">{h.at}</span>
            </button>
          ))}
        </div>
      )}

      {tab === "send" ? (
        <>
          <textarea
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            spellCheck={false}
            placeholder={"GET / HTTP/1.1\nHost: target\n\n"}
            className="input mb-2 h-28 resize-none font-mono text-[11px]"
          />
          <div className="flex items-center gap-2">
            <button
              onClick={send}
              disabled={loading}
              className="btn btn-primary !py-1"
            >
              {loading ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Send size={12} />
              )}
              {loading ? "sending…" : "send"}
            </button>
            <label
              className="flex cursor-pointer items-center gap-1 text-[10px] text-muted"
              title="follow redirects vs show 3xx"
            >
              <input
                type="checkbox"
                checked={follow}
                onChange={(e) => setFollow(e.target.checked)}
                className="accent-accent"
              />
              follow redirects
            </label>
            {challenge?.id && (
              <label
                className="flex cursor-pointer items-center gap-1 text-[10px] text-muted"
                title="Attach session cookies captured by the Web proxy for this challenge (shared jar — login in the browser, replay here)"
              >
                <input
                  type="checkbox"
                  checked={useJar}
                  onChange={(e) => setUseJar(e.target.checked)}
                  className="accent-accent"
                />
                session jar
              </label>
            )}
            {err && (
              <span className="truncate text-[10px] text-bad">{err}</span>
            )}
            {res && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  res.status < 300
                    ? "bg-ok/15 text-ok"
                    : res.status < 400
                    ? "bg-warn/15 text-warn"
                    : "bg-bad/15 text-bad"
                }`}
              >
                {res.status} {res.statusText}
              </span>
            )}
            {res && (
              <span className="ml-auto font-mono text-[10px] text-muted">
                {Object.keys(res.headers || {}).length} hdrs ·{" "}
                {res.body?.length || 0}B{res.truncated ? " (cut)" : ""}
              </span>
            )}
          </div>
          {res && (
            <div className="mt-2 space-y-1.5">
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded bg-term px-2 py-1.5 font-mono text-[10px] text-muted">
                {Object.entries(res.headers || {})
                  .map(([k, v]) => `${k}: ${v}`)
                  .join("\n") || "(no headers)"}
              </pre>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-term px-2 py-1.5 font-mono text-[11px] text-ink">
                {res.body || "(empty body)"}
              </pre>
            </div>
          )}
        </>
      ) : (
        <>
          <textarea
            value={fuzzRaw}
            onChange={(e) => setFuzzRaw(e.target.value)}
            spellCheck={false}
            placeholder={"GET /FUZZ HTTP/1.1\nHost: target\n\n"}
            className="input mb-2 h-24 resize-none font-mono text-[11px]"
          />
          <div className="mb-2 flex items-center gap-1.5">
            <select
              value={fuzzList}
              onChange={(e) => setFuzzList(e.target.value)}
              className="rounded border border-edge bg-raised px-1.5 py-1 text-[10px] text-muted outline-none"
            >
              {Object.entries(WL_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <span className="font-mono text-[10px] text-muted">
              {fuzzList === "custom"
                ? custom.split("\n").filter((l) => l.trim()).length
                : WORDLISTS[fuzzList]?.length || 0}{" "}
              payloads
            </span>
            <button
              onClick={fuzz}
              disabled={fuzzing}
              className="btn btn-primary !ml-auto !py-1"
            >
              {fuzzing ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Zap size={12} />
              )}
              {fuzzing ? "fuzzing…" : "fuzz"}
            </button>
          </div>
          {fuzzList === "custom" && (
            <textarea
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder={"one payload per line\nadmin\n.git\n.env"}
              className="input mb-2 h-16 resize-none font-mono text-[11px]"
            />
          )}
          <p className="mb-1.5 text-[10px] text-muted">
            put <span className="font-mono text-accent">FUZZ</span> in the URL,
            body, or a header value — anomalies are highlighted
          </p>
          {fuzzErr && (
            <p className="mb-1.5 text-[10px] text-bad">{fuzzErr}</p>
          )}
          {fuzzRes && (
            <div className="max-h-56 overflow-y-auto rounded border border-edge">
              <table className="w-full text-left font-mono text-[10px]">
                <thead className="sticky top-0 bg-raised text-muted">
                  <tr>
                    <th className="px-2 py-1 font-medium">payload</th>
                    <th className="px-1 py-1 font-medium">status</th>
                    <th className="px-1 py-1 font-medium">len</th>
                    <th className="px-1 py-1 font-medium">ms</th>
                  </tr>
                </thead>
                <tbody>
                  {fuzzRes.map((r, i) => {
                    const hot = anomaly.has(r.payload) && i > 0;
                    return (
                      <tr
                        key={i}
                        className={`border-b border-edge/50 ${
                          hot ? "bg-accent/10" : ""
                        }`}
                      >
                        <td
                          className={`max-w-40 truncate px-2 py-1 ${
                            hot ? "text-accent" : "text-ink"
                          }`}
                          title={r.payload}
                        >
                          {r.payload}
                        </td>
                        <td
                          className={`px-1 py-1 ${
                            r.status === 0
                              ? "text-bad"
                              : r.status < 300
                              ? "text-ok"
                              : r.status < 400
                              ? "text-warn"
                              : "text-bad"
                          }`}
                        >
                          {r.status || "err"}
                        </td>
                        <td className="px-1 py-1 text-muted">{r.length}</td>
                        <td className="px-1 py-1 text-muted">{r.timeMs}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="bg-raised px-2 py-1 text-[10px] text-muted">
                {fuzzRes.length} results · {anomaly.size} anomalous · baseline{" "}
                {fuzzRes[0].status}/{fuzzRes[0].length}B
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
