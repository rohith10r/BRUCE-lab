import React, { useState, useEffect } from "react";
import { Plus, X, Check, ChevronDown, ChevronUp, AlertCircle, Brain } from "lucide-react";
import { api } from "../api.js";

export default function FlagPatterns() {
  const [patterns, setPatterns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", pattern: "", enabled: true });
  const [editingId, setEditingId] = useState(null);
  const [testInput, setTestInput] = useState("");
  const [testResult, setTestResult] = useState(null);
  const [error, setError] = useState("");

  const load = async () => {
    try {
      const res = await api("/flag-patterns");
      setPatterns(res);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const validateRegex = (pattern) => {
    try {
      new RegExp(pattern);
      return true;
    } catch {
      return false;
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.pattern.trim()) return;
    if (!validateRegex(form.pattern)) {
      setError("Invalid regex pattern");
      return;
    }
    try {
      if (editingId) {
        await api(`/flag-patterns/${editingId}`, {
          method: "PUT",
          body: { name: form.name, pattern: form.pattern, enabled: form.enabled },
        });
      } else {
        await api("/flag-patterns", {
          method: "POST",
          body: { name: form.name, pattern: form.pattern, enabled: form.enabled },
        });
      }
      setForm({ name: "", pattern: "", enabled: true });
      setShowForm(false);
      setEditingId(null);
      setError("");
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Delete this pattern?")) return;
    try {
      await api(`/flag-patterns/${id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const handleTest = async () => {
    if (!testInput.trim()) return;
    try {
      const res = await api("/flag-patterns/test", {
        method: "POST",
        body: { pattern: form.pattern || testInput, text: testInput },
      });
      setTestResult(res.matches || []);
    } catch (e) {
      setTestResult([`Error: ${e.message}`]);
    }
  };

  const startEdit = (p) => {
    setForm({ name: p.name, pattern: p.pattern, enabled: p.enabled });
    setEditingId(p.id);
    setShowForm(true);
  };

  const cancelEdit = () => {
    setForm({ name: "", pattern: "", enabled: true });
    setEditingId(null);
    setShowForm(false);
  };

  const builtinPatterns = [
    { name: "flag{...}", pattern: "flag\\{[^}]+\\}", desc: "Standard CTF flag format" },
    { name: "picoCTF{...}", pattern: "picoCTF\\{[^}]+\\}", desc: "picoCTF platform format" },
    { name: "HTB{...}", pattern: "HTB\\{[^}]+\\}", desc: "HackTheBox format" },
    { name: "THM{...}", pattern: "THM\\{[^}]+\\}", desc: "TryHackMe format" },
    { name: "Generic prefix{...}", pattern: "[A-Za-z][A-Za-z0-9_]{1,29}\\{[^}]+\\}", desc: "Any prefix with braces" },
    { name: "Bare high-entropy", pattern: "(?=.*[A-Z])(?=.*[a-z])(?=.*\\d)[A-Za-z0-9]{12,64}", desc: "No braces, mixed case + digits (flag/token context only)" },
  ];

  return (
    <div className="card p-3">
      <div className="mb-3 flex items-center justify-between">
        <span className="label flex items-center gap-1.5">
          <Brain size={12} className="text-accent" />
          Flag Patterns
        </span>
        <button onClick={() => { setShowForm(true); setEditingId(null); setForm({ name: "", pattern: "", enabled: true }); }} className="btn btn-primary !py-1">
          <Plus size={12} /> Add Pattern
        </button>
      </div>

      {error && <p className="mb-2 rounded bg-bad/10 px-2 py-1.5 text-[11px] text-bad">{error}</p>}

      {/* Built-in patterns reference */}
      <details className="mb-3 group">
        <summary className="flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-accent cursor-pointer">
          <ChevronDown size={11} className="transition-transform group-open:rotate-180" />
          Built-in patterns (reference)
        </summary>
        <div className="mt-2 space-y-1 text-[10px]">
          {builtinPatterns.map((p, i) => (
            <div key={i} className="flex items-center gap-2 px-2 py-1 rounded bg-raised/50">
              <code className="font-mono text-accent bg-term px-1.5 py-0.5 rounded">{p.pattern}</code>
              <span className="text-ink">{p.name}</span>
              <span className="text-muted">— {p.desc}</span>
            </div>
          ))}
        </div>
      </details>

      {/* Custom patterns list */}
      <div className="space-y-2">
        {loading ? (
          <p className="text-center text-muted py-4">Loading…</p>
        ) : patterns.length === 0 ? (
          <p className="text-center text-muted py-4">No custom patterns yet — add one above</p>
        ) : (
          patterns.map((p) => (
            <div key={p.id} className="rounded border border-edge bg-base p-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`font-mono text-xs font-semibold ${p.enabled ? "text-accent" : "text-muted"}`}>
                      {p.name}
                    </span>
                    {p.enabled && <span className="rounded bg-ok/10 px-1.5 py-0.5 text-[9px] font-semibold text-ok">enabled</span>}
                    {!p.enabled && <span className="rounded bg-muted/10 px-1.5 py-0.5 text-[9px] font-semibold text-muted">disabled</span>}
                  </div>
                  <code className="font-mono text-[10px] text-ink bg-term px-1.5 py-0.5 rounded block truncate">{p.pattern}</code>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => startEdit(p)} className="text-muted hover:text-accent p-1" title="Edit">
                    <ChevronUp size={12} />
                  </button>
                  <button onClick={() => handleDelete(p.id)} className="text-muted hover:text-bad p-1" title="Delete">
                    <X size={12} />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Add/Edit form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="mt-3 card p-3 border-accent/30 bg-accent/5">
          <h4 className="mb-2 text-sm font-semibold">{editingId ? "Edit Pattern" : "Add Custom Pattern"}</h4>
          <div className="mb-2">
            <label className="label">Name</label>
            <input className="input" placeholder="my_custom_flag" value={form.name} onChange={(e) => setForm({...form, name: e.target.value})} required />
          </div>
          <div className="mb-2">
            <label className="label">Regex Pattern (JavaScript)</label>
            <input className="input font-mono text-xs" placeholder="flag-[A-Za-z0-9]{10,30}" value={form.pattern} onChange={(e) => setForm({...form, pattern: e.target.value})} required />
            <p className="text-[10px] text-muted mt-0.5">Use JS regex syntax. Flags: gi (global, case-insensitive) applied automatically.</p>
          </div>
          <div className="mb-2 flex items-center gap-2">
            <input type="checkbox" id="enabled" checked={form.enabled} onChange={(e) => setForm({...form, enabled: e.target.checked})} />
            <label htmlFor="enabled" className="text-sm">Enabled</label>
          </div>
          <div className="mb-2">
            <label className="label">Test against sample text</label>
            <input className="input font-mono text-xs" placeholder="flag{test123} or FLAG-MYTOKEN" value={testInput} onChange={(e) => setTestInput(e.target.value)} />
            <button type="button" onClick={handleTest} className="btn mt-1 !py-1">Test Pattern</button>
            {testResult !== null && (
              <div className="mt-1 p-2 rounded bg-term font-mono text-[10px] text-muted">
                {Array.isArray(testResult) ? (testResult.length ? testResult.join(", ") : "No matches") : testResult}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={cancelEdit} className="btn">Cancel</button>
            <button type="submit" className="btn btn-primary">{editingId ? "Update" : "Add"}</button>
          </div>
        </form>
      )}

      {/* AI Integration hint */}
      <div className="mt-3 p-2 rounded bg-accent/10 border border-accent/20">
        <p className="text-xs text-accent flex items-center gap-1">
          <Brain size={11} />
          <strong>AI Integration:</strong> Custom patterns are automatically loaded by the Flag Auto-Hunter.
          When you add a pattern here, the AI/agent will also search for it during autonomous runs.
        </p>
      </div>
    </div>
  );
}