import React, { useEffect, useState, useRef } from "react";
import { Flag, X, Check, Archive } from "lucide-react";
import { api } from "../api.js";
import { extractFlag } from "../flags.js";

export default function FlagToast({ candidate, clear }) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [challenge, setChallenge] = useState("");
  const timerRef = useRef(null);

  // candidate can be:
  // 1. raw string (clipboard/selection)
  // 2. { text, auto, source } from server flag hunter
  // 3. { flags: [...], alreadyVaulted: [...], source, solved } from server broadcast
  const isObj = candidate && typeof candidate === "object";
  
  // Handle broadcast format (multiple flags)
  if (isObj && (candidate.flags || candidate.alreadyVaulted)) {
    const allFlags = [...(candidate.flags || []), ...(candidate.alreadyVaulted || [])];
    if (!allFlags.length) return null;
    
    // Show toast for the first flag, cycle through them
    const [flagIndex, setFlagIndex] = useState(0);
    const flag = allFlags[flagIndex];
    const isFresh = candidate.flags?.includes(flag);
    
    useEffect(() => {
      clearTimeout(timerRef.current);
      // Cycle through flags every 3 seconds
      timerRef.current = setInterval(() => {
        setFlagIndex((i) => (i + 1) % allFlags.length);
      }, 3000);
      // Auto-dismiss after 15 seconds
      timerRef.current = setTimeout(() => clear(), 15000);
      return () => clearTimeout(timerRef.current);
    }, [allFlags, clear]);

    return (
      <div className="fixed bottom-4 right-4 z-50 w-80 animate-[fadeIn_.15s_ease-out] card border-accent/50 p-3 shadow-2xl">
        <div className="mb-2 flex items-start justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-accent">
            <Flag size={13} />
            {allFlags.length > 1 ? `${flagIndex + 1}/${allFlags.length} flags found` : "Flag found"}
          </span>
          <button onClick={clear} className="text-muted hover:text-ink">
            <X size={13} />
          </button>
        </div>
        <p className="mb-2 break-all rounded bg-term px-2 py-1.5 font-mono text-[11px] text-ok">
          {flag}
        </p>
        <div className="flex items-center justify-between text-[10px]">
          <span className={`truncate ${isFresh ? "text-ok" : "text-muted"}`}>
            {isFresh ? "🆕 New - auto-vaulted" : "📦 Already in vault"}
          </span>
          <div className="flex gap-1.5">
            {allFlags.length > 1 && (
              <button onClick={() => setFlagIndex((i) => (i + 1) % allFlags.length)} className="btn !py-1 text-[10px]">
                Next
              </button>
            )}
            <button onClick={clear} className="btn !py-1 text-[10px]">
              dismiss
            </button>
          </div>
        </div>
        {candidate.solved && (
          <div className="mt-2 p-2 rounded bg-ok/10 border border-ok/30 text-xs text-ok">
            🎉 Challenge auto-solved: {candidate.solved.title}
          </div>
        )}
      </div>
    );
  }

  // Legacy single-flag format
  const raw = isObj ? candidate.text : candidate;
  const auto = isObj && !!candidate.auto;
  const source = isObj ? candidate.source : "";

  const flag = raw ? extractFlag(raw) : null;

  useEffect(() => {
    if (!flag) {
      setSaved(false);
      setSaving(false);
      setChallenge("");
      return;
    }
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => clear(), auto ? 9000 : 12000);
    return () => clearTimeout(timerRef.current);
  }, [flag, clear, auto]);

  async function save() {
    if (!flag || saving) return;
    setSaving(true);
    try {
      await api("/flags", {
        method: "POST",
        body: { flag, challenge, platform: "", status: "solved" },
      });
      setSaved(true);
      if (challenge.trim().length > 2) {
        try {
          window.dispatchEvent(
            new CustomEvent("ctf:solved", {
              detail: { title: challenge.trim() },
            })
          );
        } catch {}
      }
      setTimeout(() => clear(), 1800);
    } catch (err) {
      alert(`Save failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  if (!flag) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 w-80 animate-[fadeIn_.15s_ease-out] card border-accent/50 p-3 shadow-2xl">
      <div className="mb-2 flex items-start justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-accent">
          <Flag size={13} />
          {auto
            ? "Flag captured · vaulted"
            : saved
            ? "Flag saved to vault"
            : "Flag detected"}
        </span>
        <button onClick={clear} className="text-muted hover:text-ink">
          <X size={13} />
        </button>
      </div>
      <p className="mb-2 break-all rounded bg-term px-2 py-1.5 font-mono text-[11px] text-ok">
        {flag}
      </p>
      {auto ? (
        <div className="flex items-center justify-between">
          <span className="truncate text-[10px] text-muted" title={source}>
            found in {source}
          </span>
          <button onClick={clear} className="btn !py-1">
            dismiss
          </button>
        </div>
      ) : (
        !saved && (
          <>
            <input
              className="input mb-2 !py-1 text-xs"
              placeholder="challenge name (optional)"
              value={challenge}
              onChange={(e) => setChallenge(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
            />
            <div className="flex justify-end gap-1.5">
              <button onClick={clear} className="btn !py-1">
                dismiss
              </button>
              <button onClick={save} disabled={saving} className="btn btn-primary !py-1">
                <Check size={12} />
                {saving ? "saving…" : "save to vault"}
              </button>
            </div>
          </>
        )
      )}
    </div>
  );
}
