// Best-effort shell command analysis for policy checks and failure learning.
//
// Boundary (documented in README): this is a lexical analyzer, not a shell. It
// understands quoting, ; && || | & newlines, $( ) and backtick subshells, `bash -c`,
// env assignments, sudo/env/command/xargs wrappers, output redirection and the
// common file-mutating utilities. It cannot see through variables, aliases,
// functions, eval of computed strings, or scripts that write files themselves.

/** Split into words, honouring quotes. Returns {segments: string[][], redirects: string[]} */
export function parse(cmd) {
  const segments = [];
  const redirects = [];
  const subs = [];
  let cur = [], word = '', inWord = false, q = null;
  const s = String(cmd || '');
  const pushWord = () => { if (inWord) { cur.push(word); word = ''; inWord = false; } };
  const endSeg = () => { pushWord(); if (cur.length) segments.push(cur); cur = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) { q = null; continue; }
      if (c === '\\' && q === '"' && i + 1 < s.length) { word += s[++i]; continue; }
      if (q === '"' && c === '$' && s[i + 1] === '(') { const j = matchParen(s, i + 1); subs.push(s.slice(i + 2, j)); word += s.slice(i, j + 1); i = j; continue; }
      word += c; continue;
    }
    if (c === "'" || c === '"') { q = c; inWord = true; continue; }
    if (c === '\\' && i + 1 < s.length) { word += s[++i]; inWord = true; continue; }
    if (c === '$' && s[i + 1] === '(') { const j = matchParen(s, i + 1); subs.push(s.slice(i + 2, j)); word += s.slice(i, j + 1); inWord = true; i = j; continue; }
    if (c === '`') { const j = s.indexOf('`', i + 1); const end = j < 0 ? s.length : j; subs.push(s.slice(i + 1, end)); i = end; inWord = true; continue; }
    if (c === '#' && !inWord) { while (i < s.length && s[i] !== '\n') i++; endSeg(); continue; }
    if (c === ';' || c === '\n' || c === '|' || c === '&' || c === '(' || c === ')' || c === '{' && !inWord || c === '}' && !inWord) {
      if (c === '&' && s[i + 1] === '>') { pushWord(); i++; if (s[i + 1] === '>') i++; const t = readTarget(s, i + 1); redirects.push(t.word); i = t.end; continue; }
      endSeg(); continue;
    }
    if (c === '>') {
      // fd prefix like 2> or 1>> : drop the digit already collected
      if (inWord && /^[0-9]$/.test(word)) { word = ''; inWord = false; } else pushWord();
      if (s[i + 1] === '>') i++;
      if (s[i + 1] === '&') { i++; while (i + 1 < s.length && /[0-9-]/.test(s[i + 1])) i++; continue; }
      const t = readTarget(s, i + 1); redirects.push(t.word); i = t.end; continue;
    }
    if (c === '<') { pushWord(); continue; }
    if (/\s/.test(c)) { pushWord(); continue; }
    word += c; inWord = true;
  }
  endSeg();
  for (const sub of subs) { const p = parse(sub); segments.push(...p.segments); redirects.push(...p.redirects); }
  // bash -c "..." / sh -c '...'
  for (const seg of [...segments]) {
    const st = strip(seg);
    if (/^(ba|z|da)?sh$/.test(st[0] || '') && st[1] === '-c' && st[2]) {
      const p = parse(st[2]); segments.push(...p.segments); redirects.push(...p.redirects);
    }
  }
  return { segments, redirects: redirects.filter((r) => r && r !== '/dev/null' && !/^&?\d$/.test(r)) };
}

function matchParen(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) { if (s[i] === '(') depth++; else if (s[i] === ')') { depth--; if (depth === 0) return i; } }
  return s.length - 1;
}

function readTarget(s, i) {
  while (i < s.length && /[ \t]/.test(s[i])) i++;
  let w = '', q = null;
  for (; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) { q = null; continue; } w += c; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (/[\s;|&)]/.test(c)) break;
    w += c;
  }
  return { word: w, end: i - 1 };
}

const WRAPPERS = new Set(['sudo', 'env', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'xargs', 'doas', 'then', 'do', 'else', 'if', 'while', 'until', '!']);
/** Drop env assignments and wrapper commands at the front of a segment. */
export function strip(seg) {
  let i = 0;
  while (i < seg.length) {
    const w = seg[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) { i++; continue; }
    if (WRAPPERS.has(w)) { i++; while (i < seg.length && seg[i].startsWith('-')) i++; continue; }
    break;
  }
  const out = seg.slice(i);
  if (out[0]) out[0] = out[0].replace(/^.*\//, ''); // /usr/bin/rm -> rm
  return out;
}

const MUTATORS = {
  rm: 'all', rmdir: 'all', touch: 'all', truncate: 'all', shred: 'all', unlink: 'all', chmod: 'skip1', chown: 'skip1',
  mv: 'all', cp: 'last', install: 'last', ln: 'last', tee: 'all', dd: 'dd', mkdir: 'all', rsync: 'last', patch: 'all',
};

/** Files a command may write or delete (best effort, raw strings as written). */
export function writeTargets(cmd) {
  const { segments, redirects } = parse(cmd);
  const out = new Set(redirects);
  for (const raw of segments) {
    const seg = strip(raw);
    const name = seg[0];
    const args = seg.slice(1).filter((a) => !a.startsWith('-'));
    if (!name) continue;
    if (name === 'sed' || name === 'perl') { if (seg.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) args.slice(1).forEach((a) => out.add(a)); continue; }
    if (name === 'git' && ['checkout', 'restore', 'rm', 'mv'].includes(seg[1])) { seg.slice(2).filter((a) => !a.startsWith('-') && a !== '--').forEach((a) => out.add(a)); continue; }
    const mode = MUTATORS[name];
    if (!mode) continue;
    if (mode === 'all') args.forEach((a) => out.add(a));
    else if (mode === 'last' && args.length) out.add(args[args.length - 1]);
    else if (mode === 'skip1') args.slice(1).forEach((a) => out.add(a));
    else if (mode === 'dd') seg.filter((a) => a.startsWith('of=')).forEach((a) => out.add(a.slice(3)));
    if (name === 'mv') args.forEach((a) => out.add(a)); // both source and destination change
  }
  return [...out].filter((t) => t && !t.startsWith('$'));
}

/** Directories the command cd's into (relative targets may be relative to these). */
export function cdDirs(cmd) {
  return commands(cmd).filter((s) => s[0] === 'cd' || s[0] === 'pushd').map((s) => s[1]).filter((d) => d && d !== '-' && !d.startsWith('$') && !d.startsWith('~'));
}

/** Command segments as normalized word arrays (wrappers stripped). */
export function commands(cmd) {
  return parse(cmd).segments.map(strip).filter((s) => s.length);
}

/** Does `cmd` run something starting with the words of `pattern` (e.g. "npm install")? */
export function runsCommand(cmd, pattern) {
  const pw = commands(pattern)[0];
  if (!pw) return false;
  return commands(cmd).some((seg) => pw.every((w, i) => seg[i] === w || (w === '*' && seg[i] != null)));
}

const READ_ONLY = new Set(['ls', 'cat', 'head', 'tail', 'less', 'more', 'grep', 'rg', 'find', 'fd', 'echo', 'printf', 'pwd', 'cd', 'which', 'type', 'wc',
  'sort', 'uniq', 'diff', 'stat', 'file', 'tree', 'env', 'printenv', 'date', 'whoami', 'true', 'false', 'test', '[', 'sleep', 'jq', 'awk', 'cut', 'tr', 'clear', 'history', 'man']);
const READ_ONLY_GIT = new Set(['status', 'log', 'diff', 'show', 'branch', 'remote', 'rev-parse', 'blame', 'ls-files', 'describe', 'fetch']);

export function isReadOnly(cmd) {
  const segs = commands(cmd);
  if (!segs.length) return true;
  if (writeTargets(cmd).length) return false;
  return segs.every((s) => READ_ONLY.has(s[0]) || (s[0] === 'git' && READ_ONLY_GIT.has(s[1])));
}

/** A short, stable signature of the main command: e.g. "npm run test:int", "pytest tests/integration". */
export function signature(cmd) {
  const segs = commands(cmd).filter((s) => !['cd', 'export', 'source', '.', 'set', 'echo'].includes(s[0]));
  const main = segs.find((s) => !READ_ONLY.has(s[0])) || segs[0];
  if (!main) return null;
  const words = [];
  for (const w of main) {
    if (words.length >= 3) break;
    if (w.startsWith('-')) { if (words.length >= 2) break; continue; }
    if (w.length > 60) break;
    words.push(w);
  }
  return words.join(' ') || null;
}
