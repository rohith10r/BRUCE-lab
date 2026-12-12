import React, { useEffect, useState } from "react";
import { Plus, Copy, Trash2, Check, Search } from "lucide-react";
import { api } from "../api.js";

export default function FlagsVault() {
  const [flags, setFlags] = useState([]);
  const [q, setQ] = useState("");
  const [form, setForm] = useState({
    flag: "",
    challenge: "",
    platform: "",
    points: 0,
    status: "solved",
  });
  const [copiedId, setCopiedId] = useState(null);

  const load = () => api("/flags").then(setFlags).catch(console.error);
  useEffect(() => {
    load();
  }, []);

  async function add(e) {
    e.preventDefault();
    if (!form.flag.trim()) return;
    await api("/flags", { method: "POST", body: form });
    if (form.status === "solved" && form.challenge.trim().length > 2) {
      try {
        window.dispatchEvent(
          new CustomEvent("ctf:solved", {
            detail: {
              title: form.challenge.trim(),
              platform: form.platform,
            },
          })
        );
      } catch {}
    }
    setForm({ flag: "", challenge: "", platform: "", points: 0, status: "solved" });
    load();
  }

  async function remove(id) {
    try {
      await api(`/flags/${id}`, { method: "DELETE" });
      load();
    } catch (err) {
      alert(`Delete failed: ${err.message}`);
    }
  }

  function copy(f) {
    navigator.clipboard.writeText(f.flag);
    setCopiedId(f.id);
    setTimeout(() => setCopiedId(null), 1200);
  }

  const filtered = flags.filter((f) =>
    [f.flag, f.challenge, f.platform].join(" ").toLowerCase().includes(q.toLowerCase())
  );

  const totalPoints = flags
    .filter((f) => f.status === "solved")
    .reduce((s, f) => s + (f.points || 0), 0);

  return (
    <div className="flex h-full flex-col p-4">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-base font-semibold">Flag Vault</h1>
          <p className="text-xs text-muted">
            {flags.filter((f) => f.status === "solved").length} solved ·{" "}
            {flags.filter((f) => f.status !== "solved").length} pending ·{" "}
            <span className="text-ok">{totalPoints} pts</span>
          </p>
        </div>
        <div className="relative">
          <Search
            size={13}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search flags…"
            className="input !w-56 !pl-8"
          />
        </div>
      </div>

      <form onSubmit={add} className="card mb-4 flex flex-wrap items-end gap-2 p-3">
        <div className="min-w-[240px] flex-1">
          <label className="label">Flag</label>
          <input
            className="input font-mono text-xs"
            placeholder="flag{...}"
            value={form.flag}
            onChange={(e) => setForm({ ...form, flag: e.target.value })}
          />
        </div>
        <div className="min-w-[140px] flex-1">
          <label className="label">Challenge</label>
          <input
            className="input"
            placeholder="challenge name"
            value={form.challenge}
            onChange={(e) => setForm({ ...form, challenge: e.target.value })}
          />
        </div>
        <div className="w-28">
          <label className="label">Platform</label>
          <input
            className="input"
            placeholder="HTB"
            value={form.platform}
            onChange={(e) => setForm({ ...form, platform: e.target.value })}
          />
        </div>
        <div className="w-20">
          <label className="label">Points</label>
          <input
            type="number"
            className="input"
            value={form.points}
            onChange={(e) => setForm({ ...form, points: +e.target.value })}
          />
        </div>
        <div className="w-28">
          <label className="label">Status</label>
          <select
            className="input"
            value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value })}
          >
            <option value="solved">Solved</option>
            <option value="unsolved">Unsolved</option>
            <option value="partial">Partial</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary">
          <Plus size={13} /> Add
        </button>
      </form>

      <div className="card min-h-0 flex-1 overflow-auto">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 border-b border-edge bg-raised">
            <tr className="text-muted">
              <th className="px-3 py-2 font-medium">Flag</th>
              <th className="px-3 py-2 font-medium">Challenge</th>
              <th className="px-3 py-2 font-medium">Platform</th>
              <th className="px-3 py-2 font-medium">Pts</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((f) => (
              <tr key={f.id} className="border-b border-edge/50 hover:bg-raised/50">
                <td className="px-3 py-2 font-mono">
                  <button
                    onClick={() => copy(f)}
                    className="group flex items-center gap-1.5 text-ink hover:text-accent"
                    title="Copy flag"
                  >
                    <span className="max-w-[280px] truncate">{f.flag}</span>
                    {copiedId === f.id ? (
                      <Check size={11} className="text-ok" />
                    ) : (
                      <Copy size={11} className="text-muted group-hover:text-accent" />
                    )}
                  </button>
                </td>
                <td className="px-3 py-2 text-ink">{f.challenge || "—"}</td>
                <td className="px-3 py-2 text-muted">{f.platform || "—"}</td>
                <td className="px-3 py-2 font-mono text-muted">{f.points}</td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      f.status === "solved"
                        ? "bg-ok/15 text-ok"
                        : f.status === "partial"
                        ? "bg-warn/15 text-warn"
                        : "bg-bad/15 text-bad"
                    }`}
                  >
                    {f.status}
                  </span>
                </td>
                <td className="px-3 py-2 text-muted">
                  {f.created_at?.slice(0, 10)}
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    onClick={() => remove(f.id)}
                    className="text-muted hover:text-bad"
                  >
                    <Trash2 size={12} />
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-muted">
                  No flags yet — add your first one above
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
