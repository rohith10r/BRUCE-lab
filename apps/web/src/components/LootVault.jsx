import React, { useEffect, useState } from "react";
import { Plus, Copy, Trash2, Check, KeyRound, Hash, Terminal, Wand2 } from "lucide-react";
import { api } from "../api.js";

const KINDS = [
  { id: "cred", label: "Credentials", icon: KeyRound, color: "text-warn" },
  { id: "hash", label: "Hashes", icon: Hash, color: "text-accent" },
  { id: "key", label: "Keys", icon: KeyRound, color: "text-ok" },
  { id: "other", label: "Other", icon: Terminal, color: "text-muted" },
];

// detect hash type from a pasted value → suggest cracking commands
function detectHash(v) {
  const s = v.trim();
  if (/^\$2[aby]\$\d\d\$/.test(s))
    return { type: "bcrypt", hashcat: `hashcat -m 3200 hash.txt rockyou.txt`, john: `john --format=bcrypt hash.txt` };
  if (/^\$6\$/.test(s))
    return { type: "sha512crypt", hashcat: `hashcat -m 1800 hash.txt rockyou.txt`, john: `john --format=sha512crypt hash.txt` };
  if (/^\$5\$/.test(s))
    return { type: "sha256crypt", hashcat: `hashcat -m 7400 hash.txt rockyou.txt`, john: `john --format=sha256crypt hash.txt` };
  if (/^[a-fA-F0-9]{32}$/.test(s))
    return { type: "md5 / ntlm", hashcat: `hashcat -m 0 hash.txt rockyou.txt  # or -m 1000 for NTLM`, john: `john --format=raw-md5 hash.txt` };
  if (/^[a-fA-F0-9]{40}$/.test(s))
    return { type: "sha1", hashcat: `hashcat -m 100 hash.txt rockyou.txt`, john: `john --format=raw-sha1 hash.txt` };
  if (/^[a-fA-F0-9]{56}$/.test(s))
    return { type: "sha224", hashcat: `hashcat -m 1300 hash.txt rockyou.txt`, john: `john --format=raw-sha224 hash.txt` };
  if (/^[a-fA-F0-9]{64}$/.test(s))
    return { type: "sha256", hashcat: `hashcat -m 1400 hash.txt rockyou.txt`, john: `john --format=raw-sha256 hash.txt` };
  if (/^[a-fA-F0-9]{96}$/.test(s))
    return { type: "sha384", hashcat: `hashcat -m 1500 hash.txt rockyou.txt`, john: `john --format=raw-sha384 hash.txt` };
  if (/^[a-fA-F0-9]{128}$/.test(s))
    return { type: "sha512", hashcat: `hashcat -m 1700 hash.txt rockyou.txt`, john: `john --format=raw-sha512 hash.txt` };
  if (/^\$apr1\$/.test(s))
    return { type: "apr1 (apache)", hashcat: `hashcat -m 1600 hash.txt rockyou.txt`, john: `john --format=md5apr1 hash.txt` };
  return null;
}

export default function LootVault({ onRun }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ kind: "cred", label: "", value: "", source: "" });
  const [copiedId, setCopiedId] = useState(null);
  const [revealed, setRevealed] = useState({});
  const [hashInput, setHashInput] = useState("");
  const [hashToolOpen, setHashToolOpen] = useState(false);

  const load = () => api("/loot").then(setItems).catch(console.error);
  useEffect(() => {
    load();
  }, []);

  async function add(e) {
    e.preventDefault();
    if (!form.value.trim()) return;
    await api("/loot", { method: "POST", body: form });
    setForm({ kind: "cred", label: "", value: "", source: "" });
    load();
  }

  async function remove(id) {
    await api(`/loot/${id}`, { method: "DELETE" });
    load();
  }

  function copy(it) {
    navigator.clipboard.writeText(it.value);
    setCopiedId(it.id);
    setTimeout(() => setCopiedId(null), 1200);
  }

  const counts = KINDS.map((k) => ({
    ...k,
    n: items.filter((i) => i.kind === k.id).length,
  }));

  const detected = hashInput.trim() ? detectHash(hashInput) : null;

  return (
    <div className="h-full overflow-y-auto p-4">
      <div className="mb-4">
        <h1 className="text-base font-semibold">Loot Vault</h1>
        <p className="text-xs text-muted">
          creds, hashes & keys found during tests — values hidden until revealed
        </p>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {counts.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.id} className="card flex items-center gap-2.5 p-3">
              <Icon size={16} className={k.color} />
              <div>
                <div className="text-sm font-semibold text-ink">{k.n}</div>
                <div className="text-[10px] text-muted">{k.label}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* #7 — hash / credential quick-tool */}
      <div className="card mb-4 p-3">
        <button
          onClick={() => setHashToolOpen((o) => !o)}
          className="flex w-full items-center gap-2 text-left"
        >
          <Wand2 size={14} className="text-accent" />
          <span className="text-xs font-semibold text-ink">Hash quick-tool</span>
          <span className="text-[10px] text-muted">
            paste a hash → detect type → crack commands
          </span>
          <span className="ml-auto text-[10px] text-muted">
            {hashToolOpen ? "▲" : "▼"}
          </span>
        </button>
        {hashToolOpen && (
          <div className="mt-2.5">
            <input
              className="input font-mono text-xs"
              placeholder="paste hash (md5/sha1/sha256/bcrypt/…)"
              value={hashInput}
              onChange={(e) => setHashInput(e.target.value)}
            />
            {hashInput.trim() && !detected && (
              <p className="mt-1.5 text-[10px] text-warn">
                unrecognized hash format — try a hex digest or $2a$/$6$ style
              </p>
            )}
            {detected && (
              <div className="mt-2 rounded border border-edge bg-term p-2.5">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                    {detected.type}
                  </span>
                  <button
                    onClick={() => {
                      api("/loot", {
                        method: "POST",
                        body: { kind: "hash", label: detected.type, value: hashInput.trim(), source: "hash quick-tool" },
                      }).then(load);
                      setHashInput("");
                    }}
                    className="text-[10px] text-muted hover:text-ok"
                  >
                    + save to loot
                  </button>
                </div>
                <div className="space-y-1.5 font-mono text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="w-14 shrink-0 text-[9px] uppercase text-muted">hashcat</span>
                    <code className="min-w-0 flex-1 truncate text-ok">{detected.hashcat}</code>
                    <button
                      onClick={() => navigator.clipboard.writeText(detected.hashcat)}
                      className="text-muted hover:text-accent"
                      title="Copy"
                    >
                      <Copy size={11} />
                    </button>
                    {onRun && (
                      <button
                        onClick={() => onRun(`echo '${hashInput.trim()}' > hash.txt; ${detected.hashcat}`)}
                        className="text-muted hover:text-ok"
                        title="Send to terminal"
                      >
                        <Terminal size={11} />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-14 shrink-0 text-[9px] uppercase text-muted">john</span>
                    <code className="min-w-0 flex-1 truncate text-ok">{detected.john}</code>
                    <button
                      onClick={() => navigator.clipboard.writeText(detected.john)}
                      className="text-muted hover:text-accent"
                      title="Copy"
                    >
                      <Copy size={11} />
                    </button>
                    {onRun && (
                      <button
                        onClick={() => onRun(`echo '${hashInput.trim()}' > hash.txt; ${detected.john}`)}
                        className="text-muted hover:text-ok"
                        title="Send to terminal"
                      >
                        <Terminal size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <form onSubmit={add} className="card mb-4 flex flex-wrap items-end gap-2 p-3">
        <div className="w-32">
          <label className="label">Type</label>
          <select
            className="input"
            value={form.kind}
            onChange={(e) => setForm({ ...form, kind: e.target.value })}
          >
            {KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-[140px] flex-1">
          <label className="label">Label</label>
          <input
            className="input"
            placeholder="root@10.10.10.10 / admin hash…"
            value={form.label}
            onChange={(e) => setForm({ ...form, label: e.target.value })}
          />
        </div>
        <div className="min-w-[220px] flex-[2]">
          <label className="label">Value</label>
          <input
            className="input font-mono text-xs"
            placeholder="password / hash / key"
            value={form.value}
            onChange={(e) => setForm({ ...form, value: e.target.value })}
          />
        </div>
        <div className="w-40">
          <label className="label">Source</label>
          <input
            className="input"
            placeholder="where found"
            value={form.source}
            onChange={(e) => setForm({ ...form, source: e.target.value })}
          />
        </div>
        <button type="submit" className="btn btn-primary">
          <Plus size={13} /> Add
        </button>
      </form>

      <div className="card overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-edge bg-raised">
            <tr className="text-muted">
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Label</th>
              <th className="px-3 py-2 font-medium">Value</th>
              <th className="px-3 py-2 font-medium">Source</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const k = KINDS.find((x) => x.id === it.kind) || KINDS[3];
              const Icon = k.icon;
              const shown = revealed[it.id];
              return (
                <tr key={it.id} className="border-b border-edge/50 hover:bg-raised/50">
                  <td className="px-3 py-2">
                    <span className={`flex items-center gap-1.5 ${k.color}`}>
                      <Icon size={12} />
                      <span className="text-[10px] uppercase">{it.kind}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2 text-ink">{it.label || "—"}</td>
                  <td className="px-3 py-2 font-mono">
                    <button
                      onClick={() => setRevealed((r) => ({ ...r, [it.id]: !r[it.id] }))}
                      className="mr-2 text-muted hover:text-accent"
                      title={shown ? "Hide" : "Reveal"}
                    >
                      {shown ? "🙈" : "👁"}
                    </button>
                    <span className={shown ? "text-ok" : "text-muted"}>
                      {shown ? it.value : "••••••••"}
                    </span>
                    {shown && (
                      <button
                        onClick={() => copy(it)}
                        className="ml-2 text-muted hover:text-accent"
                        title="Copy"
                      >
                        {copiedId === it.id ? (
                          <Check size={11} className="text-ok" />
                        ) : (
                          <Copy size={11} />
                        )}
                      </button>
                    )}
                  </td>
                  <td className="px-3 py-2 text-muted">{it.source || "—"}</td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => remove(it.id)} className="text-muted hover:text-bad">
                      <Trash2 size={12} />
                    </button>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-muted">
                  No loot yet — captured creds and hashes land here
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
