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
  const s = String(cmd || '').trim();
  let reliableExit = true;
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
      if (c === '&' && s[i + 1] === '&') i++;
      else if (c !== ';' || i < s.length - 1) reliableExit = false;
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
  for (const sub of subs) { const p = parse(sub); segments.push(...p.segments); redirects.push(...p.redirects); reliableExit = false; }
  // bash -c "..." / sh -lc '...' / powershell -Command "..." / pwsh -c ... / cmd /c ...
  for (const seg of [...segments]) {
    const inner = innerScript(strip(seg));
    if (inner) { const p = parse(inner); segments.push(...p.segments); redirects.push(...p.redirects); reliableExit &&= p.reliableExit; }
  }
  return { segments, redirects: redirects.filter((r) => r && r !== '/dev/null' && !/^&?\d$/.test(r)), reliableExit };
}

/** The script a shell-launching segment runs, or null. */
function innerScript(st) {
  const name = (st[0] || '').toLowerCase().replace(/\.exe$/, '');
  if (/^(ba|z|da|k)?sh$/.test(name)) {
    const i = st.findIndex((w, k) => k > 0 && /^-[a-z]*c[a-z]*$/.test(w));
    return i > 0 && st[i + 1] ? st[i + 1] : null;
  }
  if (name === 'powershell' || name === 'pwsh') {
    const i = st.findIndex((w, k) => k > 0 && /^[-/](c|command)$/i.test(w));
    return i > 0 && st[i + 1] ? st.slice(i + 1).join(' ') : null;
  }
  if (name === 'cmd') {
    const i = st.findIndex((w, k) => k > 0 && /^\/[ck]$/i.test(w));
    return i > 0 && st[i + 1] ? st.slice(i + 1).join(' ') : null;
  }
  return null;
}

// git options that come before the subcommand: `git -C dir -c k=v --no-pager push` is `git push`.
const GIT_OPT_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env', '--super-prefix']);
function stripGitGlobals(seg) {
  let i = 1;
  while (i < seg.length && seg[i].startsWith('-')) i += GIT_OPT_WITH_VALUE.has(seg[i]) ? 2 : 1;
  return i === 1 ? seg : [seg[0], ...seg.slice(i)];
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
  let out = seg.slice(i);
  if (out[0]) out[0] = out[0].replace(/^.*[\\/]/, ''); // /usr/bin/rm -> rm, C:\...\git.exe -> git.exe
  if (/^git(\.exe)?$/i.test(out[0] || '')) { out[0] = 'git'; out = stripGitGlobals(out); }
  // `python -m pip install x`, `python3 -m pytest`, `py -m pip`: the module is the command.
  if (/^(python[0-9.]*|py)(\.exe)?$/i.test(out[0] || '')) {
    let i = 1;
    while (i < out.length && /^-[A-Za-z]+$/.test(out[i]) && out[i] !== '-m') i++;
    if (out[i] === '-m' && out[i + 1]) out = out.slice(i + 1);
  }
  if (out[0]) out[0] = out[0].replace(/^(pip|pytest|python)[0-9.]+$/i, '$1'); // pip3 -> pip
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

// Commands that read the files they are given. Value: how many leading non-option
// arguments are not files (grep's pattern, sed's script, awk's program, jq's filter).
const READERS = {
  cat: 0, tac: 0, head: 0, tail: 0, less: 0, more: 0, nl: 0, strings: 0, xxd: 0, od: 0, hexdump: 0, base64: 0, wc: 0,
  sqlite3: 0, duckdb: 0, file: 0, stat: 0, md5sum: 0, sha256sum: 0, diff: 0, cmp: 0, zcat: 0, bat: 0, open: 0, type: 0,
  'get-content': 0, gc: 0, grep: 1, egrep: 1, fgrep: 1, rg: 1, ag: 1, sed: 1, awk: 1, jq: 1, sort: 0, uniq: 0, cut: 0, csvlook: 0,
  python: 0, python3: 0, node: 0, tar: 0, zip: 0, unzip: 0, scp: 0, rsync: 0, cp: 0,
};
/** Files a command may read (best effort, raw strings as written). Copy sources count as reads. */
export function readTargets(cmd) {
  const out = new Set();
  for (const raw of parse(cmd).segments) {
    const seg = strip(raw);
    const name = (seg[0] || '').toLowerCase();
    if (!(name in READERS)) continue;
    let args = seg.slice(1).filter((a) => !a.startsWith('-') && !/^[a-z]+=/.test(a));
    if (name === 'grep' || name === 'egrep' || name === 'fgrep' || name === 'rg' || name === 'ag') {
      args = args.slice(seg.some((a) => a === '-e' || a === '-f' || a.startsWith('--regexp')) ? 0 : 1);
    } else args = args.slice(READERS[name]);
    if (['cp', 'scp', 'rsync'].includes(name)) args = args.slice(0, -1); // the last is the destination
    for (const a of args) if (a && !a.startsWith('$')) out.add(a);
  }
  return [...out];
}

/**
 * Models often run `cmd; echo "exit=$?"` so the tool call itself succeeds. Returns
 * {command, code} with the command before the probe and the exit code it printed
 * (read from stdout), or null when there is no such probe or no code was printed.
 */
export function exitProbe(cmd, stdout) {
  const s = String(cmd || '').trimEnd();
  // The probe may be followed by commands that only look around (`; cd .. && git status --short`):
  // they cannot change the code the probe already printed. Anything else after it makes it unreliable.
  const m = /^([\s\S]*?)\s*(?:;|\n)\s*(?:echo|printf)\s+(?:-[a-z]+\s+)?(["']?)([^;\n]*?)\$\?([^;\n]*)$/.exec(s)
    || /^([\s\S]*?)\s*(?:;|\n)\s*(?:echo|printf)\s+(?:-[a-z]+\s+)?(["']?)([^;\n&|]*?)\$\?([^;\n&|]*?)\s*(?:;|\n|&&)\s*([\s\S]+)$/.exec(s);
  if (!m || !m[1].trim()) return null;
  if (m[5] && !isReadOnly(m[5])) return null;
  const prefix = m[3].replace(/^["']|["']$/g, '').replace(/\\n/g, '');
  const out = String(stdout || '');
  let code = null;
  if (prefix.trim()) {
    const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const all = [...out.matchAll(new RegExp(`${esc}\\s*(\\d{1,3})\\b`, 'g'))];
    if (all.length) code = Number(all[all.length - 1][1]);
  } else {
    const last = out.trim().split(/\r?\n/).pop() || '';
    if (/^\d{1,3}$/.test(last.trim())) code = Number(last.trim());
  }
  return code == null ? null : { command: m[1].trim(), code };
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
  return commands(cmd).some((seg) => pw.every((w, i) => seg[i] === w || (w === '*' && seg[i] != null)) || pushMatches(seg, pw));
}

/** `git push <remote> <branch>` rules match any refspec that lands on that branch:
 *  `origin HEAD:main`, `origin +main`, `origin refs/heads/main`, `--force origin main`, `origin :main`, `--all`. */
function pushMatches(seg, pw) {
  if (pw[0] !== 'git' || pw[1] !== 'push' || seg[0] !== 'git' || seg[1] !== 'push') return false;
  const pos = (s) => s.slice(2).filter((w) => !w.startsWith('-'));
  const [pRemote, ...pBranches] = pos(pw);
  if (!pRemote) return true; // a plain `git push` rule: every push
  const sp = pos(seg);
  if (pRemote !== '*' && sp[0] !== pRemote) return false;
  if (!pBranches.length) return true;
  if (seg.some((w) => w === '--all' || w === '--mirror' || w === '--branches')) return true;
  const dst = (r) => r.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');
  return sp.slice(1).some((r) => pBranches.includes(dst(r)));
}

const READ_ONLY = new Set(['ls', 'cat', 'head', 'tail', 'less', 'more', 'grep', 'rg', 'find', 'fd', 'echo', 'printf', 'pwd', 'cd', 'which', 'type', 'wc',
  'sort', 'uniq', 'diff', 'stat', 'file', 'tree', 'env', 'printenv', 'date', 'whoami', 'true', 'false', 'test', '[', 'sleep', 'jq', 'awk', 'cut', 'tr', 'clear', 'history', 'man',
  // `sed -i` / `--in-place` is caught by writeTargets() before this list is consulted.
  'sed']);
const READ_ONLY_GIT = new Set(['status', 'log', 'diff', 'show', 'branch', 'remote', 'rev-parse', 'blame', 'ls-files', 'describe', 'fetch']);

export function isReadOnly(cmd) {
  const segs = commands(cmd);
  if (!segs.length) return true;
  if (writeTargets(cmd).length) return false;
  return segs.every((s) => READ_ONLY.has(s[0]) || (s[0] === 'git' && READ_ONLY_GIT.has(s[1])));
}

/** The words of the main command as typed (env assignments and runner prefixes kept), or []. */
export function mainWords(cmd) {
  const segs = parse(cmd).segments.filter((raw) => { const s = strip(raw); return s.length && !['cd', 'export', 'source', '.', 'set', 'echo', 'pushd', 'popd'].includes(s[0]); });
  return segs.find((raw) => !READ_ONLY.has(strip(raw)[0])) || segs[0] || [];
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
