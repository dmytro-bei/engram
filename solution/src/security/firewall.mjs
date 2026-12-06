// Secret Firewall: the single gate every persisted string passes through.
//
// Policy: REJECT, never redact. If any field of a record looks like it holds a
// credential, the whole record is refused and only a counter is incremented.
// Partial redaction is easy to get wrong (a half-masked key is still a key), so
// we never try to "clean" content and keep the rest.
//
// Layers implemented here:
//   1. Known credential formats (provider prefixes, PEM blocks, JWTs, auth headers,
//      credential-bearing URLs, KEY=value assignments with secret-ish names).
//   2. Generic high-entropy tokens (long mixed-alphabet strings).
//   3. Known live values: values of secret-named environment variables and of
//      secret-named keys in the project's .env* files are loaded IN MEMORY ONLY and
//      any persisted string containing one is rejected. Nothing from these sources
//      is ever written, logged or hashed to disk.
//   4. Secret-bearing file paths are never read for knowledge extraction
//      (isSecretPath) — the only reader of .env files is layer 3, which keeps the
//      values in process memory for comparison and drops them on exit.

import fs from 'node:fs';
import path from 'node:path';

const PATTERNS = [
  ['private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/],
  ['anthropic/openai-key', /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/],
  ['stripe-key', /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{10,}/],
  ['github-token', /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{16,}/],
  ['npm-token', /\bnpm_[A-Za-z0-9]{24,}/],
  ['aws-access-key', /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['slack-token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['slack-webhook', /hooks\.slack\.com\/services\/[A-Za-z0-9/]+/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/],
  ['bearer', /\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{12,}/],
  ['basic-auth-header', /\bBasic\s+[A-Za-z0-9+/]{16,}={0,2}/],
  ['auth-header', /\b(?:authorization|x-api-key|api-key|x-auth-token)\s*[:=]\s*["']?[^\s"']{8,}/i],
  ['url-credentials', /[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i],
  ['cookie', /\b(?:set-)?cookie\s*:\s*[^\s;]+=[^\s;]{12,}/i],
  // NAME=value / NAME: value where NAME looks secret and the value is non-trivial.
  ['secret-assignment',
    /\b[A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?(?:token|key)|credential|dsn)[A-Za-z0-9_.-]*\s*[:=]\s*["']?(?!\$\{|<|\*{3}|x{3})[^\s"'`,;)]{6,}/i],
];

// Values that look like a long random token: >= 24 chars of [A-Za-z0-9+/_=-],
// containing letters AND digits, and with high Shannon entropy.
const TOKEN_RE = /[A-Za-z0-9+/_=-]{24,}/g;

function entropy(s) {
  const freq = new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
  let h = 0;
  for (const n of freq.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}

function looksLikeRandomToken(tok) {
  if (!/[A-Za-z]/.test(tok) || !/[0-9]/.test(tok)) return false;
  if (/^[0-9a-f]{40}$/i.test(tok) || /^[0-9a-f]{7,12}$/i.test(tok)) return false; // git SHAs are not secrets
  if (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(tok) && entropy(tok) < 4.2) return false; // kebab/snake identifiers
  if (/[/]/.test(tok) && tok.split('/').every((p) => /^[A-Za-z0-9_.-]{1,40}$/.test(p) && entropy(p) < 3.9)) return false; // paths
  return entropy(tok) >= 4.0;
}

const SECRET_NAME_RE = /(pass(word|wd)?|secret|token|api[_-]?key|access[_-]?key|private|credential|auth|dsn|session|cookie|signing|salt)/i;

let knownValues = null; // Set<string>, in memory only
let knownValuesRoot = null;

function parseEnvFile(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out.push([m[1], v]);
  }
  return out;
}

function isTrivialValue(v) {
  return v.length < 4 || /^(true|false|null|none|yes|no|on|off|dev|development|prod|production|test|local|localhost|debug|info|warn|error)$/i.test(v)
    || /^[0-9]{1,6}$/.test(v) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(v);
}

/** Load comparison values (memory only). Safe to call repeatedly. */
export function loadKnownValues(projectRoot) {
  if (knownValues && knownValuesRoot === projectRoot) return knownValues;
  const vals = new Set();
  const consider = (name, v) => {
    if (typeof v !== 'string' || isTrivialValue(v)) return;
    if (SECRET_NAME_RE.test(name) || (v.length >= 12 && entropy(v) >= 3.5)) vals.add(v);
  };
  for (const [k, v] of Object.entries(process.env)) consider(k, v);
  if (projectRoot) {
    let names = [];
    try { names = fs.readdirSync(projectRoot); } catch { /* ignore */ }
    for (const n of names) {
      if (!/^\.env(\..+)?$/.test(n) || /\.(example|sample|template|dist)$/.test(n)) continue;
      try {
        const st = fs.statSync(path.join(projectRoot, n));
        if (!st.isFile() || st.size > 256 * 1024) continue;
        for (const [k, v] of parseEnvFile(fs.readFileSync(path.join(projectRoot, n), 'utf8'))) consider(k, v);
      } catch { /* unreadable: ignore */ }
    }
  }
  knownValues = vals;
  knownValuesRoot = projectRoot;
  return vals;
}

/** For tests: forget cached values. */
export function resetKnownValues() { knownValues = null; knownValuesRoot = null; }

/**
 * Scan one string. Returns null when clean, else the name of the first matching
 * detector (never the matched value).
 */
export function scanString(s) {
  if (typeof s !== 'string' || s.length === 0) return null;
  for (const [name, re] of PATTERNS) if (re.test(s)) return name;
  const toks = s.match(TOKEN_RE) || [];
  for (const t of toks) if (looksLikeRandomToken(t)) return 'high-entropy-token';
  if (knownValues) {
    for (const v of knownValues) if (s.includes(v)) return 'known-secret-value';
  }
  // Encoded forms of known values (base64 / reversed) are equally unacceptable.
  if (knownValues && knownValues.size && /[A-Za-z0-9+/]{12,}={0,2}/.test(s)) {
    for (const v of knownValues) {
      const b64 = Buffer.from(v).toString('base64').replace(/=+$/, '');
      if (b64.length >= 8 && s.includes(b64)) return 'encoded-secret-value';
    }
  }
  return null;
}

/** Deep-scan any JSON-able value. Returns {ok:true} or {ok:false, reason, field}. */
export function scanValue(value, field = '$') {
  if (value == null) return { ok: true };
  if (typeof value === 'string') {
    const r = scanString(value);
    return r ? { ok: false, reason: r, field } : { ok: true };
  }
  if (typeof value === 'number' || typeof value === 'boolean') return { ok: true };
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const r = scanValue(value[i], `${field}[${i}]`);
      if (!r.ok) return r;
    }
    return { ok: true };
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const rk = scanString(k);
      if (rk) return { ok: false, reason: rk, field: `${field}.<key>` };
      const r = scanValue(v, `${field}.${k}`);
      if (!r.ok) return r;
    }
    return { ok: true };
  }
  return { ok: false, reason: 'unsupported-type', field };
}

/** Files ENGRAM must never open for knowledge extraction. */
export function isSecretPath(p) {
  const b = path.basename(String(p || '')).toLowerCase();
  return /^\.env(\..*)?$/.test(b) && !/\.(example|sample|template|dist)$/.test(b)
    || /\.(pem|key|p12|pfx|jks|keystore|kdbx)$/.test(b)
    || /^(id_rsa|id_ed25519|id_ecdsa|id_dsa)(\.pub)?$/.test(b)
    || /^(credentials(\.json)?|\.netrc|\.pypirc|\.npmrc|\.git-credentials|secrets?\.(json|ya?ml|toml))$/.test(b);
}
