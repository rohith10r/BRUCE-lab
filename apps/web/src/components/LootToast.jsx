import React, { useEffect, useState, useRef } from "react";
import { KeyRound, X, Check } from "lucide-react";
import { api } from "../api.js";

export default function LootToast({ candidate, clear }) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [label, setLabel] = useState("");
  const timerRef = useRef(null);

  useEffect(() => {
    if (!candidate) {
      setSaved(false);
      setSaving(false);
      setLabel("");
      return;
    }
    setLabel(candidate.label || "");
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => clear(), 15000);
    return () => clearTimeout(timerRef.current);
  }, [candidate, clear]);

  async function save() {
    if (!candidate || saving) return;
    setSaving(true);
    try {
      await api("/loot", {
        method: "POST",
        body: {
          kind: candidate.kind,
          label: label || candidate.label,
          value: candidate.value,
          source: "terminal capture",
        },
      });
      setSaved(true);
      setTimeout(() => clear(), 1800);
    } catch (err) {
      alert(`Save failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  if (!candidate) return null;

  const preview =
    candidate.value.length > 90
      ? candidate.value.slice(0, 90) + "…"
      : candidate.value;

  return (
    <div className="fixed bottom-4 left-4 z-50 w-80 card border-warn/50 p-3 shadow-2xl">
      <div className="mb-2 flex items-start justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-warn">
          <KeyRound size={13} />
          {saved ? "Loot saved" : `Possible ${candidate.label}`}
        </span>
        <button onClick={clear} className="text-muted hover:text-ink">
          <X size={13} />
        </button>
      </div>
      <p className="mb-2 break-all rounded bg-term px-2 py-1.5 font-mono text-[11px] text-warn">
        {preview}
      </p>
      {!saved && (
        <>
          <input
            className="input mb-2 !py-1 text-xs"
            placeholder="label (optional)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <div className="flex justify-end gap-1.5">
            <button onClick={clear} className="btn !py-1">
              dismiss
            </button>
            <button onClick={save} disabled={saving} className="btn btn-primary !py-1">
              <Check size={12} />
              {saving ? "saving…" : "save to loot"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
