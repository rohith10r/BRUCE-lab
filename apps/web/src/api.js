export async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `${res.status} ${res.statusText}`);
  }
  return res.json();
}

// trigger a browser download of an API endpoint (backup export etc.)
export function downloadFile(path) {
  const a = document.createElement("a");
  a.href = path.startsWith("/") ? path : `/api${path}`;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
