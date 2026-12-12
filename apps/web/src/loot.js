// Detect credentials, hashes, and keys in terminal output.
// Returns {kind, value, label} or null. Dedupe is caller's job.

const PATTERNS = [
  {
    kind: "key",
    re: /-----BEGIN (?:RSA |OPENSSH |EC |DSA |PGP )?PRIVATE KEY-----[\s\S]{20,4000}?-----END (?:RSA |OPENSSH |EC |DSA |PGP )?PRIVATE KEY-----/,
    label: "private key",
    max: 4200,
  },
  {
    kind: "cred",
    re: /(?:password|passwd|pwd|pass)\s*[:=]\s*([^\s"'<>]{3,64})/i,
    label: "password",
    group: 1,
    max: 80,
  },
  {
    kind: "cred",
    re: /\b([a-z0-9_.-]+):(.{3,64}?)@(?:\d{1,3}(?:\.\d{1,3}){3}|localhost)\b/i,
    label: "user:pass@host",
    transform: (m) => `${m[1]}:${m[2]}`,
    max: 120,
  },
  {
    kind: "hash",
    re: /(?:ntlm|hash|pwd hash|password hash)\s*[:=]\s*([0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})\b/i,
    label: "hash",
    group: 1,
    max: 80,
  },
  {
    kind: "hash",
    re: /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/,
    label: "bcrypt",
    max: 80,
  },
  {
    kind: "cred",
    re: /\bNTLM:\s*([0-9a-f]{32})\b/i,
    label: "ntlm",
    group: 1,
    kindOverride: "hash",
    max: 80,
  },
];

export function extractLoot(text) {
  if (!text || text.length > 20000) return null;
  for (const p of PATTERNS) {
    const m = text.match(p.re);
    if (!m) continue;
    let value;
    if (p.transform) value = p.transform(m);
    else if (p.group != null) value = m[p.group];
    else value = m[0];
    value = value.trim();
    if (value.length > p.max) continue;
    return { kind: p.kindOverride || p.kind, value, label: p.label };
  }
  return null;
}
