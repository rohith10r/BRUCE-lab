import React, { useState } from "react";
import { Shield, Terminal, Brain, Zap, ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../api.js";

function Chip({ label, value, good }) {
  if (value == null || value === "") return null;
  const tone = good === true ? "text-ok" : good === false ? "text-bad" : "text-warn";
  return (
    <div className="flex items-center gap-1.5 rounded border border-line bg-panel2 px-2 py-1">
      <span className="text-[10px] uppercase tracking-wide text-muted">{label}</span>
      <span className={`font-mono text-[11px] ${tone}`}>{String(value)}</span>
    </div>
  );
}

function PwnPre({ title, lines, err }) {
  if (err || !lines?.length) return null;
  return (
    <div className="mt-2">
      <p className="mb-0.5 text-[10px] text-muted">{title}</p>
      <pre className="max-h-56 overflow-auto rounded border border-line bg-black/30 p-2 font-mono text-[11px] text-ink">
        {lines.join("\n")}
      </pre>
    </div>
  );
}

export default function PwnSection({ evidence }) {
  const [open, setOpen] = useState(true);
  const [pwn, setPwn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [cycLen, setCycLen] = useState(64);
  const [cycOut, setCycOut] = useState("");
  const [needle, setNeedle] = useState("");
  const [offset, setOffset] = useState(null);

  if (!evidence) return null;

  const analysis = evidence.analysis || {};
  const elfish =
    /elf/i.test(analysis.magic?.label || "") ||
    String(analysis.headerHex || "").startsWith("7f454c46");

  async function analyze() {
    setBusy(true);
    setErr("");
    try {
      const r = await api("/pwn/analyze", {
        method: "POST",
        body: { evidenceId: evidence.id },
      });
      setPwn(r);
      if (!r.isElf) setErr("not an ELF — checksec skipped");
    } catch (e) {
      setErr(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  }

  async function genCyclic() {
    try {
      const r = await api("/pwn/cyclic", {
        method: "POST",
        body: { length: Number(cycLen) || 64 },
      });
      setCycOut(r.pattern);
      setOffset(null);
    } catch (e) {
      setErr(String(e?.message || e));
    }
  }

  async function findOffset() {
    if (!needle.trim()) return;
    try {
      const r = await api("/pwn/offset", {
        method: "POST",
        body: { needle: needle.trim(), length: 4096 },
      });
      setOffset(r.offset);
    } catch (e) {
      setErr(String(e?.message || e));
    }
  }

  function sendToAi() {
    if (!pwn) return;
    const parts = [`# pwn analysis — ${pwn.label}`];
    parts.push(
      pwn.checksec
        ? `checksec: ${JSON.stringify(pwn.checksec)}`
        : "checksec: not an ELF"
    );
    if (pwn.readelf) parts.push(`## readelf\n${pwn.readelf}`);
    if (pwn.gadgets?.length)
      parts.push(`## ROP gadgets (top)\n${pwn.gadgets.join("\n")}`);
    if (pwn.functions?.length)
      parts.push(`## functions (r2)\n${pwn.functions.join("\n")}`);
    window.dispatchEvent(
      new CustomEvent("ctf:ai-prompt", {
        detail: { prompt: parts.filter(Boolean).join("\n\n") },
      })
    );
  }

  function gdbIt() {
    if (!pwn?.wslPath) return;
    window.dispatchEvent(
      new CustomEvent("ctf:send-terminal", {
        detail: { text: `gdb -q ${pwn.wslPath}\n` },
      })
    );
  }

  const cs = pwn?.checksec;
  const tools = pwn?.tools;

  return (
    <div className="rounded border border-line bg-panel">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-semibold text-ink hover:bg-panel2"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Shield size={12} className="text-accent" />
        Pwn toolkit
        {cs && (
          <span className="ml-1 font-mono text-[10px] text-muted">
            PIE {cs.pie ? "on" : "off"} · NX {cs.nx ? "on" : "off"} · RELRO{" "}
            {cs.relro} · canary {cs.canary ? "on" : "off"}
          </span>
        )}
      </button>
      {open && (
        <div className="border-t border-line px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={analyze}
              disabled={!!busy}
              className="btn btn-primary !py-1 !text-[11px]"
              title="checksec + readelf + ROPgadget + r2 (WSL Kali, best-effort)"
            >
              <Zap size={11} /> {busy ? "analyzing…" : "pwn analysis"}
            </button>
            <button
              onClick={gdbIt}
              disabled={!pwn?.wslPath}
              className="btn !py-1 !text-[11px]"
              title={
                pwn && tools && !tools.gdb
                  ? "gdb not found in Kali"
                  : "launch gdb on this binary in the active terminal tab"
              }
            >
              <Terminal size={11} /> gdb
            </button>
            <button
              onClick={sendToAi}
              disabled={!pwn}
              className="btn !py-1 !text-[11px]"
              title="send checksec/gadgets/functions to the AI chat"
            >
              <Brain size={11} /> → AI
            </button>
            {tools && (
              <span className="ml-1 font-mono text-[10px] text-muted">
                kali: {Object.entries(tools).map(([k, v]) => `${k}${v ? "✓" : "✗"}`).join(" ")}
              </span>
            )}
          </div>

          {err && <p className="mt-1.5 text-[11px] text-bad">{err}</p>}

          {pwn && cs && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Chip label="arch" value={`${cs.arch} ${cs.bits}`} />
              <Chip label="PIE" value={cs.pie ? "yes" : "no"} good={cs.pie} />
              <Chip label="NX" value={cs.nx == null ? "unknown" : cs.nx ? "yes" : "no"} good={cs.nx} />
              <Chip
                label="RELRO"
                value={cs.relro}
                good={cs.relro === "full" ? true : cs.relro === "partial" ? undefined : false}
              />
              <Chip label="canary" value={cs.canary ? "yes" : "no"} good={cs.canary} />
              <Chip label="type" value={cs.type} />
              <Chip label="size" value={`${pwn.size} B`} />
            </div>
          )}

          {pwn && !cs && (
            <p className="mt-2 text-[11px] text-warn">
              {pwn.label} is not an ELF binary — checksec unavailable
            </p>
          )}

          <PwnPre title="readelf (header/program/dynamic)" lines={pwn?.readelf ? pwn.readelf.split("\n") : null} />
          <PwnPre
            title={`ROP gadgets — ${pwn?.gadgets?.length || 0} (top, --nojop)`}
            lines={pwn?.gadgets}
          />
          <PwnPre
            title={`functions (r2 afl) — ${pwn?.functions?.length || 0}`}
            lines={pwn?.functions}
          />

          {/* cyclic / offset helpers */}
          <div className="mt-3 rounded border border-line bg-panel2 p-2">
            <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">
              cyclic pattern / crash offset
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                value={cycLen}
                onChange={(e) => setCycLen(e.target.value)}
                className="input w-16 !py-1 font-mono text-[11px]"
                title="pattern length"
              />
              <button onClick={genCyclic} className="btn !py-1 !text-[11px]">
                generate
              </button>
              <input
                value={needle}
                onChange={(e) => setNeedle(e.target.value)}
                placeholder="crashed value (e.g. 6161616c)"
                className="input w-52 !py-1 font-mono text-[11px]"
              />
              <button
                onClick={findOffset}
                disabled={!needle.trim()}
                className="btn !py-1 !text-[11px]"
              >
                find offset
              </button>
              {offset != null && (
                <span className="font-mono text-[11px] text-ok">
                  offset = {offset >= 0 ? offset : "not found"}
                </span>
              )}
            </div>
            {cycOut && (
              <div className="mt-1.5 flex items-start gap-1">
                <pre className="min-w-0 flex-1 overflow-auto rounded bg-black/30 p-1.5 font-mono text-[11px] text-ink">
                  {cycOut}
                </pre>
                <button
                  onClick={() => navigator.clipboard.writeText(cycOut)}
                  className="rounded p-0.5 text-muted hover:text-accent"
                  title="copy"
                >
                  copy
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
