import React, { useState, useEffect, useRef } from "react";
import { Save, FileText, Trash2 } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "../api.js";

export default function Notes({ challengeId = null }) {
  const [notes, setNotes] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState("");

  const stateRef = useRef({ title, body, activeId, dirty });
  stateRef.current = { title, body, activeId, dirty };
  const saveRef = useRef(null);

  // load notes for this challenge and reset selection (fresh list per challenge)
  useEffect(() => {
    let alive = true;
    (async () => {
      const q = challengeId ? `?challenge_id=${challengeId}` : "";
      const rows = await api(`/notes${q}`).catch(() => []);
      if (!alive) return;
      setNotes(rows);
      setDirty(false);
      if (rows.length) {
        setActiveId(rows[0].id);
        setTitle(rows[0].title);
        setBody(rows[0].body);
      } else {
        setActiveId(null);
        setTitle("");
        setBody("");
      }
    })();
    return () => {
      alive = false;
    };
  }, [challengeId]);

  function selectNote(n) {
    // flush pending edits of the previous note before switching
    if (stateRef.current.dirty && stateRef.current.activeId) {
      saveRef.current?.();
    }
    setActiveId(n.id);
    setTitle(n.title);
    setBody(n.body);
    setDirty(false);
    setSaved(false);
  }

  async function createNote() {
    setErr("");
    try {
      const n = await api("/notes", {
        method: "POST",
        body: {
          challenge_id: challengeId ?? null,
          title: "Untitled",
          body: "",
        },
      });
      setNotes((prev) => [n, ...prev]);
      setActiveId(n.id);
      setTitle(n.title);
      setBody(n.body);
      setDirty(false);
      setSaved(false);
    } catch (e) {
      setErr(e.message || "create failed");
    }
  }

  async function save() {
    const { activeId: id, title: t, body: b } = stateRef.current;
    if (!id) return;
    setErr("");
    try {
      await api(`/notes/${id}`, { method: "PUT", body: { title: t, body: b } });
      setDirty(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
      setNotes((prev) =>
        prev.map((n) =>
          n.id === id ? { ...n, title: t, body: b, updated_at: new Date().toISOString() } : n
        )
      );
    } catch (e) {
      console.error("note save failed", e);
      setErr(e.message || "save failed");
    }
  }
  saveRef.current = save;

  // autosave 1.5s after last keystroke (retry while still dirty after a failure)
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => saveRef.current?.(), 1500);
    return () => clearTimeout(t);
  }, [dirty, title, body, err]);

  // flush unsaved edits on unmount / challenge switch
  useEffect(
    () => () => {
      if (stateRef.current.dirty && stateRef.current.activeId) {
        saveRef.current?.();
      }
    },
    []
  );

  return (
    <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-edge px-3 py-2">
          <span className="label">Notes</span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setPreview((p) => !p)}
              className="rounded px-1.5 py-0.5 text-[10px] text-muted hover:text-accent"
              title="Toggle preview"
            >
              {preview ? "edit" : "preview"}
            </button>
            <button onClick={createNote} className="text-muted hover:text-accent" title="New note">
              <FileText size={13} />
            </button>
            {activeId && (
              <button
                onClick={async () => {
                  if (!window.confirm("Delete this note?")) return;
                  await api(`/notes/${activeId}`, { method: "DELETE" });
                  setNotes((prev) => prev.filter((n) => n.id !== activeId));
                  const next = notes.find((n) => n.id !== activeId);
                  if (next) {
                    setActiveId(next.id);
                    setTitle(next.title);
                    setBody(next.body);
                  } else {
                    setActiveId(null);
                    setTitle("");
                    setBody("");
                  }
                }}
                className="text-muted hover:text-bad"
                title="Delete note"
              >
                <Trash2 size={13} />
              </button>
            )}
            <button
              onClick={save}
              disabled={!activeId}
              className="text-muted hover:text-ok"
              title="Save (Ctrl+S) — also autosaves"
            >
              <Save
                size={13}
                className={saved || (activeId && !dirty) ? "text-ok" : dirty ? "text-warn" : ""}
              />
            </button>
          </div>
        </div>

      {err && (
        <div className="border-b border-bad/40 bg-bad/10 px-3 py-1 text-[10px] text-bad">
          {err}
        </div>
      )}

      {notes.length > 0 && (
        <div className="flex gap-1 overflow-x-auto border-b border-edge px-2 py-1.5">
          {notes.map((n) => (
            <button
              key={n.id}
              onClick={() => selectNote(n)}
              className={`shrink-0 rounded px-2 py-0.5 text-[10px] ${
                activeId === n.id
                  ? "bg-raised text-accent"
                  : "text-muted hover:text-ink"
              }`}
            >
              {n.title || "Untitled"}
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1">
        {activeId === null ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted">
            <p>No notes yet</p>
            <button onClick={createNote} className="btn">
              Create first note
            </button>
          </div>
        ) : preview ? (
          <div className="h-full overflow-y-auto px-3 py-2 text-[13px]">
            <div className="prose prose-invert prose-sm max-w-none">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {body || "*empty*"}
              </ReactMarkdown>
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col">
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setDirty(true);
              }}
              placeholder="Note title"
              className="w-full border-b border-edge bg-transparent px-3 py-2 text-sm font-medium text-ink outline-none placeholder:text-muted"
            />
            <textarea
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setDirty(true);
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                  e.preventDefault();
                  save();
                }
              }}
              placeholder="Markdown notes… (autosaves — Ctrl+S to save now)"
              className="min-h-0 flex-1 resize-none bg-transparent px-3 py-2 font-mono text-xs leading-relaxed text-ink outline-none placeholder:text-muted"
            />
          </div>
        )}
      </div>
    </div>
  );
}
