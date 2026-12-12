import React, { useEffect, useState, useRef } from "react";
import { Brain, X, Check, ArrowRight } from "lucide-react";
import { api } from "../api.js";

export default function MemoryToast({ candidate, clear }) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!candidate) {
      setSaving(false);
      setSaved(false);
      return;
    }
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => clear(), 25000);
    return () => clearTimeout(timerRef.current);
  }, [candidate, clear]);

  async function save() {
    if (!candidate || saving) return;
    setSaving(true);
    try {
      const flagLine = `**Flag:** \`${candidate.flag}\``;
      const sols = await api("/solutions");
      const exist = sols.find((s) => s.challenge_id === candidate.challenge_id);
      if (exist) {
        const w = exist.writeup || "";
        if (!w.includes(candidate.flag)) {
          await api(`/solutions/${exist.id}`, {
            method: "PUT",
            body: { writeup: w ? `${w}\n\n${flagLine}` : flagLine },
          });
        }
      } else {
        await api("/solutions", {
          method: "POST",
          body: {
            challenge_id: candidate.challenge_id ?? null,
            title: candidate.title,
            platform: candidate.platform || "",
            category: candidate.category || "",
            tags: candidate.tags || [],
            infra: candidate.infra || "",
            steps: [],
            tools: [],
            writeup: flagLine,
          },
        });
      }
      setSaved(true);
      setTimeout(() => clear(), 6000);
    } catch (err) {
      alert(`Memory save failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  if (!candidate) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 w-80 animate-[fadeIn_.15s_ease-out] card border-accent/50 p-3 shadow-2xl">
      <div className="mb-2 flex items-start justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-accent">
          <Brain size={13} />
          {saved ? "Saved to Memory" : "Flag verified"}
        </span>
        <button onClick={clear} className="text-muted hover:text-ink">
          <X size={13} />
        </button>
      </div>
      <p className="mb-1 break-all rounded bg-term px-2 py-1.5 font-mono text-[11px] text-ok">
        {candidate.flag}
      </p>
      <p className="mb-2 truncate text-[11px] text-muted" title={candidate.title}>
        {candidate.title}
      </p>
      {!saved ? (
        <div className="flex justify-end gap-1.5">
          <button onClick={clear} className="btn !py-1">
            dismiss
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="btn btn-primary !py-1"
          >
            <Check size={12} />
            {saving ? "saving…" : "save to Memory"}
          </button>
        </div>
      ) : (
        <div className="flex justify-end gap-1.5">
          <button
            onClick={() => {
              try {
                window.dispatchEvent(new CustomEvent("ctf:view-memory"));
              } catch {}
              clear();
            }}
            className="btn btn-primary !py-1"
          >
            open memory <ArrowRight size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
