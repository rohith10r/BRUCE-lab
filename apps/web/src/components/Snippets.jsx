import React, { useEffect, useState, useMemo } from "react";
import { Copy, Check, Plus, Trash2, Search, Play } from "lucide-react";
import { api } from "../api.js";

function placeholders(body) {
  const set = new Set();
  const re = /\{\{(\w+)\}\}/g;
  let m;
  while ((m = re.exec(body)) !== null) set.add(m[1]);
  return [...set];
}

export default function Snippets({ onRun }) {
  const [items, setItems] = useState([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [fill, setFill] = useState(null); // {snippet, values:{}}
  const [copiedId, setCopiedId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ category: "general", name: "", body: "" });

  const load = () => api("/snippets").then(setItems).catch(console.error);
  useEffect(() => {
    load();
  }, []);

  const cats = useMemo(
    () => ["all", ...new Set(items.map((s) => s.category))],
    [items]
  );

  const filtered = items.filter((s) => {
    if (cat !== "all" && s.category !== cat) return false;
    if (!q) return true;
    return (s.name + s.body + s.category).toLowerCase().includes(q.toLowerCase());
  });

  function filled(sn, values) {
    return sn.body.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k] ?? `{{${k}}}`);
  }

  async function copySnippet(sn, values = {}) {
    const text = filled(sn, values);
    await navigator.clipboard.writeText(text);
    setCopiedId(sn.id);
    setTimeout(() => setCopiedId(null), 1200);
  }

  function startFill(sn) {
    const ph = placeholders(sn.body);
    if (ph.length === 0) {
      copySnippet(sn);
      return;
    }
    setFill({ snippet: sn, values: Object.fromEntries(ph.map((p) => [p, ""])) });
  }

  async function add(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.body.trim()) return;
    await api("/snippets", { method: "POST", body: form });
    setForm({ category: "general", name: "", body: "" });
    setShowForm(false);
    load();
  }

  async function remove(id) {
    await api(`/snippets/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <div className="flex h-full flex-col p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold">Snippets</h1>
          <p className="text-xs text-muted">
            {items.length} one-liners — click to fill placeholders and copy
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              className="input !w-44 !pl-8"
            />
          </div>
          <button onClick={() => setShowForm(true)} className="btn btn-primary">
            <Plus size={13} /> New
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {cats.map((c) => (
          <button
            key={c}
            onClick={() => setCat(c)}
            className={`rounded-full px-2.5 py-1 text-[10px] font-semibold transition-colors ${
              cat === c
                ? "bg-accent text-black"
                : "bg-raised text-muted hover:text-ink"
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {showForm && (
        <form onSubmit={add} className="card mb-3 space-y-2 p-3">
          <div className="flex gap-2">
            <input
              className="input !w-40"
              placeholder="category"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
            <input
              className="input flex-1"
              placeholder="name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <textarea
            className="input h-20 resize-none font-mono text-xs"
            placeholder="command body — use {{PLACEHOLDER}} for fill-ins"
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => setShowForm(false)} className="btn">
              cancel
            </button>
            <button type="submit" className="btn btn-primary">
              save
            </button>
          </div>
        </form>
      )}

      {fill && (
        <div className="card mb-3 border-accent/50 p-3">
          <div className="mb-2 text-xs font-semibold text-accent">
            Fill placeholders — {fill.snippet.name}
          </div>
          <div className="mb-2 flex flex-wrap gap-2">
            {placeholders(fill.snippet.body).map((p) => (
              <label key={p} className="text-[10px] text-muted">
                {p}
                <input
                  autoFocus={p === placeholders(fill.snippet.body)[0]}
                  className="input mt-0.5 !w-36 font-mono text-xs"
                  value={fill.values[p]}
                  onChange={(e) =>
                    setFill({
                      ...fill,
                      values: { ...fill.values, [p]: e.target.value },
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      copySnippet(fill.snippet, fill.values);
                      setFill(null);
                    }
                  }}
                />
              </label>
            ))}
          </div>
          <pre className="mb-2 overflow-x-auto rounded bg-term p-2 font-mono text-[11px] text-ok">
            {filled(fill.snippet, fill.values)}
          </pre>
          <div className="flex justify-end gap-1.5">
            <button onClick={() => setFill(null)} className="btn">
              cancel
            </button>
            <button
              onClick={() => {
                copySnippet(fill.snippet, fill.values);
                setFill(null);
              }}
              className="btn btn-primary"
            >
              <Copy size={12} /> copy filled
            </button>
            {onRun && (
              <button
                onClick={() => {
                  onRun(filled(fill.snippet, fill.values));
                  setFill(null);
                }}
                className="btn"
              >
                <Play size={12} /> send to terminal
              </button>
            )}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2 2xl:grid-cols-3">
          {filtered.map((sn) => (
            <div key={sn.id} className="card group p-2.5">
              <div className="mb-1 flex items-center gap-2">
                <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-accent">
                  {sn.category}
                </span>
                <span className="flex-1 truncate text-xs font-medium text-ink">
                  {sn.name}
                </span>
                <button
                  onClick={() => remove(sn.id)}
                  className="text-muted opacity-0 hover:text-bad group-hover:opacity-100"
                >
                  <Trash2 size={11} />
                </button>
              </div>
              <button
                onClick={() => startFill(sn)}
                className="w-full rounded bg-term px-2 py-1.5 text-left font-mono text-[10px] leading-relaxed text-muted hover:text-ok"
                title="Click to fill & copy"
              >
                <span className="block truncate">
                  {sn.body.length > 110 ? sn.body.slice(0, 110) + "…" : sn.body}
                </span>
              </button>
              <div className="mt-1.5 flex items-center gap-2">
                <button
                  onClick={() => startFill(sn)}
                  className="flex items-center gap-1 text-[10px] text-muted hover:text-accent"
                >
                  {copiedId === sn.id ? <Check size={10} className="text-ok" /> : <Copy size={10} />}
                  {placeholders(sn.body).length
                    ? `fill ${placeholders(sn.body).length} var`
                    : "copy"}
                </button>
                {onRun && (
                  <button
                    onClick={() => onRun(sn.body)}
                    className="flex items-center gap-1 text-[10px] text-muted hover:text-ok"
                  >
                    <Play size={10} /> terminal
                  </button>
                )}
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="col-span-full py-10 text-center text-xs text-muted">
              No snippets match — try another category or add one
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
