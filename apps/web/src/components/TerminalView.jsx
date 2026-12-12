import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import { KALI_TOOLS } from "../kali-tools.js";

function suggestionsFor(buf) {
  if (!buf || buf.includes(" ") || buf.startsWith("-")) return [];
  const q = buf.toLowerCase();
  return KALI_TOOLS.filter((t) => t.name.startsWith(q)).slice(0, 4);
}

export default function TerminalView({
  sessionId,
  onExit,
  active,
  onDataCapture,
  onFlagCandidate,
  onServerSession,
  onReady,
  onSearchReady,
  onSearchResults,
}) {
  const containerRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const wsRef = useRef(null);
  const dataCbRef = useRef(onDataCapture);
  dataCbRef.current = onDataCapture;
  const flagCbRef = useRef(onFlagCandidate);
  flagCbRef.current = onFlagCandidate;
  const sessCbRef = useRef(onServerSession);
  sessCbRef.current = onServerSession;
  const readyCbRef = useRef(onReady);
  readyCbRef.current = onReady;
  const searchReadyCbRef = useRef(onSearchReady);
  searchReadyCbRef.current = onSearchReady;
  const searchResultsCbRef = useRef(onSearchResults);
  searchResultsCbRef.current = onSearchResults;
  const activeRef = useRef(active);
  activeRef.current = active;
  const [sugs, setSugs] = useState([]);
  const bufRef = useRef("");
  const sugsRef = useRef([]);

  // track the in-progress command line so we can suggest known Kali tools
  const updateBuf = (data) => {
    let buf = bufRef.current;
    if (data.includes("\x1b")) {
      buf = ""; // arrow keys etc. — cursor moved, reset
    } else {
      for (const ch of data) {
        if (ch === "\r" || ch === "\n") buf = "";
        else if (ch === "\x7f" || ch === "\b") buf = buf.slice(0, -1);
        else if (ch === "\x15" || ch === "\x03" || ch === "\x0c" || ch === "\x17")
          buf = "";
        else if (ch >= " ") buf += ch;
      }
    }
    bufRef.current = buf;
    const matches = suggestionsFor(buf);
    sugsRef.current = matches;
    setSugs(matches);
  };

  const completeSug = (name) => {
    const buf = bufRef.current;
    if (!name.startsWith(buf) || name === buf) return;
    const suffix = name.slice(buf.length);
    bufRef.current = name;
    sugsRef.current = [];
    setSugs([]);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "input", data: suffix }));
    }
  };

  useEffect(() => {
    const term = new XTerm({
      theme: {
        background: "#040303",
        foreground: "#ece8e8",
        cursor: "#e31b23",
        cursorAccent: "#040303",
        selectionBackground: "rgba(227,27,35,0.4)",
        black: "#151111",
        red: "#ff5c5c",
        green: "#3fcf68",
        yellow: "#f0b429",
        blue: "#5b7fa6",
        magenta: "#bc8cff",
        cyan: "#39c5cf",
        white: "#b8b2b2",
        brightBlack: "#4a4444",
        brightRed: "#ff8080",
        brightGreen: "#56d364",
        brightYellow: "#e3b341",
        brightBlue: "#8ab4d8",
        brightMagenta: "#d2a8ff",
        brightCyan: "#56d4dd",
        brightWhite: "#f6f2f2",
      },
      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    searchAddon.onDidChangeResults((ev) => {
      searchResultsCbRef.current?.({
        count: ev?.resultCount ?? 0,
        index: ev?.resultIndex ?? -1,
      });
    });
    term.open(containerRef.current);
    termRef.current = term;
    fitRef.current = fit;
    searchReadyCbRef.current?.({
      findNext: (q, opts) => searchAddon.findNext(q, opts),
      findPrevious: (q, opts) => searchAddon.findPrevious(q, opts),
      clear: () => {
        try {
          searchAddon.clearDecorations?.();
        } catch {}
      },
    });

    // Never fit a hidden/zero-size terminal — it collapses cols to ~8 and
    // hard-wraps all subsequent output (MOTD, command results, etc.).
    const safeFit = (sendResize = true) => {
      try {
        const el = containerRef.current;
        if (!el || !activeRef.current) return;
        if (el.clientWidth < 80 || el.clientHeight < 40) return;
        const dims = fit.proposeDimensions();
        if (!dims || dims.cols < 20 || dims.rows < 4) return;
        fit.fit();
        if (sendResize && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: "resize",
              cols: term.cols,
              rows: term.rows,
            })
          );
        }
      } catch {}
    };
    safeFit(false);

    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws/terminal`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "spawn" }));
      term.onData((data) => {
        if (data === "\t") {
          const match = sugsRef.current[0];
          const buf = bufRef.current;
          if (match && buf && !buf.includes(" ") && match.name !== buf) {
            completeSug(match.name);
            return; // swallow tab — we completed it
          }
          // no suggestion → pass tab through to bash completion
        }
        updateBuf(data);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "input", data }));
        }
      });
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "data") {
        term.write(msg.data);
        dataCbRef.current?.(msg.data);
      }
      if (msg.type === "ready") {
        sessCbRef.current?.(msg.id);
        // Only push resize when we have a real (visible) size
        const dims = fit.proposeDimensions();
        if (dims && dims.cols >= 20 && activeRef.current) {
          ws.send(
            JSON.stringify({ type: "resize", cols: dims.cols, rows: dims.rows })
          );
        }
      }
      if (msg.type === "exit") onExit?.();
    };

    const onResize = () => {
      safeFit(true);
    };
    const observer = new ResizeObserver(onResize);
    observer.observe(containerRef.current);

    // Also refit on window resize (view switches, panel changes)
    window.addEventListener("resize", onResize);

    let selTimer = null;
    const selDisposable = term.onSelectionChange(() => {
      clearTimeout(selTimer);
      selTimer = setTimeout(() => {
        const sel = term.getSelection();
        if (sel && sel.length < 300) flagCbRef.current?.(sel);
      }, 350);
    });

    const onSendEvent = (e) => {
      if (!activeRef.current) return;
      const text = e.detail?.text;
      if (text && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data: text }));
        term.focus();
      }
    };
    window.addEventListener("ctf:send-terminal", onSendEvent);

    return () => {
      clearTimeout(selTimer);
      window.removeEventListener("ctf:send-terminal", onSendEvent);
      window.removeEventListener("resize", onResize);
      selDisposable.dispose();
      observer.disconnect();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "kill" }));
        ws.close();
      }
      term.dispose();
    };
  }, []);

  useEffect(() => {
    if (active) {
      // Wait for display:block layout, then fit to real size
      const t1 = setTimeout(() => {
        try {
          const el = containerRef.current;
          if (el && el.clientWidth >= 80) {
            fitRef.current?.fit();
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(
                JSON.stringify({
                  type: "resize",
                  cols: termRef.current.cols,
                  rows: termRef.current.rows,
                })
              );
            }
          }
          termRef.current?.focus();
        } catch {}
      }, 40);
      return () => clearTimeout(t1);
    }
  }, [active]);

  // Expose fit to parent for view-switch refits
  useEffect(() => {
    readyCbRef.current?.(() => {
      try {
        const el = containerRef.current;
        if (el && el.clientWidth >= 80 && activeRef.current) {
          fitRef.current?.fit();
        }
        termRef.current?.focus();
      } catch {}
    });
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full bg-term"
      style={{ display: active ? "block" : "none" }}
    >
      {sugs.length > 0 && (
        <div className="pointer-events-none absolute bottom-2.5 left-3 z-20 flex flex-col items-start gap-1">
          {sugs.map((s, i) => (
            <button
              key={s.name}
              onMouseDown={(e) => {
                e.preventDefault();
                completeSug(s.name);
              }}
              className={`pointer-events-auto flex max-w-[480px] items-center gap-2 rounded border px-2 py-1 text-left font-mono text-[11px] shadow-xl backdrop-blur-sm transition-colors ${
                i === 0
                  ? "border-ok/50 bg-ok/10 hover:bg-ok/20"
                  : "border-edge bg-panel/90 hover:bg-raised"
              }`}
              title={`Tab to insert "${s.name}"`}
            >
              <span className={i === 0 ? "text-ok" : "text-ink"}>
                {i === 0 ? "✓" : "›"} {s.name}
              </span>
              <span className="truncate text-[10px] text-muted">{s.desc}</span>
              {i === 0 && (
                <kbd className="ml-1 rounded border border-edge bg-raised px-1 py-0.5 text-[9px] text-muted">
                  tab ⇥
                </kbd>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
