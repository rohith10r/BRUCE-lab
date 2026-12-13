import React, { useEffect, useState } from "react";
import { Plus, Search, Trash2, X, ChevronRight, Download, Copy, Check } from "lucide-react";
import { api } from "../api.js";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

function buildReport(s) {
  const lines = [];
  lines.push(`# ${s.title}`);
  lines.push("");
  const meta = [
    s.platform && `**Platform:** ${s.platform}`,
    s.category && `**Category:** ${s.category}`,
    s.created_at && `**Date:** ${s.created_at.slice(0, 10)}`,
  ].filter(Boolean);
  if (meta.length) lines.push(meta.join("  \n"), "");
  if (s.tags?.length) {
    lines.push(`**Tags:** ${s.tags.map((t) => `\`${t}\``).join(" ")}`, "");
  }
  if (s.infra) lines.push(`## Infrastructure\n\n\`\`\`\n${s.infra}\n\`\`\`\n`);
  if (s.tools?.length) lines.push(`## Tools\n\n${s.tools.map((t) => `- ${t}`).join("\n")}\n`);
  if (s.steps?.length) {
    lines.push(`## Attack path\n`);
    s.steps.forEach((st, i) => lines.push(`${i + 1}. ${st}`));
    lines.push("");
  }
  if (s.writeup) lines.push(`## Writeup\n\n${s.writeup}\n`);
  lines.push("---\n*Exported from Bruce Lab*");
  return lines.join("\n");
}

function exportReport(s) {
  const md = buildReport(s);
  const blob = new Blob([md], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download =
    s.title.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase().slice(0, 60) + ".md";
  a.click();
  URL.revokeObjectURL(url);
}

const emptyForm = {
  title: "",
  platform: "",
  category: "",
  tags: "",
  infra: "",
  steps: "",
  tools: "",
  writeup: "",
};

export default function Memory({ onOpenChallenge }) {
  const [items, setItems] = useState([]);
  const [q, setQ] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState(null);
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const load = async () => {
    const rows = q
      ? await api(`/solutions/search?q=${encodeURIComponent(q)}`)
      : await api("/solutions");
    setItems(rows);
  };

  useEffect(() => {
    load().catch(console.error);
  }, [q]);

  async function save(e) {
    e.preventDefault();
    if (!form.title.trim()) return;
    await api("/solutions", {
      method: "POST",
      body: {
        ...form,
        tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
        steps: form.steps.split("\n").map((s) => s.trim()).filter(Boolean),
        tools: form.tools.split(",").map((t) => t.trim()).filter(Boolean),
      },
    });
    setForm(emptyForm);
    setShowForm(false);
    load();
  }

  async function remove(id) {
    await api(`/solutions/${id}`, { method: "DELETE" });
    if (selected?.id === id) setSelected(null);
    load();
  }

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold">Memory</h1>
            <p className="text-xs text-muted">
              {items.length} saved solutions — similar challenges will remind you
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
                placeholder="Search past solves…"
                className="input !w-56 !pl-8"
              />
            </div>
            <button
              onClick={() => setShowForm((s) => !s)}
              className="btn btn-primary"
            >
              <Plus size={13} /> Save solution
            </button>
          </div>
        </div>

        {showForm && (
          <form onSubmit={save} className="card mb-4 grid grid-cols-2 gap-3 p-3">
            <div className="col-span-2">
              <label className="label">Title *</label>
              <input
                className="input"
                placeholder="e.g. SQLi in login form"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Platform</label>
              <input
                className="input"
                placeholder="HTB / picoCTF / custom"
                value={form.platform}
                onChange={(e) => setForm({ ...form, platform: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Category</label>
              <input
                className="input"
                placeholder="web, pwn, crypto…"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Tags (comma-sep)</label>
              <input
                className="input"
                placeholder="sqli, login-bypass"
                value={form.tags}
                onChange={(e) => setForm({ ...form, tags: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Tools</label>
              <input
                className="input"
                placeholder="sqlmap, burp"
                value={form.tools}
                onChange={(e) => setForm({ ...form, tools: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <label className="label">Infrastructure</label>
              <input
                className="input"
                placeholder="IP, ports, services, docker setup…"
                value={form.infra}
                onChange={(e) => setForm({ ...form, infra: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <label className="label">Attack path (one step per line)</label>
              <textarea
                className="input h-20 resize-none font-mono text-xs"
                placeholder={"enumerate dirs\nfind sqli\nexploit sqlmap"}
                value={form.steps}
                onChange={(e) => setForm({ ...form, steps: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <label className="label">Writeup (markdown)</label>
              <textarea
                className="input h-24 resize-none font-mono text-xs"
                placeholder="How you solved it…"
                value={form.writeup}
                onChange={(e) => setForm({ ...form, writeup: e.target.value })}
              />
            </div>
            <div className="col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="btn"
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save to memory
              </button>
            </div>
          </form>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
            {items.map((it) => (
              <div
                key={it.id}
                className={`card cursor-pointer p-3 transition-colors hover:border-accent/60 ${
                  selected?.id === it.id ? "border-accent" : ""
                }`}
                onClick={() => setSelected(it)}
              >
                <div className="mb-1.5 flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold leading-snug text-ink">
                    {it.title}
                  </h3>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(it.id);
                    }}
                    className="text-muted hover:text-bad"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="mb-2 flex flex-wrap gap-1.5 text-[10px]">
                  {it.platform && (
                    <span className="rounded bg-raised px-1.5 py-0.5 text-muted">
                      {it.platform}
                    </span>
                  )}
                  {it.category && (
                    <span className="rounded bg-accent/10 px-1.5 py-0.5 text-accent">
                      {it.category}
                    </span>
                  )}
                  {(it.tags || []).map((t) => (
                    <span
                      key={t}
                      className="rounded bg-raised px-1.5 py-0.5 text-muted"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
                {it.steps?.length > 0 && (
                  <ol className="space-y-0.5 border-l border-edge pl-2 text-[11px] text-muted">
                    {it.steps.slice(0, 4).map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                    {it.steps.length > 4 && (
                      <li className="text-accent">+{it.steps.length - 4} more</li>
                    )}
                  </ol>
                )}
              </div>
            ))}
            {items.length === 0 && (
              <div className="col-span-full py-12 text-center text-xs text-muted">
                {q
                  ? "No matching solutions — try different keywords"
                  : "Memory is empty — save your first solution after solving a challenge"}
              </div>
            )}
          </div>
        </div>
      </div>

      {selected && (
        <aside className="flex w-[420px] shrink-0 flex-col border-l border-edge bg-panel">
          <div className="flex items-start justify-between border-b border-edge px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">{selected.title}</h2>
              <p className="text-[11px] text-muted">
                {[selected.platform, selected.category].filter(Boolean).join(" · ")}
              </p>
            </div>
            <button
              onClick={() => setSelected(null)}
              className="text-muted hover:text-ink"
            >
              <X size={15} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[13px]">
            {selected.infra && (
              <div className="mb-3">
                <div className="label mb-1">Infrastructure</div>
                <p className="rounded bg-raised px-2 py-1.5 font-mono text-xs text-ink">
                  {selected.infra}
                </p>
              </div>
            )}
            {selected.tools?.length > 0 && (
              <div className="mb-3">
                <div className="label mb-1">Tools</div>
                <div className="flex flex-wrap gap-1.5">
                  {selected.tools.map((t) => (
                    <span
                      key={t}
                      className="rounded bg-raised px-2 py-0.5 font-mono text-[11px] text-ink"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {selected.steps?.length > 0 && (
              <div className="mb-3">
                <div className="label mb-1">Attack path</div>
                <ol className="space-y-1.5">
                  {selected.steps.map((s, i) => (
                    <li key={i} className="flex gap-2 text-xs">
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[9px] font-bold text-accent">
                        {i + 1}
                      </span>
                      <span className="text-ink">{s}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {selected.writeup && (
              <div>
                <div className="label mb-1">Writeup</div>
                <div className="prose prose-invert prose-sm max-w-none">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {selected.writeup}
                  </ReactMarkdown>
                </div>
              </div>
            )}
          </div>
          {onOpenChallenge && (
            <div className="border-t border-edge p-3">
              <div className="mb-2 flex gap-1.5">
                <button
                  onClick={() => exportReport(selected)}
                  className="btn flex-1 justify-center"
                  title="Download Markdown writeup"
                >
                  <Download size={12} /> export .md
                </button>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(buildReport(selected));
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1200);
                  }}
                  className="btn"
                  title="Copy report to clipboard"
                >
                  {copied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                </button>
              </div>
              <button
                onClick={() => onOpenChallenge(selected)}
                className="btn w-full justify-center"
              >
                Open in workbench <ChevronRight size={13} />
              </button>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}

