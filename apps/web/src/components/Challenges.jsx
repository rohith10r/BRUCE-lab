import React, { useEffect, useState } from "react";
import { Plus, Play, CheckCircle2, XCircle, Search, X, Trash2, Globe, Lightbulb, Clock, Link2, AlertTriangle, Regex } from "lucide-react";
import { api } from "../api.js";
import DockerPanel from "./DockerPanel.jsx";
import Scans from "./Scans.jsx";
import Recon from "./Recon.jsx";
import RagSearch from "./RagSearch.jsx";
import HttpRepeater from "./HttpRepeater.jsx";
import FlagPatterns from "./FlagPatterns.jsx";

function dispatchSolved(detail) {
  try {
    window.dispatchEvent(new CustomEvent("ctf:solved", { detail }));
  } catch {}
}

// SQLite datetime('now') is UTC without a zone marker — parse as UTC
function parseUtc(s) {
  if (!s) return null;
  const t = Date.parse(String(s).replace(" ", "T") + "Z");
  return Number.isFinite(t) ? t : null;
}

function fmtElapsed(c) {
  const start = parseUtc(c.started_at);
  if (!start) return null;
  const end = parseUtc(c.solved_at) || Date.now();
  let mins = Math.max(0, Math.round((end - start) / 60000));
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  mins = mins % 60;
  if (h < 24) return `${h}h ${mins}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

const MODES = [
  { id: "compete", label: "Compete", desc: "Live CTF events" },
  { id: "practice", label: "Practice", desc: "HTB / THM boxes" },
  { id: "build", label: "Build", desc: "Your own challenges" },
];

export default function Challenges({ onOpen, onOpenWeb }) {
  const [challenges, setChallenges] = useState([]);
  const [mode, setMode] = useState("practice");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [verify, setVerify] = useState({ id: null, flag: "", result: null });
  const [selected, setSelected] = useState(null);
  const [burp, setBurp] = useState("");
  const [burpSaved, setBurpSaved] = useState(false);
  const [form, setForm] = useState({
    title: "",
    platform: "",
    category: "",
    points: 0,
    infra: "",
    tags: "",
    official_flag: "",
    description: "",
    hints: ["", "", ""],
    flag_pattern: "",
    requires: [],
  });
  const [allChallenges, setAllChallenges] = useState([]);

  const load = async () => {
    const rows = await api(`/challenges?mode=${mode}`);
    setChallenges(rows);
  };

  useEffect(() => {
    load().catch(console.error);
  }, [mode]);

  // all challenges (any mode) for the dependency picker
  useEffect(() => {
    api("/challenges")
      .then((rows) => setAllChallenges(rows))
      .catch(() => {});
  }, [showForm, selected]);

  async function save(e) {
    e.preventDefault();
    if (!form.title.trim()) return;
    await api("/challenges", {
      method: "POST",
      body: {
        ...form,
        mode,
        tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
        hints: form.hints.filter((h) => h.trim()),
      },
    });
    setForm({
      title: "",
      platform: "",
      category: "",
      points: 0,
      infra: "",
      tags: "",
      official_flag: "",
      description: "",
      hints: ["", "", ""],
      flag_pattern: "",
      requires: [],
    });
    setShowForm(false);
    load();
  }

  async function verifyFlag() {
    if (!verify.id || !verify.flag.trim()) return;
    const res = await api(`/challenges/${verify.id}/verify`, {
      method: "POST",
      body: { flag: verify.flag },
    });
    setVerify((v) => ({ ...v, result: res.correct }));
    load(); // refresh status / attempts / time tracking
    if (res.correct) {
      const c = challenges.find((x) => x.id === verify.id);
      if (c) {
        dispatchSolved({
          id: c.id,
          title: c.title,
          category: c.category,
          tags: c.tags,
          platform: c.platform,
        });
        // one-click "save solve to Memory" prompt
        try {
          window.dispatchEvent(
            new CustomEvent("ctf:verified", {
              detail: {
                challenge_id: c.id,
                title: c.title,
                platform: c.platform,
                category: c.category,
                tags: c.tags,
                infra: c.infra,
                flag: verify.flag.trim(),
              },
            })
          );
        } catch {}
      }
    }
  }

  async function setStatus(id, status) {
    await api(`/challenges/${id}`, { method: "PUT", body: { status } });
    if (status === "solved") {
      const c = challenges.find((x) => x.id === id);
      if (c)
        dispatchSolved({
          id: c.id,
          title: c.title,
          category: c.category,
          tags: c.tags,
          platform: c.platform,
        });
    }
    load();
  }

  const categories = React.useMemo(() => {
    const set = new Set();
    challenges.forEach((c) => {
      if (c.category) set.add(String(c.category).toLowerCase());
    });
    return [...set].sort();
  }, [challenges]);

  const filtered = challenges.filter((c) => {
    const hay = [c.title, c.platform, c.category, ...(c.tags || [])]
      .join(" ")
      .toLowerCase();
    if (q && !hay.includes(q.toLowerCase())) return false;
    if (cat && String(c.category || "").toLowerCase() !== cat) return false;
    return true;
  });

  const solved = challenges.filter((c) => c.status === "solved").length;
  const totalPts = challenges
    .filter((c) => c.status === "solved")
    .reduce((s, c) => s + (c.points || 0), 0);

  return (
    <div className="h-full overflow-y-auto p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold">Challenges</h1>
          <p className="text-xs text-muted">
            {solved}/{challenges.length} solved · {totalPts} pts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              className="input !w-48 !pl-8"
            />
          </div>
          <button onClick={() => setShowForm(true)} className="btn btn-primary">
            <Plus size={13} /> New
          </button>
        </div>
      </div>

      <div className="mb-4 flex gap-2">
        {MODES.map((m) => (
          <button
            key={m.id}
            onClick={() => setMode(m.id)}
            className={`rounded-md border px-3 py-2 text-left transition-colors ${
              mode === m.id
                ? "border-accent bg-accent/10"
                : "border-edge bg-panel hover:border-muted"
            }`}
          >
            <div
              className={`text-xs font-semibold ${
                mode === m.id ? "text-accent" : "text-ink"
              }`}
            >
              {m.label}
            </div>
            <div className="text-[10px] text-muted">{m.desc}</div>
          </button>
        ))}
      </div>

      {showForm && (
        <form onSubmit={save} className="card mb-4 grid grid-cols-2 gap-3 p-3">
          <div className="col-span-2">
            <label className="label">Title *</label>
            <input
              className="input"
              placeholder="challenge name"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Platform</label>
            <input
              className="input"
              placeholder="CTF name / HTB / custom"
              value={form.platform}
              onChange={(e) => setForm({ ...form, platform: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Category</label>
            <input
              className="input"
              placeholder="web / pwn / rev…"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Points</label>
            <input
              type="number"
              className="input"
              value={form.points}
              onChange={(e) => setForm({ ...form, points: +e.target.value })}
            />
          </div>
          <div>
            <label className="label">Tags (comma-sep)</label>
            <input
              className="input"
              placeholder="sqli, easy"
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <label className="label">Infrastructure (IPs, ports, services)</label>
            <input
              className="input"
              placeholder="10.10.10.x · 80/tcp http · 22/tcp ssh"
              value={form.infra}
              onChange={(e) => setForm({ ...form, infra: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <label className="label">Description</label>
            <textarea
              className="input h-24 resize-none"
              placeholder="Challenge description, background story, context..."
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="label">Hints (progressive — shown one at a time)</label>
              <button
                type="button"
                onClick={() => setForm({ ...form, hints: [...form.hints, ""] })}
                className="btn text-xs"
              >
                + Add hint
              </button>
            </div>
            <div className="space-y-1.5">
              {form.hints.map((h, i) => (
                <input
                  key={i}
                  className="input text-xs"
                  placeholder={`Hint ${i + 1} (revealed progressively)`}
                  value={h}
                  onChange={(e) => setForm({ ...form, hints: form.hints.map((x, j) => j === i ? e.target.value : x) })}
                />
              ))}
            </div>
          </div>
          <div>
            <label className="label" title="Custom regex the auto-hunter scans for in this challenge's outputs">
              Flag pattern (regex)
            </label>
            <input
              className="input font-mono text-xs"
              placeholder="e.g. hkcert24\\{[^}]+\\} or [0-9a-f]{32}"
              value={form.flag_pattern}
              onChange={(e) => setForm({ ...form, flag_pattern: e.target.value })}
            />
          </div>
          <div>
            <label className="label" title="Challenges that must be solved first (dependency chain)">
              Requires (solve first)
            </label>
            <select
              multiple
              className="input h-[70px] text-xs"
              value={form.requires.map(String)}
              onChange={(e) =>
                setForm({
                  ...form,
                  requires: [...e.target.selectedOptions].map((o) => Number(o.value)),
                })
              }
            >
              {allChallenges
                .filter((c) => c.title !== form.title)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} {c.status === "solved" ? "✓" : ""}
                  </option>
                ))}
            </select>
          </div>
          {mode === "build" && (
            <div className="col-span-2">
              <label className="label">
                Official flag (stored hashed — for validation)
              </label>
              <input
                className="input font-mono text-xs"
                placeholder="flag{...}"
                value={form.official_flag}
                onChange={(e) =>
                  setForm({ ...form, official_flag: e.target.value })
                }
              />
            </div>
          )}
          <div className="col-span-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="btn"
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Create challenge
            </button>
          </div>
        </form>
      )}

      {/* Category chips — always visible; web highlighted when present */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span className="label mr-1">cat</span>
        <button
          onClick={() => setCat("")}
          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            cat === ""
              ? "bg-accent text-black"
              : "bg-raised text-muted hover:text-ink"
          }`}
        >
          all
        </button>
        {categories.map((c) => (
          <button
            key={c}
            onClick={() => setCat(c === cat ? "" : c)}
            title={`Filter ${c} challenges`}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${
              cat === c
                ? "bg-accent text-black"
                : c === "web"
                ? "bg-raised text-accent ring-1 ring-accent/40 hover:bg-accent/20"
                : "bg-raised text-muted hover:text-ink"
            }`}
          >
            {c === "web" ? "🌐 web" : c}
          </button>
        ))}
        {categories.length === 0 && (
          <span className="text-[10px] text-muted">
            no categories yet — set category when creating (e.g. web)
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {filtered.map((c) => (
          <div key={c.id} className="card flex flex-col p-3">
            <div className="mb-1 flex items-start justify-between gap-2">
              <button
                onClick={() => onOpen(c)}
                className="text-left text-sm font-semibold text-ink hover:text-accent"
              >
                {c.title}
              </button>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  c.status === "solved"
                    ? "bg-ok/15 text-ok"
                    : c.status === "stuck"
                    ? "bg-[#8b5cf6]/15 text-[#a78bfa]"
                    : c.status === "in-progress"
                    ? "bg-warn/15 text-warn"
                    : "bg-bad/15 text-bad"
                }`}
              >
                {c.status}
              </span>
            </div>
            <div className="mb-2 flex flex-wrap gap-1.5 text-[10px]">
              {c.platform && (
                <span className="rounded bg-raised px-1.5 py-0.5 text-muted">
                  {c.platform}
                </span>
              )}
              {c.category && (
                <span className="rounded bg-accent/10 px-1.5 py-0.5 text-accent">
                  {c.category}
                </span>
              )}
              {c.points > 0 && (
                <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-warn">
                  {c.points} pts
                </span>
              )}
              {(c.tags || []).map((t) => (
                <span key={t} className="rounded bg-raised px-1.5 py-0.5 text-muted">
                  #{t}
                </span>
              ))}
            </div>
            {c.infra && (
              <p className="mb-2 truncate font-mono text-[10px] text-muted" title={c.infra}>
                {c.infra}
              </p>
            )}

            {(c.requires || []).length > 0 && <RequiresLine challenges={allChallenges} ids={c.requires} />}

            {(c.started_at || (c.attempt_count || 0) > 0) && (
              <div className="mb-1.5 flex items-center gap-2 text-[10px] text-muted">
                {fmtElapsed(c) && (
                  <span className="rounded bg-raised px-1.5 py-0.5 font-mono" title={c.solved_at ? `solved ${c.solved_at}` : `started ${c.started_at}`}>
                    ⏱ {fmtElapsed(c)}{c.solved_at ? "" : " (running)"}
                  </span>
                )}
                {(c.attempt_count || 0) > 0 && (
                  <span className="rounded bg-raised px-1.5 py-0.5 font-mono" title="failed attempts (wrong flags + failed payloads)">
                    {c.attempt_count} try{c.attempt_count === 1 ? "" : "ies"}
                  </span>
                )}
              </div>
            )}

            {c.mode === "build" && verify.id === c.id && (
              <div className="mb-2 flex items-center gap-1.5">
                <input
                  autoFocus
                  className="input !w-auto flex-1 font-mono text-xs"
                  placeholder="paste flag to verify"
                  value={verify.flag}
                  onChange={(e) =>
                    setVerify({ ...verify, flag: e.target.value, result: null })
                  }
                  onKeyDown={(e) => e.key === "Enter" && verifyFlag()}
                />
                <button onClick={verifyFlag} className="btn">
                  Check
                </button>
                {verify.result === true && (
                  <CheckCircle2 size={16} className="text-ok" />
                )}
                {verify.result === false && (
                  <XCircle size={16} className="text-bad" />
                )}
              </div>
            )}

            <div className="mt-auto flex items-center gap-1.5 pt-1">
              <button onClick={() => onOpen(c)} className="btn flex-1 justify-center">
                <Play size={12} /> Open workspace
              </button>
              {onOpenWeb &&
                (/^https?:\/\//i.test(String(c.url || "")) ||
                  /https?:\/\//i.test(String(c.infra || ""))) && (
                  <button
                    onClick={() => onOpenWeb(c.id)}
                    className="btn"
                    title="Browse live in Web view"
                  >
                    <Globe size={12} />
                  </button>
                )}
              <button
                onClick={() => {
                  const next = selected?.id === c.id ? null : c;
                  setSelected(next);
                  setBurp(next?.burp_notes || "");
                  setBurpSaved(false);
                }}
                className={`btn ${selected?.id === c.id ? "border-accent text-accent" : ""}`}
                title="Docker, scans, Burp notes & export"
              >
                tools
              </button>
              {c.status !== "solved" && (
                <button
                  onClick={() => setStatus(c.id, "solved")}
                  className="btn"
                  title="Mark solved"
                >
                  <CheckCircle2 size={12} />
                </button>
              )}
              <button
                onClick={async () => {
                  if (!window.confirm(`Delete "${c.title}"?`)) return;
                  await api(`/challenges/${c.id}`, { method: "DELETE" });
                  if (selected?.id === c.id) setSelected(null);
                  load();
                }}
                className="btn"
                title="Delete challenge"
              >
                <Trash2 size={12} />
              </button>
              {c.mode === "build" && c.official_flag_hash && (
                <button
                  onClick={() =>
                    setVerify({
                      id: verify.id === c.id ? null : c.id,
                      flag: "",
                      result: null,
                    })
                  }
                  className="btn"
                  title="Verify flag"
                >
                  flag?
                </button>
              )}
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="col-span-full py-12 text-center text-xs text-muted">
            No {mode} challenges yet — create one with the button above
          </div>
        )}
      </div>

      {selected && (
        <aside className="fixed inset-y-0 right-0 z-40 w-[380px] overflow-y-auto border-l border-edge bg-base p-4 shadow-2xl">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">{selected.title}</h2>
              <p className="text-[11px] text-muted">
                {[selected.platform, selected.category, selected.mode]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={selected.status}
                onChange={async (e) => {
                  const status = e.target.value;
                  await api(`/challenges/${selected.id}`, { method: "PUT", body: { status } });
                  setSelected((s) => ({ ...s, status }));
                  load();
                }}
                className={`input !w-auto !py-1 text-[11px] font-semibold ${
                  selected.status === "solved"
                    ? "text-ok"
                    : selected.status === "stuck"
                    ? "text-[#a78bfa]"
                    : selected.status === "in-progress"
                    ? "text-warn"
                    : "text-bad"
                }`}
                title="Status: open / in-progress / stuck (AI gets a hard-challenge directive) / solved"
              >
                <option value="open">open</option>
                <option value="in-progress">in-progress</option>
                <option value="stuck">stuck</option>
                <option value="solved">solved</option>
              </select>
              <button
                onClick={() => setSelected(null)}
                className="text-muted hover:text-ink"
              >
                <X size={15} />
              </button>
            </div>
          </div>
          <div className="space-y-3">
            <TimeCard challenge={selected} />
            <FlagPatternCard challenge={selected} onUpdate={setSelected} />
            <DependenciesCard challenge={selected} allChallenges={allChallenges} onUpdate={setSelected} />
            <AttemptsPanel challenge={selected} onUpdate={setSelected} />
            <DescriptionCard challenge={selected} onUpdate={setSelected} />
            <DockerPanel challenge={selected} />
            <Scans challengeId={selected.id} />
            <Recon challengeId={selected.id} />
            <RagSearch challengeId={selected.id} />
            <HttpRepeater
              challenge={selected}
              onLog={(txt) => {
                setBurp((b) => (b ? b + "\n\n" : "") + txt);
                setBurpSaved(false);
              }}
            />
            <FlagPatterns />
            <HintsPanel challenge={selected} onUpdate={setSelected} />
            <div className="card p-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="label">Burp / Collaborator</span>
                <button
                  onClick={async () => {
                    await api(`/challenges/${selected.id}`, {
                      method: "PUT",
                      body: { burp_notes: burp },
                    });
                    setSelected((s) => ({ ...s, burp_notes: burp }));
                    setBurpSaved(true);
                    setTimeout(() => setBurpSaved(false), 1500);
                  }}
                  className="text-[10px] text-muted hover:text-ok"
                >
                  {burpSaved ? "saved ✓" : "save"}
                </button>
              </div>
              <textarea
                value={burp}
                onChange={(e) => setBurp(e.target.value)}
                placeholder={"oast.example.com callbacks…\nrequests to replay…\npayload notes…"}
                className="input h-24 resize-none font-mono text-[11px]"
              />
            </div>
            <button
              onClick={async () => {
                try {
                  const res = await fetch(`/api/challenges/${selected.id}/export`);
                  if (!res.ok) throw new Error(`HTTP ${res.status}`);
                  const md = await res.text();
                  const blob = new Blob([md], { type: "text/markdown" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download =
                    selected.title.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase().slice(0, 60) +
                    "-writeup.md";
                  a.click();
                  URL.revokeObjectURL(url);
                } catch (err) {
                  alert(`Export failed: ${err.message}`);
                }
              }}
              className="btn w-full justify-center"
              title="Download memory + flags + notes + timeline as one Markdown file"
            >
              export writeup .md
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}

function RequiresLine({ challenges, ids }) {
  if (!ids?.length) return null;
  const items = ids
    .map((id) => challenges.find((c) => c.id === id))
    .filter(Boolean);
  if (!items.length) return null;
  const allSolved = items.every((c) => c.status === "solved");
  return (
    <div
      className={`mb-1.5 flex flex-wrap items-center gap-1 rounded border px-1.5 py-1 text-[10px] ${
        allSolved ? "border-ok/30 bg-ok/5 text-ok" : "border-warn/30 bg-warn/5 text-warn"
      }`}
      title={allSolved ? "All prerequisites solved" : "Prerequisites not solved yet"}
    >
      <span className="font-semibold">{allSolved ? "⛓" : "🔒"} requires:</span>
      {items.map((c) => (
        <span key={c.id} className="rounded bg-black/20 px-1 py-0.5">
          {c.title} {c.status === "solved" ? "✓" : "✗"}
        </span>
      ))}
    </div>
  );
}

function TimeCard({ challenge }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!challenge?.started_at || challenge?.solved_at) return;
    const t = setInterval(() => tick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, [challenge?.started_at, challenge?.solved_at]);

  const elapsed = fmtElapsed(challenge);
  if (!challenge?.started_at && !(challenge?.attempt_count > 0)) {
    return (
      <div className="card flex items-center gap-2 p-3 text-[11px] text-muted">
        <Clock size={12} />
        Time tracking starts on your first attempt or status change
      </div>
    );
  }
  return (
    <div className="card p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label flex items-center gap-1.5">
          <Clock size={12} /> Time & attempts
        </span>
        {elapsed && (
          <span className="font-mono text-[11px] text-ink">
            ⏱ {elapsed}
            {!challenge.solved_at && <span className="text-warn"> running</span>}
          </span>
        )}
      </div>
      <div className="space-y-0.5 text-[10px] text-muted font-mono">
        <div>started: {challenge.started_at || "—"}</div>
        <div>solved: {challenge.solved_at || "—"}</div>
        <div>attempts: {challenge.attempt_count || 0}</div>
      </div>
    </div>
  );
}

function FlagPatternCard({ challenge, onUpdate }) {
  const [value, setValue] = useState(challenge?.flag_pattern || "");
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setValue(challenge?.flag_pattern || "");
    setErr("");
    setSaved(false);
  }, [challenge?.id]);

  async function save() {
    setErr("");
    try {
      new RegExp(value); // validate before saving
    } catch (e) {
      setErr("invalid regex");
      return;
    }
    await api(`/challenges/${challenge.id}`, {
      method: "PUT",
      body: { flag_pattern: value },
    });
    onUpdate((s) => ({ ...s, flag_pattern: value }));
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <div className="card p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label flex items-center gap-1.5" title="Custom regex the auto-hunter scans for in terminal/HTTP/file output for THIS challenge">
          <Regex size={12} /> Flag pattern
        </span>
        <div className="flex gap-2.5">
          {saved && <span className="text-[10px] text-ok">saved ✓</span>}
          <button
            onClick={save}
            disabled={value === (challenge?.flag_pattern || "")}
            className="text-[10px] text-muted hover:text-ok disabled:opacity-40"
          >
            save
          </button>
        </div>
      </div>
      <input
        className={`input font-mono text-[11px] ${err ? "border-bad" : ""}`}
        placeholder="e.g. hkcert24\\{[^}]+\\}"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save()}
      />
      {err ? (
        <p className="mt-1 text-[10px] text-bad">{err}</p>
      ) : (
        <p className="mt-1 text-[10px] text-muted">
          matched first — before built-in patterns — by the auto-hunter
        </p>
      )}
    </div>
  );
}

function DependenciesCard({ challenge, allChallenges, onUpdate }) {
  const [ids, setIds] = useState(challenge?.requires || []);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setIds(challenge?.requires || []);
    setSaved(false);
  }, [challenge?.id]);

  const others = allChallenges.filter((c) => c.id !== challenge?.id);

  async function save() {
    await api(`/challenges/${challenge.id}`, {
      method: "PUT",
      body: { requires: ids },
    });
    onUpdate((s) => ({ ...s, requires: ids }));
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <div className="card p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label flex items-center gap-1.5" title="Challenges that must be solved first — AI pulls their writeups into context">
          <Link2 size={12} /> Dependencies
        </span>
        <div className="flex gap-2.5">
          {saved && <span className="text-[10px] text-ok">saved ✓</span>}
          <button
            onClick={save}
            className="text-[10px] text-muted hover:text-ok"
            disabled={JSON.stringify(ids) === JSON.stringify(challenge?.requires || [])}
          >
            save
          </button>
        </div>
      </div>
      <select
        multiple
        className="input h-[76px] text-[11px]"
        value={ids.map(String)}
        onChange={(e) => setIds([...e.target.selectedOptions].map((o) => Number(o.value)))}
      >
        {others.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title} {c.status === "solved" ? "✓" : `(${c.status})`}
          </option>
        ))}
      </select>
      <p className="mt-1 text-[10px] text-muted">
        {ids.length === 0
          ? "none — this challenge stands alone"
          : `${ids.length} prerequisite${ids.length === 1 ? "" : "s"} · their writeups feed the AI`}
      </p>
    </div>
  );
}

function AttemptsPanel({ challenge, onUpdate }) {
  const [attempts, setAttempts] = useState([]);
  const [kind, setKind] = useState("payload");
  const [value, setValue] = useState("");

  const load = async () => {
    try {
      setAttempts(await api(`/challenges/${challenge.id}/attempts`));
    } catch {}
  };

  useEffect(() => {
    setAttempts([]);
    load();
  }, [challenge?.id]);

  // pull fresh attempt_count/time fields after logging
  async function refreshChallenge() {
    try {
      const row = await api(`/challenges/${challenge.id}`);
      onUpdate?.(row);
    } catch {}
  }

  async function add() {
    if (!value.trim()) return;
    await api(`/challenges/${challenge.id}/attempts`, {
      method: "POST",
      body: { kind, value: value.trim() },
    });
    setValue("");
    load();
    refreshChallenge();
  }

  return (
    <div className="card p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label flex items-center gap-1.5" title="Wrong flags + failed payloads — injected into AI context as dead ends">
          <AlertTriangle size={12} /> Failed attempts
        </span>
        <span className="text-[10px] text-muted">{attempts.length}</span>
      </div>
      <div className="mb-1.5 flex gap-1.5">
        <select
          className="input !w-24 !py-1.5 text-[11px]"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="payload">payload</option>
          <option value="flag">wrong flag</option>
        </select>
        <input
          className="input flex-1 !py-1.5 font-mono text-[11px]"
          placeholder="what didn't work…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button onClick={add} disabled={!value.trim()} className="btn !py-1.5 text-xs">
          log
        </button>
      </div>
      <div className="max-h-40 space-y-1 overflow-y-auto">
        {attempts.length === 0 ? (
          <p className="py-1.5 text-center text-[10px] text-muted">nothing logged yet</p>
        ) : (
          attempts.map((a, i) => (
            <div
              key={`${a.source}-${a.id}-${i}`}
              className="group flex items-start gap-1.5 rounded border border-edge bg-base px-1.5 py-1"
            >
              <span
                className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${
                  a.kind === "flag" ? "bg-bad/10 text-bad" : "bg-warn/10 text-warn"
                }`}
              >
                {a.kind === "flag" ? "flag" : "payload"}
              </span>
              <span className="flex-1 break-all font-mono text-[10px] text-ink" title={a.value}>
                {a.value.length > 90 ? a.value.slice(0, 90) + "…" : a.value}
              </span>
              {a.source === "attempt" && (
                <button
                  onClick={async () => {
                    await api(`/attempts/${a.id}`, { method: "DELETE" });
                    load();
                    refreshChallenge();
                  }}
                  className="opacity-0 group-hover:opacity-100"
                  title="Remove from log"
                >
                  <X size={11} className="text-muted hover:text-bad" />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function DescriptionCard({ challenge, onUpdate }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(challenge?.description || "");

  useEffect(() => {
    setValue(challenge?.description || "");
    setEditing(false);
  }, [challenge?.id]);

  async function save() {
    await api(`/challenges/${challenge.id}`, {
      method: "PUT",
      body: { description: value },
    });
    onUpdate((s) => ({ ...s, description: value }));
    setEditing(false);
  }

  if (!editing) {
    return (
      <div className="card p-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="label">Description</span>
          <button
            onClick={() => setEditing(true)}
            className="text-[10px] text-muted hover:text-accent"
          >
            {challenge?.description ? "edit" : "add"}
          </button>
        </div>
        {challenge?.description ? (
          <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-ink">
            {challenge.description}
          </p>
        ) : (
          <p className="text-[11px] text-muted">No description yet</p>
        )}
      </div>
    );
  }

  return (
    <div className="card p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label">Description</span>
        <div className="flex gap-2.5">
          <button
            onClick={() => {
              setValue(challenge?.description || "");
              setEditing(false);
            }}
            className="text-[10px] text-muted hover:text-warn"
          >
            cancel
          </button>
          <button
            onClick={save}
            disabled={!value.trim()}
            className="text-[10px] text-muted hover:text-ok"
          >
            save
          </button>
        </div>
      </div>
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Challenge description, background story, context..."
        className="input h-24 resize-none text-[11px]"
      />
    </div>
  );
}

function HintsPanel({ challenge, onUpdate }) {
  const [hints, setHints] = useState([]);
  const [newHint, setNewHint] = useState("");
  const [editing, setEditing] = useState(null);
  const [editValue, setEditValue] = useState("");

  useEffect(() => {
    if (challenge?.hints) {
      try {
        setHints(JSON.parse(challenge.hints || "[]").filter(Boolean));
      } catch {
        setHints([]);
      }
    }
  }, [challenge?.hints]);

  async function saveHints() {
    if (!challenge) return;
    const filtered = hints.filter((h) => h.trim());
    await api(`/challenges/${challenge.id}`, {
      method: "PUT",
      body: { hints: JSON.stringify(filtered) },
    });
    onUpdate((s) => ({ ...s, hints: JSON.stringify(filtered) }));
  }

  function addHint() {
    if (!newHint.trim()) return;
    const updated = [...hints, newHint.trim()];
    setHints(updated);
    setNewHint("");
    api(`/challenges/${challenge.id}`, {
      method: "PUT",
      body: { hints: JSON.stringify(updated) },
    }).then(() => {
      onUpdate((s) => ({ ...s, hints: JSON.stringify(updated) }));
    });
  }

  return (
    <div className="card p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="label flex items-center gap-1.5">
          <Lightbulb size={12} /> Hints
        </span>
      </div>
      <div className="space-y-1.5">
        {hints.length === 0 ? (
          <p className="text-[11px] text-muted text-center py-2">No hints yet</p>
        ) : (
          hints.map((h, i) => (
            <div key={i} className="flex items-center gap-1.5 p-1.5 rounded border border-edge bg-base">
              <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[9px] text-accent">
                #{i + 1}
              </span>
              <span className="flex-1 truncate text-[11px] text-ink">{h}</span>
            </div>
          )))}
      </div>
      <div className="mt-2 flex gap-1.5">
        <input
          className="input !py-1.5 flex-1 font-mono text-xs"
          placeholder="Add a hint..."
          value={newHint}
          onChange={(e) => setNewHint(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && newHint.trim() && addHint()}
        />
        <button onClick={addHint} disabled={!newHint.trim()} className="btn btn-primary !py-1">
          Add
        </button>
      </div>
    </div>
  );
}
