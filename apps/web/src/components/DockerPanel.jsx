import React, { useEffect, useState, useCallback } from "react";
import {
  Container,
  Play,
  Square,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  FileText,
} from "lucide-react";
import { api } from "../api.js";

export default function DockerPanel({ challenge = null }) {
  const [status, setStatus] = useState(null);
  const [containers, setContainers] = useState([]);
  const [path, setPath] = useState(challenge?.infra || "");
  const [busy, setBusy] = useState(false);
  const [output, setOutput] = useState("");
  const [logs, setLogs] = useState(null);
  const [showContainers, setShowContainers] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([
        api("/docker/status"),
        api("/docker/containers"),
      ]);
      setStatus(s);
      setContainers(c.containers || []);
    } catch (err) {
      setStatus({ installed: false, running: false, error: err.message });
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (challenge?.infra) setPath(challenge.infra);
  }, [challenge?.infra]);

  async function compose(action) {
    if (!path.trim() || busy) return;
    setBusy(true);
    setOutput("");
    try {
      const res = await api("/docker/compose", {
        method: "POST",
        body: { path: path.trim(), action },
      });
      setOutput(res.output || res.error || "(no output)");
      if (!res.ok && res.error) setOutput(res.error);
      refresh();
    } catch (err) {
      setOutput(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function showLogs(id) {
    const res = await api(`/docker/logs?id=${encodeURIComponent(id)}&tail=80`);
    setLogs({ id, text: res.logs || res.error || "(no logs)" });
  }

  if (!status) {
    return (
      <div className="card flex items-center gap-2 p-3 text-xs text-muted">
        <RefreshCw size={13} className="animate-spin" /> checking docker…
      </div>
    );
  }

  return (
    <div className="card p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 label">
          <Container size={12} />
          Docker runner
        </span>
        <div className="flex items-center gap-2 text-[10px]">
          <span
            className={`flex items-center gap-1 ${
              status.running ? "text-ok" : "text-warn"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                status.running ? "bg-ok" : "bg-warn"
              }`}
            />
            {status.running
              ? `daemon up${status.version ? ` · v${status.version}` : ""}`
              : status.installed
              ? "daemon offline"
              : "docker not installed"}
          </span>
          <button onClick={refresh} className="text-muted hover:text-accent" title="Refresh">
            <RefreshCw size={11} />
          </button>
        </div>
      </div>

      {!status.running && (
        <p className="mb-2 rounded bg-warn/10 px-2 py-1.5 text-[10px] text-warn">
          {status.error || "Start Docker Desktop to use the runner."}
        </p>
      )}

      <div className="mb-2 flex gap-1.5">
        <input
          className="input !w-auto flex-1 font-mono text-[11px]"
          placeholder="path to folder with docker-compose.yml"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          disabled={!status.running}
        />
        <button
          onClick={() => compose("up")}
          disabled={!status.running || busy || !path.trim()}
          className="btn !py-1 text-ok hover:border-ok"
          title="docker compose up -d"
        >
          <Play size={12} /> {busy ? "…" : "up"}
        </button>
        <button
          onClick={() => compose("down")}
          disabled={!status.running || busy || !path.trim()}
          className="btn !py-1 text-bad hover:border-bad"
          title="docker compose down"
        >
          <Square size={12} /> down
        </button>
        <button
          onClick={() => compose("restart")}
          disabled={!status.running || busy || !path.trim()}
          className="btn !py-1"
          title="docker compose restart"
        >
          restart
        </button>
      </div>

      <button
        onClick={() => setShowContainers((s) => !s)}
        className="mb-1 flex items-center gap-1 text-[10px] text-muted hover:text-accent"
      >
        {showContainers ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        containers ({containers.length})
      </button>

      {showContainers && (
        <div className="mb-2 max-h-32 space-y-1 overflow-y-auto">
          {containers.map((c) => (
            <div
              key={c.ID}
              className="flex items-center gap-2 rounded bg-raised px-2 py-1 text-[10px]"
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  c.Status?.includes("Up") ? "bg-ok" : "bg-muted"
                }`}
              />
              <span className="truncate font-mono text-ink">{c.Names}</span>
              <span className="shrink-0 text-muted">{c.Image}</span>
              <span className="shrink-0 text-muted">{c.Status}</span>
              <button
                onClick={() => showLogs(c.ID)}
                className="ml-auto shrink-0 text-muted hover:text-accent"
                title="Logs"
              >
                <FileText size={11} />
              </button>
            </div>
          ))}
          {containers.length === 0 && (
            <p className="py-1 text-center text-[10px] text-muted">no containers</p>
          )}
        </div>
      )}

      {output && (
        <pre className="mb-2 max-h-32 overflow-auto rounded bg-term p-2 font-mono text-[10px] leading-relaxed text-muted">
          {output}
        </pre>
      )}

      {logs && (
        <div className="mb-1">
          <div className="mb-1 flex justify-between text-[10px] text-muted">
            <span>logs · {logs.id.slice(0, 12)}</span>
            <button onClick={() => setLogs(null)} className="hover:text-ink">
              close
            </button>
          </div>
          <pre className="max-h-36 overflow-auto rounded bg-term p-2 font-mono text-[10px] leading-relaxed text-muted">
            {logs.text}
          </pre>
        </div>
      )}
    </div>
  );
}
