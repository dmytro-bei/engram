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

// Value checks keep the name-based detectors from firing on documentation and prose:
// "token=MISSING", "headers `Authorization: Bearer`", a doc URL with a "user:pass" placeholder login, IAM actions
// such as "secretsmanager:GetSecretValue" and env var NAMES are not credentials.
const PLACEHOLDER_RE = /^(?:missing|present|absent|set|unset|none|null|nil|empty|required|optional|redacted|hidden|masked|changeme|change_me|example|sample|dummy|placeholder|todo|tbd|value|string|your[_-]?\w*|pass|password|passwd|pwd|secret|token|user|username|bearer|basic|token|digest)$/i;
function isPlaceholder(v) {
  return PLACEHOLDER_RE.test(v)
    || /^(?:x{3,}|\*{3,}|\.{3,}|-+|_+|0+)$/i.test(v)          // xxx, ***, ...
    || /^<.*>?$|^\{\{.*\}?\}?$|^\$\{|^\$[A-Za-z_]|^%[A-Za-z_]+%$/.test(v) // <token>, {{token}}, ${VAR}, $VAR, %VAR%
    || /^(?:process\.env|os\.environ|env)[.[]/.test(v)
    || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(v);            // another env var NAME
}
const classes = (v) => [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
/** A value that could be a credential, not a word, identifier or placeholder. */
function secretLike(v, { minLen = 8 } = {}) {
  v = String(v).replace(/^[`"']+|[`"'.,;:)\]]+$/g, '');
  if (v.length < minLen || isPlaceholder(v)) return false;
  if (/^[A-Z]?[a-z]+(?:[A-Z][a-z]+)+$/.test(v)) return false;   // CamelCase identifier: GetSecretValue
  if (/^[A-Z][a-z]*(?:-[A-Z]?[a-z]+)+$/.test(v)) return false;  // header name: X-Orderdesk-Auth
  if (/^[a-z]+$/.test(v) && v.length < 20) return false;        // a plain word
  return classes(v) >= 2 || (v.length >= 20 && entropy(v) >= 3.5);
}

const PATTERNS = [
  ['private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/],
  ['age-secret-key', /\bAGE-SECRET-KEY-1[0-9A-Z]{40,}/],
  ['anthropic/openai-key', /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/],
  ['stripe-key', /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{10,}/],
  ['github-token', /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{16,}/],
  ['npm-token', /\bnpm_[A-Za-z0-9]{24,}/],
  ['aws-access-key', /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['slack-token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['slack-webhook', /hooks\.slack\.com\/services\/[A-Za-z0-9/]+/],
  ['discord-webhook', /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/],
  ['teams-webhook', /\.webhook\.office\.com\/webhookb2\/|outlook\.office(?:365)?\.com\/webhook\//],
  // A secret said in a sentence: "the admin password is hunter2!", "API key was 9f3k-22xa".
  ['secret-in-words', /\b(?:pass(?:word|phrase|code)|pwd|api[ -]?key|secret|token|pin|credentials?)\s+(?:is|was|=)\s+["'`]?([^\s"'`,;]{6,})/gi, (m) => secretLike(m[1].replace(/[.!?]+$/, ''), { minLen: 6 })],
  // A credential passed on a command line: `curl -u admin:s3cret`, `--password hunter2!`.
  ['credential-flag', /(?:^|\s)--(?:password|passwd|token|secret|api-key|auth-token)(?:=|\s+)["']?([^\s"']{6,})/gi, (m) => secretLike(m[1])],
  ['basic-auth-flag', /(?:^|\s)(?:-u|--user)\s+["']?[^\s:"']{1,40}:([^\s"']{4,})/g, (m) => !isPlaceholder(m[1]) && secretLike(m[1], { minLen: 4 })],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/],
  ['bearer', /\b[Bb]earer\s+([A-Za-z0-9._~+/=-]{12,})/g, (m) => !isPlaceholder(m[1])],
  ['basic-auth-header', /\bBasic\s+[A-Za-z0-9+/]{16,}={0,2}/],
  ['auth-header', /\b(?:authorization|x-api-key|api-key|x-auth-token)\s*[:=]\s*["'`]?([^\s"'`]{8,})/gi, (m) => secretLike(m[1])],
  ['url-credentials', /[a-z][a-z0-9+.-]*:\/\/([^/\s:@]+):([^/\s@]+)@/gi, (m) => !isPlaceholder(m[2]) && m[2].length >= 3],
  ['cookie', /\b(?:set-)?cookie\s*:\s*[^\s;]+=([^\s;]{12,})/gi, (m) => secretLike(m[1])],
  // NAME=value / NAME: value where NAME looks secret and the value could be a credential.
  // `DB_PASSWORD=correcthorse` (a variable assigned a value) counts even for a plain word;
  // "credential: rotated" (prose after a colon) needs a value that is not a plain word.
  ['secret-assignment',
    /\b([A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?(?:token|key)|credential|dsn)[A-Za-z0-9_.-]*)(\s*[:=]\s*)["']?([^\s"'`,;)]{6,})/gi,
    (m) => {
      const [, name, sep, v] = m;
      if (isPlaceholder(v.replace(/[.:]+$/, ''))) return false;
      if (/^=$/.test(sep) && /(?:^|[_.-])(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?(?:token|key)|dsn)$/i.test(name)) return true;
      return secretLike(v, { minLen: 6 });
    }],
];

// Values that look like a long random token: >= 24 chars of [A-Za-z0-9+/_-] (plus base64
// padding), containing letters AND digits, and with high Shannon entropy.
const TOKEN_RE = /[A-Za-z0-9+/_-]{24,}={0,2}/g;

function entropy(s) {
  const freq = new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
  let h = 0;
  for (const n of freq.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}

// A word-like part of an identifier: all letters, all digits, or a short mix (v2, 5174, eu1).
const wordPart = (p) => /^[A-Za-z]+$/.test(p) || /^[0-9]+$/.test(p) || p.length <= 4;
function looksLikeRandomToken(tok) {
  if (!/[A-Za-z]/.test(tok) || !/[0-9]/.test(tok)) return false;
  if (/^[0-9a-f]{40}$/i.test(tok) || /^[0-9a-f]{7,12}$/i.test(tok)) return false; // git SHAs are not secrets
  if (/^age1[02-9ac-hj-np-z]{58}$/.test(tok)) return false; // an age PUBLIC key (recipient)
  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(tok)) return false; // env var NAME
  const parts = tok.split(/[-_]/);
  if (parts.length > 1 && parts.every((p) => p === '' || wordPart(p))) return false; // kebab/snake slugs, bucket names
  if (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(tok) && entropy(tok) < 4.2) return false;
  if (/[/]/.test(tok) && tok.split('/').every((p) => p === '' || (/^[A-Za-z0-9_.:@+-]{1,60}$/.test(p) && (p.split(/[-_.]/).every(wordPart) || entropy(p) < 3.9)))) return false; // paths, URL parts
  return entropy(tok) >= 4.0;
}

const SECRET_NAME_RE = /(pass(word|wd)?|secret|token|api[_-]?key|access[_-]?key|private|credential|auth|dsn|session|cookie|signing|salt)/i;

const ID_LIKE_ENV = /(?:^|_)(?:ID|IDS|UUID|DIR|DIRS|PATH|HOME|ROOT|FILE|NAME|HOST|PORT|VERSION|ENTRYPOINT|MODE|SHELL|LANG|LOCALE|TZ|URL|URI|ENDPOINT|PWD|CWD)$/i;
// A filesystem location in the environment (PWD, OLDPWD, INIT_CWD, a socket path) is not a credential.
// Found live: Claude Code runs hooks with PWD set to the project, and Claude prefixes commands with
// `cd "<project>" &&`, so treating PWD as a secret silently disabled failure learning.
const ENV_PATH_VALUE = /^(?:[A-Za-z]:[\\/]|\/|~[\\/]|\\\\)[^\n]*$/;
let knownValues = null; // Map<value, source name>, in memory only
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
  const vals = new Map();
  const consider = (name, v) => {
    if (typeof v !== 'string' || isTrivialValue(v)) return;
    if (SECRET_NAME_RE.test(name) || (v.length >= 12 && entropy(v) >= 3.5)) vals.set(v, name);
  };
  // Environment variables named as identifiers or locations are not credentials, even when
  // their name contains "session" or "token": Claude Code itself sets CLAUDE_CODE_SESSION_ID,
  // and ENGRAM must be able to store the session id it is given. `.env` values stay strict.
  for (const [k, v] of Object.entries(process.env)) if (!ID_LIKE_ENV.test(k) && !ENV_PATH_VALUE.test(String(v || '').trim())) consider(`env:${k}`, v);
  if (projectRoot) {
    let names = [];
    try { names = fs.readdirSync(projectRoot); } catch { /* ignore */ }
    for (const n of names) {
      if (!/^\.env(\..+)?$/.test(n) || /\.(example|sample|template|dist)$/.test(n)) continue;
      try {
        const st = fs.statSync(path.join(projectRoot, n));
        if (!st.isFile() || st.size > 256 * 1024) continue;
        for (const [k, v] of parseEnvFile(fs.readFileSync(path.join(projectRoot, n), 'utf8'))) consider(`${n}:${k}`, v);
      } catch { /* unreadable: ignore */ }
    }
  }
  knownValues = vals;
  knownValuesRoot = projectRoot;
  return vals;
}

/** Debug aid: the NAME (never the value) of the known value a string contains. */
export function knownValueSource(s) {
  if (!knownValues || typeof s !== 'string') return null;
  for (const [v, name] of knownValues) if (s.includes(v)) return name;
  return null;
}

/** For tests: forget cached values. */
export function resetKnownValues() { knownValues = null; knownValuesRoot = null; }

/**
 * Scan one string. Returns null when clean, else the name of the first matching
 * detector (never the matched value).
 */
export function scanString(s) {
  if (typeof s !== 'string' || s.length === 0) return null;
  for (const [name, re, check] of PATTERNS) {
    if (!check) { if (re.test(s)) return name; continue; }
    for (const m of s.matchAll(re)) if (check(m)) return name;
  }
  const toks = s.match(TOKEN_RE) || [];
  for (const t of toks) if (looksLikeRandomToken(t)) return 'high-entropy-token';
  if (knownValues) {
    for (const v of knownValues.keys()) if (s.includes(v)) return 'known-secret-value';
  }
  // Encoded forms of known values (base64 / reversed) are equally unacceptable.
  if (knownValues && knownValues.size && /[A-Za-z0-9+/]{12,}={0,2}/.test(s)) {
    for (const v of knownValues.keys()) {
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
