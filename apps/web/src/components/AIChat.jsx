import React, { useState, useRef, useEffect } from "react";
import {
  Send,
  Paperclip,
  Trash2,
  Copy,
  Check,
  RotateCcw,
  FileText,
  X,
  Wrench,
  Bot,
  ChevronDown,
  ChevronRight,
  ExternalLink,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const MAX_FILE_CHARS = 48000;
const MAX_IMAGE_CHARS = 1500000; // ~1.1MB base64 after dataURL

// One thread + one backend session per agent (opencode / claude / chatgpt / …)
const THREADS_KEY = "ctf-ai-threads-v1";

function loadChatStore() {
  try {
    const raw = localStorage.getItem(THREADS_KEY);
    if (raw) {
      const v = JSON.parse(raw) || {};
      return { threads: v.threads || {}, sessions: v.sessions || {} };
    }
  } catch {}
  return { threads: {}, sessions: {} };
}

function saveChatStore(threads, sessions) {
  try {
    const trimmed = {};
    for (const [k, list] of Object.entries(threads)) {
      trimmed[k] = list.slice(-200).map((m) => ({
        ...m,
        content:
          typeof m.content === "string" && m.content.length > 20000
            ? m.content.slice(0, 20000) + "…(trimmed)"
            : m.content,
      }));
    }
    localStorage.setItem(THREADS_KEY, JSON.stringify({ threads: trimmed, sessions }));
  } catch {}
}

const INITIAL_STORE = loadChatStore();

function readHttpHistory() {
  try {
    return JSON.parse(localStorage.getItem("ctf-http-history") || "[]").slice(0, 10);
  } catch {
    return [];
  }
}

export default function AIChat({ scrollback = "", challenge = null, machine = null }) {
  const [threads, setThreads] = useState(INITIAL_STORE.threads);
  const [input, setInput] = useState("");
  const [model, setModel] = useState("opencode");
  const [models, setModels] = useState([
    { id: "opencode", label: "opencode", available: true },
    { id: "claude", label: "claude", available: true },
  ]);
  const [loading, setLoading] = useState(false);
  const [attach, setAttach] = useState(false);
  const [files, setFiles] = useState([]);
  const [images, setImages] = useState([]);
  const [copiedId, setCopiedId] = useState(null);
  const [streamingText, setStreamingText] = useState("");
  const [usage, setUsage] = useState(null);
  const [agentMode, setAgentMode] = useState(false);
  const [runs, setRuns] = useState([]);
  const [bgStarting, setBgStarting] = useState(false);
  const [runActivity, setRunActivity] = useState({});
  const [toolLog, setToolLog] = useState([]);
  const sessionsRef = useRef(INITIAL_STORE.sessions);
  const abortRef = useRef(null);
  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);
  const rootRef = useRef(null);
  const inputRef = useRef(null);

  // "ask AI" from Forensics (or anywhere) → prefill the composer
  useEffect(() => {
    function onPrompt(e) {
      const p = e.detail?.prompt;
      if (p) {
        setInput(p);
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    }
    window.addEventListener("ctf:ai-prompt", onPrompt);
    return () => window.removeEventListener("ctf:ai-prompt", onPrompt);
  }, []);

  // RAG auto-inject: fill the composer only when it's empty (never clobber)
  useEffect(() => {
    function onRagPrompt(e) {
      const p = e.detail?.prompt;
      if (!p) return;
      setInput((prev) => (String(prev).trim() ? prev : p));
    }
    window.addEventListener("ctf:recon-prompt", onRagPrompt);
    return () => window.removeEventListener("ctf:recon-prompt", onRagPrompt);
  }, []);

  // background agent runs: list + live updates from /ws/events (via App)
  useEffect(() => {
    function loadRuns() {
      fetch("/api/ai/agent/runs")
        .then((r) => r.json())
        .then((list) => setRuns(Array.isArray(list) ? list : []))
        .catch(() => {});
    }
    function onAgent(e) {
      const d = e.detail;
      if (!d) return;
      if (d.type === "agent-run") {
        loadRuns();
      } else if (d.type === "agent-event" && d.ev) {
        const ev = d.ev;
        const label =
          ev.type === "tool_call"
            ? `⚙ ${ev.name}`
            : ev.type === "tool_result"
              ? `${ev.ok ? "✓" : "✗"} ${ev.name}`
              : ev.type === "text"
                ? "writing…"
                : ev.type;
        setRunActivity((a) => ({
          ...a,
          [d.runId]: `${label} · ${new Date().toLocaleTimeString()}`,
        }));
        if (ev.type === "tool_result") loadRuns();
      }
    }
    window.addEventListener("ctf:agent-run", onAgent);
    loadRuns();
    return () => window.removeEventListener("ctf:agent-run", onAgent);
  }, []);

  const messages = threads[model] || [];
  function updateThread(fn) {
    setThreads((t) => ({ ...t, [model]: fn(t[model] || []) }));
  }

  // persist each agent's thread + backend session across reloads
  useEffect(() => {
    saveChatStore(threads, sessionsRef.current);
  }, [threads]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText, loading]);

  useEffect(() => {
    fetch("/api/ai/models")
      .then((r) => r.json())
      .then((list) => {
        setModels(list);
        if (list.length && !list.some((m) => m.id === model)) {
          const first = list.find((m) => m.available);
          if (first) setModel(first.id);
        }
      })
      .catch(() => {});
    fetch("/api/ai/usage")
      .then((r) => r.json())
      .then((d) => setUsage(d.totals || []))
      .catch(() => {});
  }, []);

  function switchModel(m) {
    if (m === model || loading) return;
    setModel(m);
    setStreamingText("");
  }

  function newConversation() {
    sessionsRef.current[model] = null;
    updateThread(() => []);
    setStreamingText("");
  }

  async function onPickFiles(e) {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    for (const f of picked) {
      if (f.type.startsWith("image/")) {
        await addImage(f);
        continue;
      }
      if (files.some((x) => x.name === f.name && x.size === f.size)) continue;
      try {
        const text = await f.text();
        setFiles((prev) => [
          ...prev,
          {
            id: `${f.name}-${f.size}-${Date.now()}`,
            name: f.name,
            size: f.size,
            content: text.slice(0, MAX_FILE_CHARS),
            truncated: text.length > MAX_FILE_CHARS,
          },
        ]);
      } catch {
        /* skip unreadable files */
      }
    }
  }

  async function addImage(file) {
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      if (String(dataUrl).length > MAX_IMAGE_CHARS) return; // too big
      setImages((prev) => {
        if (prev.some((x) => x.name === file.name)) return prev;
        return [
          ...prev,
          { id: `${file.name}-${Date.now()}`, name: file.name, data: dataUrl },
        ];
      });
    } catch {}
  }

  // paste & drag-drop images into the chat
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    function onPaste(e) {
      const items = e.clipboardData?.items || [];
      for (const it of items) {
        if (it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) {
            e.preventDefault();
            addImage(f);
          }
        }
      }
    }
    function onDrop(e) {
      const files = e.dataTransfer?.files || [];
      for (const f of files) {
        if (f.type.startsWith("image/")) addImage(f);
        else if (f.type.startsWith("text/") || /\.(log|txt|md|nmap|xml|json)$/i.test(f.name)) {
          f.text().then((text) =>
            setFiles((prev) => [
              ...prev,
              {
                id: `${f.name}-${f.size}-${Date.now()}`,
                name: f.name,
                size: f.size,
                content: text.slice(0, MAX_FILE_CHARS),
                truncated: text.length > MAX_FILE_CHARS,
              },
            ])
          );
        }
      }
      e.preventDefault();
    }
    function onDragOver(e) {
      e.preventDefault();
    }
    el.addEventListener("paste", onPaste);
    el.addEventListener("drop", onDrop);
    el.addEventListener("dragover", onDragOver);
    return () => {
      el.removeEventListener("paste", onPaste);
      el.removeEventListener("drop", onDrop);
      el.removeEventListener("dragover", onDragOver);
    };
  }, []);

  function removeFile(id) {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  }

  function removeImage(id) {
    setImages((prev) => prev.filter((i) => i.id !== id));
  }

  function buildPrompt(text) {
    const parts = [];
    if (attach && scrollback) {
      parts.push(
        `Context from my terminal scrollback:\n\`\`\`\n${scrollback.slice(-6000)}\n\`\`\``
      );
    }
    // inject challenge description + hints when a challenge is selected
    if (challenge) {
      if (challenge.description) {
        parts.push(`## Challenge Description\n${challenge.description}`);
      }
      if (challenge.hints) {
        try {
          const hints = JSON.parse(challenge.hints || "[]").filter(Boolean);
          if (hints.length) {
            parts.push(
              `## Hints (progressive)\n${hints.map((h, i) => `${i + 1}. ${h}`).join("\n")}`
            );
          }
        } catch {}
      }
    }
    for (const f of files) {
      parts.push(
        `Attached file: ${f.name}${f.truncated ? " (truncated)" : ""}\n\`\`\`\n${f.content}\n\`\`\``
      );
    }
    if (images.length) {
      parts.push(
        `Attached image(s): ${images.map((i) => i.name).join(", ")}${
          model === "openai" || model === "deepseek"
            ? ""
            : " (this model is text-only — image content may not be visible)"
        }`
      );
    }
    if (parts.length) {
      return `${parts.join("\n\n")}\n\nQuestion: ${text}`;
    }
    return text;
  }

  async function send() {
    const text = input.trim();
    if (!text || loading) return;

    const prompt = buildPrompt(text);

    const userLabel =
      files.length > 0 || images.length > 0
        ? `${text}\n\n📎 ${[...files.map((f) => f.name), ...images.map((i) => i.name)].join(", ")}`
        : text;
    updateThread((m) => [...m, { role: "user", content: userLabel }]);
    setInput("");
    setFiles([]);
    const sentImages = images;
    setImages([]);
    setLoading(true);
    setStreamingText("");
    setToolLog([]);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    let acc = "";
    let gotSession = sessionsRef.current[model];
    let reset = false;
    const toolsOn = true; // chat always has tools; agent mode = multi-round autonomy

    const bodyFor = (sid) => ({
      model,
      prompt,
      sessionId: sid,
      challengeId: challenge?.id ?? null,
      machineId: machine?.id ?? null,
      scrollback: attach ? scrollback : "",
      httpHistory: readHttpHistory(),
      tools: toolsOn,
      images:
        model === "openai" || model === "deepseek"
          ? sentImages.map((i) => ({ name: i.name, data: i.data }))
          : [],
    });

    const endpoint = agentMode ? "/api/ai/agent" : "/api/ai/stream";
    const agentBody = agentMode
      ? {
          prompt,
          challengeId: challenge?.id ?? null,
          machineId: machine?.id ?? null,
          model,
          maxRounds: 10,
        }
      : null;

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          agentMode ? agentBody : { ...bodyFor(sessionsRef.current[model]), tools: true }
        ),
        signal: ctrl.signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      const handleEvent = (ev) => {
        if (ev.type === "session") {
          gotSession = ev.sessionId;
          sessionsRef.current[model] = ev.sessionId;
        } else if (ev.type === "text") {
          acc += ev.text;
          setStreamingText(acc);
        } else if (ev.type === "tool_start" || ev.type === "tool_call") {
          setToolLog((t) => [
            ...t,
            { kind: "call", label: `${ev.server || "?"}/${ev.name || "?"}`, at: Date.now() },
          ]);
        } else if (ev.type === "tool_result") {
          setToolLog((t) => [
            ...t,
            {
              kind: ev.ok ? "ok" : "err",
              label: `${ev.server}/${ev.name} → ${ev.ok ? "ok" : "err"}`,
              preview: ev.preview,
              at: Date.now(),
            },
          ]);
        } else if (ev.type === "usage" && ev.usage) {
          setUsage((u) => {
            const list = Array.isArray(u) ? [...u] : [];
            const idx = list.findIndex((x) => x.provider === model);
            const row = {
              provider: model,
              prompt_tokens: (list[idx]?.prompt_tokens || 0) + (ev.usage.prompt_tokens || 0),
              completion_tokens:
                (list[idx]?.completion_tokens || 0) + (ev.usage.completion_tokens || 0),
              total_tokens: (list[idx]?.total_tokens || 0) + (ev.usage.total_tokens || 0),
              calls: (list[idx]?.calls || 0) + 1,
            };
            if (idx >= 0) list[idx] = row;
            else list.push(row);
            return list;
          });
        } else if (ev.type === "reset") {
          reset = true;
        } else if (ev.type === "error") {
          throw new Error(ev.message);
        } else if (ev.type === "done" && ev.sessionId) {
          gotSession = ev.sessionId;
          sessionsRef.current[model] = ev.sessionId;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const line = raw.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          handleEvent(JSON.parse(line.slice(6)));
        }
      }

      if (reset) {
        sessionsRef.current[model] = null;
        setStreamingText("");
        acc = "";
        const res2 = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(agentMode ? agentBody : bodyFor(null)),
          signal: ctrl.signal,
        });
        const reader2 = res2.body.getReader();
        const dec2 = new TextDecoder();
        let buf2 = "";
        while (true) {
          const { done, value } = await reader2.read();
          if (done) break;
          buf2 += dec2.decode(value, { stream: true });
          let i2;
          while ((i2 = buf2.indexOf("\n\n")) >= 0) {
            const raw = buf2.slice(0, i2);
            buf2 = buf2.slice(i2 + 2);
            const line = raw.split("\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            handleEvent(JSON.parse(line.slice(6)));
          }
        }
      }

      updateThread((m) => [
        ...m,
        { role: "assistant", content: acc || "(empty response)" },
      ]);
    } catch (err) {
      if (err.name === "AbortError") {
        if (acc) {
          updateThread((m) => [...m, { role: "assistant", content: acc }]);
        }
      } else {
        updateThread((m) => [
          ...m,
          { role: "assistant", content: `⚠ ${err.message}`, error: true },
        ]);
      }
    } finally {
      setStreamingText("");
      setLoading(false);
      abortRef.current = null;
      // #11 — let App notify if user is on another view/tab
      window.dispatchEvent(
        new CustomEvent("ctf:ai-done", {
          detail: { preview: acc.slice(0, 200) || "(empty)" },
        })
      );
    }
  }

  // background run: survives view switches, checkpointed server-side,
  // resumable after crashes — events stream back over /ws/events
  async function startBackground() {
    const text = input.trim();
    if (!text || bgStarting) return;
    const prompt = buildPrompt(text);
    setBgStarting(true);
    try {
      const res = await fetch("/api/ai/agent/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          challengeId: challenge?.id ?? null,
          machineId: machine?.id ?? null,
          model,
          maxRounds: 10,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      updateThread((m) => [
        ...m,
        {
          role: "user",
          content: text,
        },
        {
          role: "assistant",
          content: `⟳ background run **#${data.id}** started — it keeps working if you switch views. Progress lands in the **Timeline**; manage it in the runs panel below.`,
        },
      ]);
      setInput("");
      setRuns((r) => [
        {
          id: data.id,
          status: "running",
          prompt,
          model,
          rounds_done: 0,
          max_rounds: 10,
          created_at: new Date().toISOString(),
        },
        ...r,
      ]);
    } catch (err) {
      updateThread((m) => [
        ...m,
        { role: "user", content: text },
        { role: "assistant", content: `⚠ ${err.message}`, error: true },
      ]);
    } finally {
      setBgStarting(false);
    }
  }

  async function runAction(id, action) {
    try {
      await fetch(`/api/ai/agent/runs/${id}/${action}`, { method: "POST" });
      const list = await fetch("/api/ai/agent/runs").then((r) => r.json());
      setRuns(Array.isArray(list) ? list : []);
    } catch {}
  }

  function stop() {
    abortRef.current?.abort();
  }

  function copyMsg(id, text) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1200);
  }

  const sessionActive = !!sessionsRef.current[model];
  const currentModel = models.find((m) => m.id === model);
  const myUsage = usage?.find((u) => u.provider === model);

  return (
    <div ref={rootRef} className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-edge px-3 py-2">
        <span className="flex items-center gap-2 label">
          AI Assistant
          {myUsage && myUsage.total_tokens > 0 && (
            <span
              className="rounded bg-raised px-1.5 py-0.5 font-mono text-[9px] text-muted"
              title={`prompt ${myUsage.prompt_tokens} + completion ${myUsage.completion_tokens} tokens across ${myUsage.calls} calls`}
            >
              {myUsage.total_tokens >= 1000
                ? `${(myUsage.total_tokens / 1000).toFixed(1)}k tok`
                : `${myUsage.total_tokens} tok`}
            </span>
          )}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {models.map((m) => (
            <button
              key={m.id}
              onClick={() => m.available && switchModel(m.id)}
              disabled={!m.available}
              title={
                m.available
                  ? m.label
                  : `${m.label} — set ${m.needs || "API key"} on server`
              }
              className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                model === m.id
                  ? "bg-accent text-black"
                  : m.available
                  ? "bg-raised text-muted hover:text-ink"
                  : "cursor-not-allowed bg-raised/50 text-muted/40"
              }`}
            >
              {m.label}
              {!m.available && " 🔒"}
              {m.available && (threads[m.id]?.length || 0) > 0 && (
                <span
                  className="ml-1 font-normal opacity-70"
                  title={`${threads[m.id].length} messages in ${m.label} thread`}
                >
                  ·{threads[m.id].length}
                </span>
              )}
            </button>
          ))}
          <button
            onClick={newConversation}
            title="New conversation (resets session)"
            className="ml-1 rounded p-1 text-muted hover:text-accent"
          >
            <RotateCcw size={12} />
          </button>
          <button
            onClick={() => updateThread(() => [])}
            title="Clear this agent's messages (other agents keep theirs)"
            className="rounded p-1 text-muted hover:text-bad"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {messages.length === 0 && !streamingText && (
          <div className="mt-8 text-center text-xs text-muted">
            <p className="mb-1 font-medium text-ink">Ask anything</p>
            <p>e.g. "explain this nmap output" or "how do I escalate from sudo?"</p>
            <p className="mt-2 text-[10px]">
              {model} thread: {messages.length} msg{messages.length === 1 ? "" : "s"} ·{" "}
              {sessionActive ? "session active (context kept)" : "new session"} —
              each agent keeps its own conversation
            </p>
            {!currentModel?.available && currentModel?.needs && (
              <p className="mt-1 text-[10px] text-warn">
                set {currentModel.needs} on the server to enable{" "}
                {currentModel.label}
              </p>
            )}
          </div>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={`mb-3 rounded-lg px-3 py-2 text-[13px] leading-relaxed ${
              m.role === "user"
                ? "ml-6 bg-raised text-ink"
                : m.error
                ? "border border-bad/40 bg-bad/10 text-bad"
                : "mr-2 border border-edge bg-panel text-ink"
            }`}
          >
            {m.role === "user" ? (
              <span className="whitespace-pre-wrap">{m.content}</span>
            ) : (
              <>
                <div className="prose prose-invert prose-sm max-w-none">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {m.content}
                  </ReactMarkdown>
                </div>
                <button
                  onClick={() => copyMsg(i, m.content)}
                  className="mt-1.5 text-muted hover:text-accent"
                  title="Copy"
                >
                  {copiedId === i ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </>
            )}
          </div>
        ))}
        {(streamingText || loading) && (
          <div className="mr-2 rounded-lg border border-edge bg-panel px-3 py-2 text-[13px] leading-relaxed text-ink">
            {toolLog.length > 0 && (
              <div className="mb-2 space-y-0.5 border-b border-edge pb-1.5 font-mono text-[10px]">
                {toolLog.slice(-6).map((t, i) => (
                  <div
                    key={i}
                    className={`flex items-center gap-1.5 ${
                      t.kind === "err" ? "text-bad" : t.kind === "ok" ? "text-ok" : "text-accent"
                    }`}
                  >
                    <Wrench size={9} />
                    {t.label}
                  </div>
                ))}
              </div>
            )}
            {streamingText ? (
              <div className="prose prose-invert prose-sm max-w-none">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {streamingText}
                </ReactMarkdown>
              </div>
            ) : (
              <span className="flex items-center gap-2 text-xs text-muted">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                {agentMode ? "agent working…" : `${model} is thinking…`}
              </span>
            )}
            {loading && streamingText && (
              <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent align-middle" />
            )}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {challenge && (
        <div className="border-t border-edge bg-panel/50">
          <ChallengeContextPanel challenge={challenge} />
        </div>
      )}

      <div className="border-t border-edge p-2">
        <div className="mb-1.5 flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-muted hover:text-ink">
            <input
              type="checkbox"
              checked={attach}
              onChange={(e) => setAttach(e.target.checked)}
              className="accent-accent"
            />
            <Paperclip size={10} />
            terminal scrollback
          </label>
          <button
            onClick={() => setAgentMode((a) => !a)}
            title={
              agentMode
                ? "Agent mode ON — multi-round tool use (HTTP, fuzz, MCP)"
                : "Agent mode OFF — normal chat (tools still available once)"
            }
            className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              agentMode
                ? "bg-accent text-black"
                : "bg-raised text-muted hover:text-ink"
            }`}
          >
            <Bot size={10} />
            agent{agentMode ? " ON" : ""}
          </button>
          {agentMode && (
            <button
              onClick={startBackground}
              disabled={!input.trim() || bgStarting}
              title="Run this prompt as a background agent run — survives view switches, checkpointed every tool round, resumable after crashes"
              className="flex items-center gap-1.5 rounded bg-raised px-1.5 py-0.5 text-[10px] font-semibold text-muted hover:text-ink disabled:opacity-40"
            >
              ⟳ {bgStarting ? "starting…" : "background run"}
            </button>
          )}
          {challenge && (
            <span
              className="max-w-[140px] truncate rounded bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent"
              title={`${challenge.title} — context auto-injected into every message`}
            >
              ctx: {challenge.title}
            </span>
          )}
          {machine && (
            <span
              className="max-w-[140px] truncate rounded bg-ok/10 px-1.5 py-0.5 text-[10px] text-ok"
              title={`${machine.name}${machine.ip ? ` (${machine.ip})` : ""} — machine context injected into every message`}
            >
              machine: {machine.name}
            </span>
          )}
          <label
            htmlFor="ai-chat-attach"
            className="flex cursor-pointer items-center gap-1.5 text-[10px] text-muted hover:text-accent"
            title="Attach text/code files or images (paste / drag-drop also works)"
          >
            <FileText size={10} />
            attach file…
          </label>
          <input
            ref={fileInputRef}
            id="ai-chat-attach"
            type="file"
            multiple
            className="sr-only"
            onChange={onPickFiles}
            accept=".txt,.md,.log,.json,.xml,.csv,.py,.js,.ts,.jsx,.tsx,.sh,.ps1,.yml,.yaml,.toml,.ini,.cfg,.conf,.html,.css,.c,.cpp,.h,.go,.rs,.rb,.php,.sql,.nmap,.map,.diff,.patch,.geoip,.cap,.pcap,text/*,image/*"
          />
        </div>
        {(files.length > 0 || images.length > 0) && (
          <div className="mb-1.5 flex flex-wrap gap-1">
            {images.map((f) => (
              <span
                key={f.id}
                className="flex items-center gap-1 rounded bg-raised px-1.5 py-0.5 text-[10px] text-ink"
                title={f.name}
              >
                <img
                  src={f.data}
                  alt=""
                  className="h-4 w-4 rounded object-cover"
                />
                {f.name}
                <button
                  onClick={() => removeImage(f.id)}
                  className="text-muted hover:text-bad"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
            {files.map((f) => (
              <span
                key={f.id}
                className="flex items-center gap-1 rounded bg-raised px-1.5 py-0.5 text-[10px] text-ink"
                title={`${f.name} (${Math.ceil(f.size / 1024)} KB)`}
              >
                <FileText size={10} className="text-accent" />
                {f.name}
                {f.truncated && <span className="text-warn">…</span>}
                <button
                  onClick={() => removeFile(f.id)}
                  className="text-muted hover:text-bad"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        {agentMode && runs.length > 0 && (
          <div className="mb-1.5 space-y-1">
            {runs.slice(0, 4).map((r) => (
              <div
                key={r.id}
                className="flex items-center gap-2 rounded bg-raised px-2 py-1 text-[10px]"
                title={`${r.prompt}\n\n${r.result_preview || ""}`}
              >
                <span
                  className={`shrink-0 rounded px-1 py-0.5 font-semibold ${
                    r.status === "running"
                      ? "bg-accent/15 text-accent"
                      : r.status === "done"
                        ? "bg-ok/10 text-ok"
                        : r.status === "stopped"
                          ? "text-warn"
                          : "bg-bad/10 text-bad"
                  }`}
                >
                  {r.status === "running"
                    ? "▶"
                    : r.status === "done"
                      ? "✓"
                      : r.status === "stopped"
                        ? "■"
                        : "⚠"}{" "}
                  {r.status}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted">
                  #{r.id} {r.prompt}
                </span>
                <span className="shrink-0 text-muted">
                  {r.rounds_done}/{r.max_rounds}r
                </span>
                {r.status === "running" && runActivity[r.id] && (
                  <span className="max-w-[160px] shrink-0 truncate text-accent">
                    {runActivity[r.id]}
                  </span>
                )}
                {r.status === "running" && (
                  <button
                    onClick={() => runAction(r.id, "stop")}
                    className="shrink-0 text-bad hover:text-ink"
                  >
                    ■ stop
                  </button>
                )}
                {["stalled", "failed", "stopped"].includes(r.status) && (
                  <button
                    onClick={() => runAction(r.id, "resume")}
                    className="flex shrink-0 items-center gap-0.5 text-ok hover:text-ink"
                  >
                    <RotateCcw size={9} /> resume
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-1.5">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={2}
            placeholder="Ask the AI… (Enter to send, Shift+Enter for newline)"
            className="input min-h-[56px] resize-none font-mono text-xs"
          />
          {loading ? (
            <button
              onClick={stop}
              className="btn self-end border-bad text-bad hover:border-bad"
            >
              ■ stop
            </button>
          ) : (
            <button
              onClick={send}
              disabled={!input.trim()}
              className="btn btn-primary self-end"
            >
              <Send size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ChallengeContextPanel({ challenge }) {
  const [open, setOpen] = useState(true);
  const [hints, setHints] = useState([]);

  useEffect(() => {
    if (challenge?.hints) {
      try {
        setHints(JSON.parse(challenge.hints || "[]").filter(Boolean));
      } catch {
        setHints([]);
      }
    }
  }, [challenge?.hints]);

  function goToChallenge() {
    window.dispatchEvent(
      new CustomEvent("ctf:open-challenge", { detail: challenge.id })
    );
  }

  return (
    <div className="rounded-lg border border-edge bg-panel m-3 p-3">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 w-full px-2 py-1.5 text-left"
      >
        {open ? <ChevronDown size={12} className="text-muted" /> : <ChevronRight size={12} className="text-muted" />}
        <span className="flex items-center gap-1.5 label">
          <ExternalLink size={12} className="text-accent" />
          Challenge Context — auto-injected into every prompt
        </span>
        <span
          onClick={(e) => { e.stopPropagation(); goToChallenge(); }}
          className="ml-auto text-[10px] text-muted hover:text-accent underline cursor-pointer"
          title="Open in Challenges to edit"
        >
          edit →
        </span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-[11px] leading-relaxed">
          {challenge.description && challenge.description.trim() && (
            <div className="rounded bg-base p-2 border border-edge">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold text-accent">
                Description
              </div>
              <p className="whitespace-pre-wrap text-ink">{challenge.description}</p>
            </div>
          )}
          {hints.length > 0 && (
            <div className="rounded bg-base p-2 border border-edge">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold text-accent">
                Hints (progressive)
              </div>
              <ol className="space-y-1 pl-4">
                {hints.map((h, i) => (
                  <li key={i} className="text-ink">{h}</li>
                ))}
              </ol>
            </div>
          )}
          {!challenge.description?.trim() && hints.length === 0 && (
            <p className="text-muted text-center py-2">No description or hints set for this challenge</p>
          )}
        </div>
      )}
    </div>
  );
}
