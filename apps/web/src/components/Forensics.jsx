import React, { useState, useEffect, useRef } from "react";
import {
  Upload,
  FileText,
  Trash2,
  Copy,
  Check,
  Download,
  Brain,
  Search,
  KeyRound,
  Lock,
  Server,
  Plus,
  Activity,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { api } from "../api.js";
import PwnSection from "./PwnSection.jsx";

const KINDS = [
  { id: "file", label: "file" },
  { id: "memory", label: "memory dump" },
  { id: "note", label: "ransom note" },
  { id: "encrypted", label: "encrypted" },
];

const ALGOS = [
  { id: "xor", label: "XOR (repeating key)" },
  { id: "rc4", label: "RC4" },
  { id: "aes-ecb", label: "AES-ECB" },
  { id: "aes-cbc", label: "AES-CBC" },
  { id: "aes-ctr", label: "AES-CTR" },
];

function fmtSize(n) {
  if (n == null) return "-";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function entropyColor(h) {
  if (h >= 7.2) return "text-bad";
  if (h >= 5.5) return "text-warn";
  return "text-ok";
}

function CopyBtn({ text, label = "copy" }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1000);
      }}
      title={label}
      className="rounded p-0.5 text-muted hover:text-accent"
    >
      {done ? <Check size={11} /> : <Copy size={11} />}
    </button>
  );
}

function Section({ title, children, defaultOpen = true, right = null }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded border border-edge bg-panel">
      <div className="flex items-center">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex flex-1 items-center gap-1.5 px-2.5 py-1.5 text-left"
        >
          {open ? <ChevronDown size={12} className="text-muted" /> : <ChevronRight size={12} className="text-muted" />}
          <span className="label">{title}</span>
        </button>
        {right && (
          <span className="mr-2" onClick={(e) => e.stopPropagation()}>
            {right}
          </span>
        )}
      </div>
      {open && <div className="border-t border-edge px-2.5 py-2">{children}</div>}
    </div>
  );
}

function Pre({ text, className = "" }) {
  if (!text) return null;
  return (
    <pre
      className={`max-h-56 overflow-auto rounded bg-base px-2 py-1.5 font-mono text-[10px] leading-relaxed text-muted ${className}`}
    >
      {text}
    </pre>
  );
}

export default function Forensics({ activeMachine, onBindMachine }) {
  const [tab, setTab] = useState("files");
  const [list, setList] = useState([]);
  const [selected, setSelected] = useState(null); // full row + analysis
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [kind, setKind] = useState("file");
  const [copiedId, setCopiedId] = useState(null);
  const fileInputRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);

  // yara / decrypt / custom rules
  const [yara, setYara] = useState(null);
  const [yaraBusy, setYaraBusy] = useState(false);
  const [customRules, setCustomRules] = useState(false);
  const [rulesText, setRulesText] = useState("");
  const [decForm, setDecForm] = useState({
    algo: "xor",
    keyFormat: "utf8",
    key: "",
    iv: "",
  });
  const [decErr, setDecErr] = useState("");

  // CTF-level extensions
  const [stego, setStego] = useState(null);
  const [stegoBusy, setStegoBusy] = useState(false);
  const [extract, setExtract] = useState(null);
  const [extractBusy, setExtractBusy] = useState(false);
  const [pcap, setPcap] = useState(null);
  const [pcapBusy, setPcapBusy] = useState(false);
  const [crypto, setCrypto] = useState(null);
  const [cryptoBusy, setCryptoBusy] = useState(false);
  const [imageDeep, setImageDeep] = useState(null);
  const [imageBusy, setImageBusy] = useState(false);

  // machines
  const [machines, setMachines] = useState([]);
  const [mForm, setMForm] = useState({ name: "", ip: "", os: "", notes: "" });

  async function refresh() {
    try {
      setList(await api("/evidence"));
    } catch (e) {
      setErr(String(e.message || e));
    }
  }

  async function refreshMachines() {
    try {
      setMachines(await api("/machines"));
    } catch (e) {
      setErr(String(e.message || e));
    }
  }

  useEffect(() => {
    refresh();
    refreshMachines();
  }, []);

  async function load(id) {
    setYara(null);
    setDecErr("");
    setStego(null);
    setExtract(null);
    setPcap(null);
    setCrypto(null);
    setImageDeep(null);
    try {
      setSelected(await api(`/evidence/${id}`));
    } catch (e) {
      setErr(String(e.message || e));
    }
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setErr("");
    for (const f of files) {
      if (f.size > 25 * 1024 * 1024) {
        setErr(`${f.name}: over 25MB cap`);
        continue;
      }
      try {
        setBusy(`uploading ${f.name}�`);
        const b64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(",")[1] || "");
          r.onerror = reject;
          r.readAsDataURL(f);
        });
        const row = await api("/evidence", {
          method: "POST",
          body: { name: f.name, kind, dataBase64: b64 },
        });
        // emit event for Alerts tab
        try {
          window.dispatchEvent(
            new CustomEvent("ctf:evidence-uploaded", { detail: { name: f.name, kind, id: row.id } })
          );
        } catch {}
        setBusy(`analyzing ${f.name}�`);
        const done = await api(`/evidence/${row.id}/analyze`, { method: "POST", body: {} });
        setSelected(done);
        await refresh();
      } catch (e) {
        setErr(`${f.name}: ${e.message}`);
      }
    }
    setBusy("");
  }

  async function analyze(id) {
    setBusy("analyzing�");
    setErr("");
    try {
      setSelected(await api(`/evidence/${id}/analyze`, { method: "POST", body: {} }));
      await refresh();
    } catch (e) {
      setErr(String(e.message || e));
    }
    setBusy("");
  }

  async function remove(id) {
    try {
      await api(`/evidence/${id}`, { method: "DELETE" });
      if (selected?.id === id) setSelected(null);
      await refresh();
    } catch (e) {
      setErr(String(e.message || e));
    }
  }

  async function runYara(rules) {
    if (!selected) return;
    setYaraBusy(true);
    setYara(null);
    try {
      setYara(
        await api(`/evidence/${selected.id}/yara`, {
          method: "POST",
          body: rules ? { rules } : {},
        })
      );
    } catch (e) {
      setYara({ available: false, error: String(e.message || e), matches: [] });
    }
    setYaraBusy(false);
  }

  async function runDecrypt() {
    if (!selected) return;
    setDecErr("");
    setBusy("decrypting�");
    try {
      const r = await api(`/evidence/${selected.id}/decrypt`, {
        method: "POST",
        body: decForm,
      });
      setSelected(r.evidence);
      await refresh();
    } catch (e) {
      setDecErr(String(e.message || e));
    }
    setBusy("");
  }

  // CTF-level extension functions
  async function runStego() {
    if (!selected) return;
    setStegoBusy(true);
    setStego(null);
    try {
      setStego(await api(`/evidence/${selected.id}/stego`, { method: "POST" }));
    } catch (e) {
      setStego({ available: false, checks: [], summary: String(e.message || e) });
    }
    setStegoBusy(false);
  }

  async function runExtract(method = "binwalk") {
    if (!selected) return;
    setExtractBusy(true);
    setExtract(null);
    try {
      setExtract(await api(`/evidence/${selected.id}/extract`, { method: "POST", body: { method } }));
    } catch (e) {
      setExtract({ method, extractedFiles: 0, files: [], flagsFound: [], error: String(e.message || e) });
    }
    setExtractBusy(false);
  }

  async function runPcap() {
    if (!selected) return;
    setPcapBusy(true);
    setPcap(null);
    try {
      setPcap(await api(`/evidence/${selected.id}/pcap`, { method: "POST" }));
    } catch (e) {
      setPcap({ available: false, checks: [], summary: String(e.message || e) });
    }
    setPcapBusy(false);
  }

  async function runCrypto() {
    if (!selected) return;
    setCryptoBusy(true);
    setCrypto(null);
    try {
      setCrypto(await api(`/evidence/${selected.id}/crypto`, { method: "POST" }));
    } catch (e) {
      setCrypto({ findings: {}, error: String(e.message || e) });
    }
    setCryptoBusy(false);
  }

  async function runImageDeep() {
    if (!selected) return;
    setImageBusy(true);
    setImageDeep(null);
    try {
      setImageDeep(await api(`/evidence/${selected.id}/image`, { method: "POST" }));
    } catch (e) {
      setImageDeep({ checks: [], error: String(e.message || e) });
    }
    setImageBusy(false);
  }

  function askAI(row) {
    const a = row.analysis || {};
    const lines = [
      "Analyze this forensic evidence with me. Context from the hub:",
      ``,
      `Name: ${row.name}`,
      `Kind: ${row.kind}`,
      `Size: ${row.size} bytes`,
      a.sha256 ? `SHA256: ${a.sha256}` : null,
      a.md5 ? `MD5: ${a.md5}` : null,
      a.magic ? `Magic: ${a.magic.label} (${a.magic.mime})` : null,
      a.wsl?.file ? `file(1): ${a.wsl.file}` : null,
      a.entropy ? `Entropy: ${a.entropy.overall} / 8.0 (${a.entropy.overall >= 7.2 ? "very high � encrypted/compressed?" : "normal"})` : null,
      a.triage
        ? `Ransomware triage: ${a.triage.verdict} � ${(a.triage.reasons || []).join("; ") || "no red flags"}`
        : null,
      a.keys?.length ? `Key candidates found: ${a.keys.length} (top: ${a.keys.slice(0, 3).map((k) => k.value).join(", ")})` : null,
      ``,
      `Hexdump (first 256 bytes):`,
      "```",
      (a.hexdump || "").split("\n").slice(0, 16).join("\n"),
      "```",
      ``,
      `Strings (head):`,
      "```",
      (a.strings || "").split("\n").slice(0, 60).join("\n"),
      "```",
      ``,
      `Question: what should I try next to solve this? Point out anything suspicious.`,
    ].filter((l) => l !== null);
    window.dispatchEvent(new CustomEvent("ctf:ai-prompt", { detail: { prompt: lines.join("\n") } }));
  }

  async function addMachine(e) {
    e.preventDefault();
    if (!mForm.name.trim()) return;
    try {
      await api("/machines", { method: "POST", body: mForm });
      setMForm({ name: "", ip: "", os: "", notes: "" });
      await refreshMachines();
    } catch (err2) {
      setErr(String(err2.message || err2));
    }
  }

  async function cycleStatus(m) {
    const next = m.status === "todo" ? "running" : m.status === "running" ? "owned" : "todo";
    try {
      await api(`/machines/${m.id}`, { method: "PUT", body: { status: next } });
      await refreshMachines();
      if (activeMachine?.id === m.id) onBindMachine?.({ ...m, status: next });
    } catch (e) {
      setErr(String(e.message || e));
    }
  }

  async function removeMachine(id) {
    try {
      await api(`/machines/${id}`, { method: "DELETE" });
      if (activeMachine?.id === id) onBindMachine?.(null);
      await refreshMachines();
    } catch (e) {
      setErr(String(e.message || e));
    }
  }

  const a = selected?.analysis || {};

  return (
    <div className="flex h-full flex-col">
      {/* header */}
      <div className="flex items-center gap-3 border-b border-edge px-4 py-2">
        <span className="label">Forensics</span>
        <div className="flex gap-1">
          {[
            { id: "files", label: "File Lab", icon: FileText },
            { id: "stego", label: "Stego", icon: Search },
            { id: "extract", label: "Extract", icon: KeyRound },
            { id: "pcap", label: "PCAP", icon: Activity },
            { id: "crypto", label: "Crypto", icon: Lock },
            { id: "image", label: "Image", icon: FileText },
            { id: "machines", label: "Machines", icon: Server },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-semibold ${
                tab === id ? "bg-accent text-black" : "bg-raised text-muted hover:text-ink"
              }`}
            >
              <Icon size={12} />
              {label}
            </button>
          ))}
        </div>
        {activeMachine && (
          <span
            className="max-w-[260px] truncate rounded bg-ok px-2 py-0.5 text-[10px] text-ok"
            title={`${activeMachine.name} � injected into every AI message`}
          >
            machine: {activeMachine.name}
            {activeMachine.ip ? ` � ${activeMachine.ip}` : ""}
          </span>
        )}
        {(busy || err) && (
          <span className={`ml-auto text-[11px] ${err ? "text-bad" : "text-accent"}`}>
            {err || busy}
          </span>
        )}
      </div>

      {["files", "stego", "extract", "pcap", "crypto", "image"].includes(tab) ? (
        <div className="flex min-h-0 flex-1">
          {/* left: upload + list */}
          <div className="flex w-64 shrink-0 flex-col border-r border-edge">
            <div className="p-2.5">
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className="input mb-1.5 !py-1 text-[11px]"
                title="evidence kind"
              >
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  uploadFiles(e.dataTransfer.files);
                }}
                className={`flex cursor-pointer flex-col items-center gap-1 rounded border border-dashed px-2 py-4 text-center transition-colors ${
                  dragOver ? "border-accent bg-accent" : "border-edge hover:border-accent/60"
                }`}
                title="Click or drop files (max 25MB)"
              >
                <Upload size={16} className="text-muted" />
                <span className="text-[11px] text-muted">
                  drop evidence here
                  <br />
                  <span className="text-[10px] opacity-70">click to browse � 25MB cap</span>
                </span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  uploadFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {list.map((r) => (
                <div
                  key={r.id}
                  onClick={() => load(r.id)}
                  className={`group mb-1 cursor-pointer rounded border px-2 py-1.5 ${
                    selected?.id === r.id
                      ? "border-accent/50 bg-raised"
                      : "border-edge bg-panel hover:border-accent/30"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <FileText size={11} className="shrink-0 text-muted" />
                    <span className="flex-1 truncate text-[11px] text-ink" title={r.name}>
                      {r.name}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        remove(r.id);
                      }}
                      className="hidden rounded p-0.5 text-muted hover:text-bad group-hover:block"
                      title="delete"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[9px] text-muted">
                    <span>{fmtSize(r.size)}</span>
                    <span className="rounded bg-raised px-1">{r.kind}</span>
                    {r.sha256 ? (
                      <span className="truncate" title={r.sha256}>
                        {r.sha256.slice(0, 10)}�
                      </span>
                    ) : (
                      <span className="text-warn">unanalyzed</span>
                    )}
                  </div>
                </div>
              ))}
              {!list.length && (
                <p className="px-1 py-6 text-center text-[11px] text-muted">
                  no evidence yet � upload a file, memory dump or ransom note
                </p>
              )}
            </div>
          </div>

          {/* right: detail */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {!selected ? (
              <div className="mt-16 text-center text-xs text-muted">
                <p className="mb-1 font-medium text-ink">File Lab</p>
                <p>static triage: hashes � entropy � strings � hexdump � ransomware checks</p>
                <p className="mt-1 text-[10px]">
                  files are stored under data/evidence/ and never executed
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* title row */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-semibold text-ink" title={selected.name}>
                    {selected.name}
                  </span>
                  <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">
                    {selected.kind}
                  </span>
                  <span className="text-[11px] text-muted">{fmtSize(selected.size)}</span>
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      onClick={() => analyze(selected.id)}
                      className="btn !py-1 !text-[11px]"
                      title="re-run analysis"
                      disabled={!!busy}
                    >
                      <Activity size={11} /> analyze
                    </button>
                    <a
                      href={`/api/evidence/${selected.id}/download`}
                      className="btn !py-1 !text-[11px]"
                      title="download original"
                      download={selected.name}
                    >
                      <Download size={11} /> save
                    </a>
                    <button
                      onClick={() => askAI(selected)}
                      className="btn btn-primary !py-1 !text-[11px]"
                      title="send full analysis context to the AI chat"
                    >
                      <Brain size={11} /> ask AI
                    </button>
                  </div>
                </div>

                {/* hashes + magic */}
                <Section title="Identifiers">
                  <div className="space-y-1 font-mono text-[11px]">
                    {[
                      ["sha256", a.sha256],
                      ["md5", a.md5],
                      ["magic", a.magic ? `${a.magic.label} � ${a.magic.mime}` : null],
                      ["file(1)", a.wsl?.file || a.wsl?.fileErr || null],
                      ["header", a.headerHex],
                    ].map(([k, v]) =>
                      v ? (
                        <div key={k} className="flex items-start gap-2">
                          <span className="w-16 shrink-0 text-muted">{k}</span>
                          <span className="min-w-0 flex-1 break-all text-ink">{v}</span>
                          <CopyBtn text={String(v)} />
                        </div>
                      ) : null
                    )}
                  </div>
                </Section>

                {/* pwn toolkit - checksec / ROP / gdb / cyclic */}
                <PwnSection evidence={selected} />

                {/* entropy */}
                {a.entropy && (
                  <Section title={`Entropy � ${a.entropy.overall}�8.0`}>
                    <div className="flex items-center gap-3">
                      <span className={`font-mono text-lg font-bold ${entropyColor(a.entropy.overall)}`}>
                        {a.entropy.overall}
                      </span>
                      <div className="flex h-10 flex-1 items-end gap-px">
                        {(a.entropy.blocks || []).map((h, i) => (
                          <div
                            key={i}
                            className={`flex-1 rounded-t-sm ${
                              h >= 7.2 ? "bg-bad" : h >= 5.5 ? "bg-warn" : "bg-ok"
                            }`}
                            style={{ height: `${Math.max(4, (h * 0.125) * 100)}%` }}
                            title={`block ${i}: ${h}`}
                          />
                        ))}
                      </div>
                    </div>
                    <p className="mt-1.5 text-[10px] text-muted">
                      =7.2 usually means encrypted/compressed content � block bars show distribution across the file
                    </p>
                  </Section>
                )}

                {/* ransomware triage */}
                {a.triage && (
                  <Section
                    title="Ransomware triage"
                    right={
                      <span
                        className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                          a.triage.verdict === "ransomware-likely"
                            ? "bg-bad text-bad"
                            : a.triage.verdict === "encrypted-content-likely"
                            ? "bg-warn text-warn"
                            : a.triage.verdict === "looks-normal"
                            ? "bg-ok text-ok"
                            : "bg-accent text-accent"
                        }`}
                      >
                        {a.triage.verdict}
                      </span>
                    }
                  >
                    <ul className="space-y-0.5 text-[11px]">
                      {a.triage.reasons?.length ? (
                        a.triage.reasons.map((r, i) => (
                          <li key={i} className="flex gap-1.5 text-muted">
                            <span className="text-accent">�</span>
                            {r}
                          </li>
                        ))
                      ) : (
                        <li className="text-ok">no red flags � header, entropy and extension look consistent</li>
                      )}
                    </ul>
                    {a.triage.noteHits?.length > 0 && (
                      <p className="mt-1 text-[10px] text-warn">
                        note phrases: {a.triage.noteHits.join(", ")}
                      </p>
                    )}
                  </Section>
                )}

                {/* YARA */}
                <Section
                  title="YARA scan"
                  right={
                    <button
                      onClick={() => runYara(customRules ? rulesText : "")}
                      disabled={yaraBusy}
                      className="btn !py-0.5 !text-[10px]"
                    >
                      {yaraBusy ? "scanning�" : "scan"}
                    </button>
                  }
                >
                  <div className="mb-1.5 flex items-center gap-3 text-[10px] text-muted">
                    <label className="flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={customRules}
                        onChange={(e) => setCustomRules(e.target.checked)}
                        className="accent-accent"
                      />
                      custom rules
                    </label>
                    <span>built-in: ransom notes � family strings � crypto APIs � cipher mentions</span>
                  </div>
                  {customRules && (
                    <textarea
                      value={rulesText}
                      onChange={(e) => setRulesText(e.target.value)}
                      rows={5}
                      placeholder={"rule MyRule {\n  strings:\n    $a = \"suspicious\" nocase\n  condition:\n    $a\n}"}
                      className="input mb-1.5 font-mono text-[10px]"
                    />
                  )}
                  {yara && (
                    <div className="space-y-1">
                      {!yara.available && <p className="text-[11px] text-warn">{yara.error}</p>}
                      {yara.available && yara.error && (
                        <p className="text-[11px] text-bad">{yara.error}</p>
                      )}
                      {yara.available &&
                        (yara.matches.length ? (
                          yara.matches.map((m, i) => (
                            <div key={i} className="flex items-center gap-1.5 font-mono text-[10px]">
                              <span className="rounded bg-bad px-1 text-bad">match</span>
                              <span className="break-all text-ink">{m}</span>
                            </div>
                          ))
                        ) : (
                          <p className="text-[11px] text-ok">no matches � ruleset came back clean</p>
                        ))}
                    </div>
                  )}
                </Section>

                {/* key sweep */}
                <Section title={`Key sweep � ${a.keys?.length || 0} candidates`} defaultOpen={false}>
                  {!a.keys?.length ? (
                    <p className="text-[11px] text-muted">no key-like strings found in this file</p>
                  ) : (
                    <div className="space-y-1">
                      {a.keys.map((k, i) => (
                        <div key={i} className="flex items-center gap-2 font-mono text-[10px]">
                          <span className="w-28 shrink-0 rounded bg-raised px-1 text-muted">{k.kind}</span>
                          <span className="min-w-0 flex-1 break-all text-ink">{k.value}</span>
                          <span className="text-muted">@{k.offset}</span>
                          <CopyBtn text={k.value} />
                        </div>
                      ))}
                    </div>
                  )}
                </Section>

                {/* decrypt workbench */}
                <Section title="Decrypt workbench" defaultOpen={false}>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-0.5 text-[10px] text-muted">
                      algorithm
                      <select
                        value={decForm.algo}
                        onChange={(e) => setDecForm({ ...decForm, algo: e.target.value })}
                        className="input !py-1 text-[11px]"
                      >
                        {ALGOS.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-0.5 text-[10px] text-muted">
                      key format
                      <select
                        value={decForm.keyFormat}
                        onChange={(e) => setDecForm({ ...decForm, keyFormat: e.target.value })}
                        className="input !py-1 text-[11px]"
                      >
                        <option value="utf8">utf8</option>
                        <option value="hex">hex</option>
                      </select>
                    </label>
                    <label className="flex min-w-40 flex-1 flex-col gap-0.5 text-[10px] text-muted">
                      key
                      <input
                        value={decForm.key}
                        onChange={(e) => setDecForm({ ...decForm, key: e.target.value })}
                        placeholder="key (hex or text)"
                        className="input !py-1 font-mono text-[11px]"
                      />
                    </label>
                    {decForm.algo !== "xor" && decForm.algo !== "rc4" && (
                      <label className="flex min-w-40 flex-1 flex-col gap-0.5 text-[10px] text-muted">
                        iv (hex, 16 bytes)
                        <input
                          value={decForm.iv}
                          onChange={(e) => setDecForm({ ...decForm, iv: e.target.value })}
                          placeholder="iv � cbc/ctr only"
                          className="input !py-1 font-mono text-[11px]"
                        />
                      </label>
                    )}
                    <button
                      onClick={runDecrypt}
                      disabled={!!busy || !decForm.key}
                      className="btn btn-primary !py-1 !text-[11px]"
                    >
                      <Lock size={11} /> decrypt ? new file
                    </button>
                  </div>
                  {decErr && <p className="mt-1.5 text-[11px] text-bad">{decErr}</p>}
                  <p className="mt-1 text-[10px] text-muted">
                    result is saved as a new evidence item and auto-analyzed � preview its entropy/magic to sanity-check the key
                  </p>
                </Section>

                {/* strings */}
                {a.strings && (
                  <Section title={`Strings � ${a.stringCount || 0} found`} defaultOpen={false}>
                    <div className="mb-1">
                      <CopyBtn text={a.strings} label="copy all strings" />
                    </div>
                    <Pre text={a.strings} className="max-h-64" />
                  </Section>
                )}

                {/* hexdump */}
                {a.hexdump && (
                  <Section title="Hexdump (first 512 bytes)" defaultOpen={false}>
                    <Pre text={a.hexdump} />
                  </Section>
                )}

                {/* wsl extras */}
                {(a.wsl?.exiftool || a.wsl?.binwalk) && (
                  <Section title="Kali tools output" defaultOpen={false}>
                    {a.wsl.exiftool && (
                      <div className="mb-1.5">
                        <p className="mb-0.5 text-[10px] text-muted">exiftool</p>
                        <Pre text={a.wsl.exiftool} />
                      </div>
                    )}
                    {a.wsl.binwalk && (
                      <div>
                        <p className="mb-0.5 text-[10px] text-muted">binwalk</p>
                        <Pre text={a.wsl.binwalk} />
                      </div>
                    )}
                  </Section>
                )}
              </div>
            )}
          </div>
        </div>
      ) : tab === "stego" ? (
        // ---------- steganography ----------
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!selected ? (
            <div className="mt-16 text-center text-xs text-muted">
              <p className="mb-1 font-medium text-ink">Steganography</p>
              <p>Select a file then run Stego analysis (zsteg, steghide, exiftool, strings)</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-ink" title={selected.name}>{selected.name}</span>
                <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">{selected.kind}</span>
                <span className="text-[11px] text-muted">{fmtSize(selected.size)}</span>
                <div className="ml-auto flex items-center gap-1">
                  <button onClick={runStego} disabled={!!busy || stegoBusy} className="btn btn-primary !py-1 !text-[11px]">{stegoBusy ? <Activity size={11} className="animate-spin" /> : <Search size={11} />} stego scan</button>
                </div>
              </div>
              {stego && (
                <div className="space-y-2.5">
                  {!stego.available && <p className="text-[11px] text-warn">{stego.summary || stego.checks?.[0]?.error || "Stego tools not available"}</p>}
                  {stego.checks?.map((c, i) => (
                    <Section key={i} title={c.tool} defaultOpen={!!c.output}>
                      {!c.ok && <p className="text-[11px] text-warn">{c.error}</p>}
                      {c.output && <Pre text={c.output} className="max-h-64" />}
                      {!c.output && c.ok && <p className="text-[11px] text-ok">no findings</p>}
                    </Section>
                  ))}
                  <p className="text-[10px] text-muted">{stego.summary}</p>
                </div>
              )}
            </div>
          )}
        </div>
      ) : tab === "extract" ? (
        // ---------- archive extraction ----------
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!selected ? (
            <div className="mt-16 text-center text-xs text-muted">
              <p className="mb-1 font-medium text-ink">Archive Extraction</p>
              <p>Select a file then extract with binwalk, foremost, scalpel</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-ink" title={selected.name}>{selected.name}</span>
                <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">{selected.kind}</span>
                <span className="text-[11px] text-muted">{fmtSize(selected.size)}</span>
                <div className="ml-auto flex items-center gap-1">
                  {["binwalk", "foremost", "scalpel"].map(m => (
                    <button key={m} onClick={() => runExtract(m)} disabled={!!busy || extractBusy} className={`btn !py-1 !text-[11px] ${extract?.method === m ? "btn-primary" : ""}`}>
                      <KeyRound size={11} /> {m}
                    </button>
                  ))}
                </div>
              </div>
              {extract && (
                <div className="space-y-2.5">
                  {extract.error && <p className="text-[11px] text-bad">{extract.error}</p>}
                  <p className="text-[10px] text-muted">Method: {extract.method} � Files extracted: {extract.extractedFiles}</p>
                  {extract.files?.length && (
                    <div className="space-y-1">
                      <p className="text-[10px] text-muted font-medium">Extracted files (first 20):</p>
                      {extract.files.map((f, i) => (
                        <div key={i} className="font-mono text-[10px] text-ink truncate">{f}</div>
                      ))}
                    </div>
                  )}
                  {extract.flagsFound?.length && (
                    <div className="mt-2 p-2 rounded bg-ok border border-ok/30">
                      <p className="text-[10px] text-ok font-medium">Flags found in extracted files:</p>
                      {extract.flagsFound.map((flag, i) => (
                        <div key={i} className="font-mono text-[10px] text-ok">{flag}</div>
                      ))}
                    </div>
                  )}
                  {extract.rawOutput && <Pre text={extract.rawOutput} className="max-h-48 mt-2" />}
                </div>
              )}
            </div>
          )}
        </div>
      ) : tab === "pcap" ? (
        // ---------- PCAP analysis ----------
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!selected ? (
            <div className="mt-16 text-center text-xs text-muted">
              <p className="mb-1 font-medium text-ink">PCAP Analysis</p>
              <p>Select a .pcap file then run network analysis (tshark)</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-ink" title={selected.name}>{selected.name}</span>
                <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">{selected.kind}</span>
                <span className="text-[11px] text-muted">{fmtSize(selected.size)}</span>
                <div className="ml-auto flex items-center gap-1">
                  <button onClick={runPcap} disabled={!!busy || pcapBusy} className="btn btn-primary !py-1 !text-[11px]">{pcapBusy ? <Activity size={11} className="animate-spin" /> : <Activity size={11} />} pcap scan</button>
                </div>
              </div>
              {pcap && (
                <div className="space-y-2.5">
                  {!pcap.available && <p className="text-[11px] text-warn">{pcap.summary || "tshark not available in Kali"}</p>}
                  {pcap.checks?.map((c, i) => (
                    <Section key={i} title={c.tool} defaultOpen={!!c.output}>
                      {!c.ok && <p className="text-[11px] text-warn">{c.error}</p>}
                      {c.output && <Pre text={c.output} className="max-h-64" />}
                      {!c.output && c.ok && <p className="text-[11px] text-ok">no output</p>}
                    </Section>
                  ))}
                  <p className="text-[10px] text-muted">{pcap.summary}</p>
                </div>
              )}
            </div>
          )}
        </div>
      ) : tab === "crypto" ? (
        // ---------- Crypto analysis ----------
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!selected ? (
            <div className="mt-16 text-center text-xs text-muted">
              <p className="mb-1 font-medium text-ink">Crypto Analysis</p>
              <p>Select a file then scan for keys, certs, JWTs, hashes</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-ink" title={selected.name}>{selected.name}</span>
                <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">{selected.kind}</span>
                <span className="text-[11px] text-muted">{fmtSize(selected.size)}</span>
                <div className="ml-auto flex items-center gap-1">
                  <button onClick={runCrypto} disabled={!!busy || cryptoBusy} className="btn btn-primary !py-1 !text-[11px]">{cryptoBusy ? <Activity size={11} className="animate-spin" /> : <Lock size={11} />} crypto scan</button>
                </div>
              </div>
              {crypto && (
                <div className="space-y-2.5">
                  {crypto.error && <p className="text-[11px] text-bad">{crypto.error}</p>}
                  {crypto.findings && (
                    <>
                      {crypto.findings.rsaKeys?.length && (
                        <Section title={`RSA, Private Keys � ${crypto.findings.rsaKeys.length}`}>
                          {crypto.findings.rsaKeys.map((k, i) => (
                            <div key={i} className="font-mono text-[10px] text-ink truncate">{k.preview} @{k.offset} <CopyBtn text={k.preview} /></div>
                          ))}
                        </Section>
                      )}
                      {crypto.findings.certificates?.length && (
                        <Section title={`Certificates � ${crypto.findings.certificates.length}`}>
                          {crypto.findings.certificates.map((k, i) => (
                            <div key={i} className="font-mono text-[10px] text-ink truncate">{k.preview} @{k.offset} <CopyBtn text={k.preview} /></div>
                          ))}
                        </Section>
                      )}
                      {crypto.findings.jwt?.length && (
                        <Section title={`JWT Tokens � ${crypto.findings.jwt.length}`}>
                          {crypto.findings.jwt.map((k, i) => (
                            <div key={i} className="font-mono text-[10px] text-ink truncate">{k.token} @{k.offset} <CopyBtn text={k.token} /></div>
                          ))}
                        </Section>
                      )}
                      {crypto.findings.hashes?.length && (
                        <Section title={`Hashes � ${crypto.findings.hashes.length}`}>
                          {crypto.findings.hashes.map((k, i) => (
                            <div key={i} className="flex items-center gap-2 font-mono text-[10px]">
                              <span className="w-20 shrink-0 rounded bg-raised px-1 text-muted">{k.type}</span>
                              <span className="min-w-0 flex-1 break-all text-ink">{k.hash}</span>
                              <CopyBtn text={k.hash} />
                            </div>
                          ))}
                        </Section>
                      )}
                      {crypto.findings.base64Blobs?.length && (
                        <Section title={`Base64 Blobs � ${crypto.findings.base64Blobs.length}`} defaultOpen={false}>
                          {crypto.findings.base64Blobs.map((k, i) => (
                            <div key={i} className="font-mono text-[10px] text-ink truncate">{k.preview} (len {k.length}) @{k.offset} <CopyBtn text={k.preview} /></div>
                          ))}
                        </Section>
                      )}
                      {crypto.findings.hexBlobs?.length && (
                        <Section title={`Hex Blobs � ${crypto.findings.hexBlobs.length}`} defaultOpen={false}>
                          {crypto.findings.hexBlobs.map((k, i) => (
                            <div key={i} className="font-mono text-[10px] text-ink truncate">{k.preview} (len {k.length}) @{k.offset} <CopyBtn text={k.preview} /></div>
                          ))}
                        </Section>
                      )}
                    </>
                  )}
                  {crypto.error && <p className="text-[11px] text-bad">{crypto.error}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      ) : tab === "image" ? (
        // ---------- Image deep analysis ----------
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!selected ? (
            <div className="mt-16 text-center text-xs text-muted">
              <p className="mb-1 font-medium text-ink">Image Deep Analysis</p>
              <p>Select an image file then run deep analysis (exiftool, identify, stegdetect)</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-ink" title={selected.name}>{selected.name}</span>
                <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">{selected.kind}</span>
                <span className="text-[11px] text-muted">{fmtSize(selected.size)}</span>
                <div className="ml-auto flex items-center gap-1">
                  <button onClick={runImageDeep} disabled={!!busy || imageBusy} className="btn btn-primary !py-1 !text-[11px]">{imageBusy ? <Activity size={11} className="animate-spin" /> : <FileText size={11} />} image scan</button>
                </div>
              </div>
              {imageDeep && (
                <div className="space-y-2.5">
                  {imageDeep.error && <p className="text-[11px] text-bad">{imageDeep.error}</p>}
                  {imageDeep.checks?.map((c, i) => (
                    <Section key={i} title={c.tool} defaultOpen={!!c.output}>
                      {!c.ok && <p className="text-[11px] text-warn">{c.error}</p>}
                      {c.output && <Pre text={c.output} className="max-h-64" />}
                      {!c.output && c.ok && <p className="text-[11px] text-ok">no output</p>}
                    </Section>
                  ))}
                  <p className="text-[10px] text-muted">{imageDeep.summary}</p>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        // ---------- machines ----------
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <form
            onSubmit={addMachine}
            className="card mb-4 flex flex-wrap items-end gap-2 p-3"
          >
            <label className="flex flex-col gap-0.5 text-[10px] text-muted">
              name *
              <input
                value={mForm.name}
                onChange={(e) => setMForm({ ...mForm, name: e.target.value })}
                placeholder="e.g. Analysis-Box-01"
                className="input !py-1.5 text-xs"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-muted">
              ip / host
              <input
                value={mForm.ip}
                onChange={(e) => setMForm({ ...mForm, ip: e.target.value })}
                placeholder="10.10.10.5"
                className="input !py-1.5 font-mono text-xs"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-muted">
              os
              <input
                value={mForm.os}
                onChange={(e) => setMForm({ ...mForm, os: e.target.value })}
                placeholder="Windows 10 / Kali"
                className="input !py-1.5 text-xs"
              />
            </label>
            <label className="flex flex-1 flex-col gap-0.5 text-[10px] text-muted">
              notes
              <input
                value={mForm.notes}
                onChange={(e) => setMForm({ ...mForm, notes: e.target.value })}
                placeholder="goal, vectors, credentials�"
                className="input !py-1.5 text-xs"
              />
            </label>
            <button type="submit" className="btn btn-primary !py-1.5">
              <Plus size={12} /> add machine
            </button>
          </form>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {machines.map((m) => {
              const bound = activeMachine?.id === m.id;
              return (
                <div
                  key={m.id}
                  className={`card flex flex-col gap-2 p-3 ${bound ? "border-ok-50" : ""}`}
                >
                  <div className="flex items-start gap-2">
                    <Server size={14} className={bound ? "text-ok" : "text-muted"} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-ink">{m.name}</p>
                      <p className="font-mono text-[10px] text-muted">
                        {m.ip || "no ip"}
                        {m.os ? ` � ${m.os}` : ""}
                      </p>
                    </div>
                    <button
                      onClick={() => cycleStatus(m)}
                      title="click to cycle status"
                      className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                        m.status === "owned"
                          ? "bg-ok text-ok"
                          : m.status === "running"
                          ? "bg-warn text-warn"
                          : "bg-raised text-muted"
                      }`}
                    >
                      {m.status}
                    </button>
                  </div>
                  {m.notes && (
                    <p className="line-clamp-3 text-[11px] leading-snug text-muted">{m.notes}</p>
                  )}
                  <div className="mt-auto flex items-center gap-1.5">
                    <button
                      onClick={() => onBindMachine?.(bound ? null : m)}
                      className={`btn !py-0.5 !text-[10px] ${bound ? "" : "btn-primary"}`}
                      title={bound ? "unbind from AI context" : "inject into every AI message"}
                    >
                      {bound ? "unbind" : "bind ? AI"}
                    </button>
                    <button
                      onClick={() => removeMachine(m.id)}
                      className="ml-auto rounded p-1 text-muted hover:text-bad"
                      title="delete machine"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {!machines.length && (
            <p className="py-10 text-center text-xs text-muted">
              no machines yet � add one (ransomware box, analysis VM�) then <b>bind ? AI</b> so the
              assistant always knows which target you're on
            </p>
          )}
        </div>
      )}
    </div>
  );
}











