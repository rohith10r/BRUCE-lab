import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Globe,
  RefreshCw,
  ExternalLink,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ArrowRight,
  X,
  Send,
} from "lucide-react";
import { api } from "../api.js";
import HttpRepeater from "./HttpRepeater.jsx";

// iframe lives at /proxy/<id>/â€¦ â€” strip that prefix to show the real target path
function stripProxy(pathname) {
  return pathname.replace(/^\/proxy\/-?\d+/, "") || "/";
}

function hasHttpUrl(c) {
  return (
    /^https?:\/\//i.test(String(c?.url || "")) ||
    /https?:\/\//i.test(String(c?.infra || "")) ||
    String(c?.category || "").toLowerCase() === "web"
  );
}

function baseUrlOf(c) {
  if (!c) return "";
  const u = String(c.url || "").trim();
  if (/^https?:\/\//i.test(u)) return u.replace(/\/+$/, "");
  const m = String(c.infra || "").match(/https?:\/\/[^\s)\]"']+/i);
  return m ? m[0].replace(/[.,;]+$/, "").replace(/\/+$/, "") : "";
}

function statusClass(s) {
  if (!s) return "text-bad";
  if (s < 300) return "text-ok";
  if (s < 400) return "text-warn";
  return "text-bad";
}

export default function WebSection({ challengeId, onChallengeId, hidden }) {
  const [list, setList] = useState([]);
  const [path, setPath] = useState("/");
  const [addr, setAddr] = useState("/");
  const [nonce, setNonce] = useState(0);
  const [entries, setEntries] = useState([]);
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [repeatReq, setRepeatReq] = useState(null);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [customBase, setCustomBase] = useState(""); // URL typed by hand (proxied as /proxy/-1)
  const frameRef = useRef(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const rows = await api("/challenges");
        if (!alive) return;
        let web = rows.filter(hasHttpUrl);
        if (challengeId && !web.some((c) => c.id === challengeId)) {
          const extra = rows.find((c) => c.id === challengeId);
          if (extra) web = [extra, ...web];
        }
        setList(web);
        setErr("");
        if (!challengeId && web.length) onChallengeId(web[0].id);
      } catch (e) {
        if (alive) setErr(String(e.message || e));
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // lazy-arm the iframe the first time the tab is shown
  useEffect(() => {
    if (!hidden) setArmed(true);
  }, [hidden]);

  const ch = list.find((c) => c.id === challengeId) || null;
  const base = useMemo(() => baseUrlOf(ch), [ch]);
  // custom URL wins over the challenge's own base; it is proxied under id -1
  const activeBase = customBase || base;
  const proxyId = customBase ? -1 : challengeId;

  useEffect(() => {
    setAddr(path);
  }, [path, challengeId, customBase]);

  // live request log
  useEffect(() => {
    if (!proxyId) return;
    let alive = true;
    const tick = async () => {
      try {
        const r = await api(`/proxy/${proxyId}/log`);
        if (alive) setEntries(r.entries || []);
      } catch {}
    };
    tick();
    const t = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [proxyId]);

  const go = (p) => {
    let np = String(p ?? "/").trim() || "/";
    // bare IP / localhost / host:port pasted without a scheme â†’ assume http://
    // (192.168.1.10:8080, 127.0.0.1, localhost:3000, devbox:8000)
    if (!np.startsWith("/") && !/^https?:\/\//i.test(np)) {
      if (
        /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:[/?#]|$)/.test(np) || // IPv4
        /^localhost(?::\d+)?(?:[/?#]|$)/i.test(np) || // localhost
        /^[a-z0-9.-]+:\d+(?:[/?#]|$)/i.test(np) // host:port
      ) {
        np = "http://" + np;
      }
    }
    // full URL pasted in â†’ browse that origin (through the hub proxy) unless it
    // is the challenge's own host, in which case just take its path
    if (/^https?:\/\//i.test(np)) {
      let u;
      try {
        u = new URL(np);
      } catch {
        setErr(`bad URL: ${np}`);
        return;
      }
      const baseOrigin = base ? new URL(base).origin : "";
      if (u.origin !== baseOrigin) {
        setErr("");
        (async () => {
          try {
            const r = await api("/proxy/target", { method: "POST", body: { url: u.origin } });
            setCustomBase(r.base);
            setPath(u.pathname + u.search + u.hash || "/");
            setNonce((n) => n + 1);
          } catch (e) {
            setErr(String(e.message || e));
          }
        })();
        return;
      }
      np = u.pathname + u.search + u.hash;
      setCustomBase(""); // back to challenge mode
    }
    if (!np.startsWith("/")) np = "/" + np;
    setErr("");
    if (!activeBase) {
      setErr("no target â€” type an address like 192.168.1.10:8080 or http://host:port above, then Enter");
      return;
    }
    setPath(np);
    setNonce((n) => n + 1);
  };

  // keep the address bar in sync with where the iframe actually is
  const syncFromFrame = (alsoPath) => {
    try {
      const loc = frameRef.current?.contentWindow?.location;
      if (!loc || !/^https?:$/i.test(loc.protocol)) return;
      const p = stripProxy(loc.pathname) + loc.search + loc.hash;
      setAddr(p);
      if (alsoPath) setPath(p);
    } catch {}
  };

  const frameSrc =
    armed && proxyId && activeBase
      ? `/proxy/${proxyId}${path.startsWith("/") ? path : "/" + path}`
      : "";

  const clearLog = async () => {
    try {
      await api(`/proxy/${proxyId}/log`, { method: "DELETE" });
      setEntries([]);
    } catch {}
  };

  // request-log row â†’ prefilled HTTP repeater (session jar attached on send)
  const openInRepeater = (e) => {
    let host = "";
    let scheme = "http";
    try {
      const u = new URL(activeBase);
      host = u.host;
      scheme = u.protocol.replace(":", "");
    } catch {}
    setRepeatReq({
      method: e.method,
      path: e.path,
      host,
      scheme,
      body: e.body || "",
      ctype: e.ctype || "",
      at: e.t,
    });
    setRepeatOpen(true);
  };

  return (
    <div className="flex h-full flex-col p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold">Web</h1>
          <p className="text-xs text-muted">
            live challenge browser â€” proxied through Bruce Lab (iframe-safe, session kept)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="input max-w-[280px]"
            value={challengeId ?? ""}
            onChange={(e) => {
              onChallengeId(Number(e.target.value));
              setCustomBase("");
              setPath("/");
              setNonce((n) => n + 1);
            }}
          >
            {list.length === 0 && <option value="">no web challenges</option>}
            {list.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          {activeBase && (
            <a
              href={activeBase}
              target="_blank"
              rel="noreferrer"
              className="btn"
              title="Open target directly (outside the hub)"
            >
              <ExternalLink size={12} /> direct
            </a>
          )}
        </div>
      </div>

      {err && (
        <div className="mb-2 rounded border border-bad/40 bg-bad/10 px-3 py-1.5 text-[11px] text-bad">
          {err}
        </div>
      )}

      {!list.length && !err && (
        <div className="card flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <Globe size={26} className="text-muted" />
          <p className="text-sm text-ink">No web challenges yet</p>
          <p className="text-xs text-muted">
            Create one with category <b>web</b> or an <b>http://â€¦</b> URL in infra â€” it will show
            up here automatically.
          </p>
        </div>
      )}

      {list.length > 0 && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* toolbar / address bar */}
          <div className="mb-2 flex items-center gap-1.5">
            <button
              className="btn px-2"
              title="Back"
              onClick={() => frameRef.current?.contentWindow?.history.back()}
            >
              <ChevronLeft size={13} />
            </button>
            <button
              className="btn px-2"
              title="Forward"
              onClick={() => frameRef.current?.contentWindow?.history.forward()}
            >
              <ChevronRight size={13} />
            </button>
            <button
              className="btn px-2"
              title="Reload"
              onClick={() => {
                syncFromFrame(true);
                setNonce((n) => n + 1);
              }}
            >
              <RefreshCw size={13} />
            </button>
            <form
              className="flex min-w-0 flex-1 items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                go(addr);
              }}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1 rounded border border-edge bg-term px-2 py-1 font-mono text-[11px]">
                <Globe size={11} className="shrink-0 text-accent" />
                <span className="shrink-0 text-muted" title={activeBase || "no target"}>
                  {activeBase || "no-url"}
                </span>
                <input
                  className="min-w-0 flex-1 bg-transparent text-ink outline-none"
                  value={addr}
                  onChange={(e) => setAddr(e.target.value)}
                  placeholder="/path?query  Â·  or paste 192.168.1.10:8080"
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                />
              </div>
              <button className="btn px-2" type="submit" title="Go">
                <ArrowRight size={13} />
              </button>
            </form>
          </div>

          {/* live challenge â€” full width */}
          <div className="card relative min-h-0 flex-1 overflow-hidden !p-0">
            {frameSrc ? (
              <iframe
                ref={frameRef}
                key={`${proxyId}:${nonce}`}
                src={frameSrc}
                title="challenge"
                onLoad={() => syncFromFrame(false)}
                className="h-full w-full border-0 bg-white"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                <Globe size={24} className="text-muted" />
                <p className="text-sm text-ink">
                  {armed ? "no target loaded" : "loadingâ€¦"}
                </p>
                <p className="text-xs text-muted">
                  set <b>url</b> on the challenge, put <b>http://host:port</b> in infra, or paste a
                  full <b>http://â€¦</b> URL in the address bar above
                </p>
              </div>
            )}

            {/* repeater overlay â€” opened from a request-log row */}
            {repeatOpen && (
              <div className="absolute inset-0 z-20 overflow-y-auto bg-base/95 p-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="label">
                    HTTP repeater Â· from request log
                    {repeatReq ? ` Â· ${repeatReq.method} ${repeatReq.path}` : ""}
                  </span>
                  <button
                    onClick={() => setRepeatOpen(false)}
                    className="rounded p-1 text-muted hover:text-bad"
                    title="Close repeater"
                  >
                    <X size={13} />
                  </button>
                </div>
                <HttpRepeater
                  challenge={ch}
                  incoming={repeatReq}
                  onConsumed={() => setRepeatReq(null)}
                />
              </div>
            )}
          </div>

          {/* request log â€” collapsible drawer UNDER the challenge */}
          <div className="mt-2 shrink-0">
            <button
              onClick={() => setLogOpen((o) => !o)}
              className="flex w-full items-center gap-2 rounded border border-edge bg-panel px-2.5 py-1.5 text-left text-[11px] hover:bg-raised"
              title="Toggle request log"
            >
              <span className="text-muted">
                requests <span className="text-ink">{entries.length}</span>
              </span>
              <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                {entries.slice(0, 6).map((e, i) => (
                  <span
                    key={`${e.t}-${i}`}
                    className={`rounded px-1 font-mono text-[9px] font-semibold ${statusClass(e.status)}`}
                    title={`${e.method} ${e.path} â†’ ${e.status} (${e.ms}ms)`}
                  >
                    {e.status || "ERR"}
                  </span>
                ))}
                {entries.length > 6 && (
                  <span className="text-[9px] text-muted">+{entries.length - 6}</span>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-1 text-muted">
                {logOpen ? "hide" : "show"}
                <ChevronUp size={12} className={logOpen ? "" : "rotate-180"} />
              </span>
            </button>

            {logOpen && (
              <div className="card mt-1 max-h-36 overflow-y-auto p-2">
                <div className="mb-1 flex items-center justify-between">
                  <span className="label">newest first</span>
                  <button
                    onClick={clearLog}
                    className="text-muted hover:text-bad"
                    title="Clear log"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                {entries.length === 0 && (
                  <p className="px-1 py-1 text-[10px] text-muted">
                    no requests yet â€” interact with the page and they appear here
                  </p>
                )}
                {entries.map((e, i) => (
                  <div
                    key={`${e.t}-${i}`}
                    onClick={() => openInRepeater(e)}
                    className="mb-0.5 flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 font-mono text-[10px] hover:bg-raised"
                    title={`${e.method} ${e.path} â†’ ${e.status} (${e.ms}ms, ${e.size}B)${
                      e.body ? `\nbody: ${e.body}` : ""
                    }\nclick â†’ open in HTTP repeater`}
                  >
                    <span
                      className={`w-7 shrink-0 text-right font-semibold ${statusClass(e.status)}`}
                    >
                      {e.status || "ERR"}
                    </span>
                    <span className="w-6 shrink-0 text-muted">{e.method}</span>
                    <span className="min-w-0 flex-1 truncate text-ink">{e.path}</span>
                    <span className="shrink-0 text-muted">{e.ms}ms</span>
                    <Send size={9} className="shrink-0 text-muted opacity-60" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
