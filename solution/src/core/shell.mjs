// Best-effort shell command analysis for policy checks and failure learning.
//
// Boundary (documented in README): this is a lexical analyzer, not a shell. It
// understands quoting, ; && || | & newlines, $( ) and backtick subshells, `bash -c`,
// env assignments, sudo/env/command/xargs wrappers, output redirection and the
// common file-mutating utilities. It cannot see through variables, aliases,
// functions, eval of computed strings, or scripts that write files themselves.

/** Split into words, honouring quotes. Returns {segments: string[][], redirects: string[]}. `deep`: how many texts this one stands in. */
export function parse(cmd, deep = 0) {
  const segments = [];
  const redirects = [];
  const subs = [];
  let cur = [], word = '', inWord = false, q = null;
  const s = String(cmd || '').replace(/\r\n/g, '\n').trim();
  let reliableExit = true;
  const add = (p) => { for (const x of p.segments) segments.push(x); for (const x of p.redirects) redirects.push(x); };
  // The text of a line's here-documents stands below that line and is read on its own: a quote in it
  // ("We don't cache prices") opens nothing in the command that goes on after it.
  let docs = [];
  const endOf = endLines(s);
  const texts = (at) => {
    for (const d of docs) {
      const end = endOf(d, at);
      if (!end) continue;
      const body = s.slice(at + 1, end[0]);
      add(parse(body, deep + 1));
      // Quotes mean nothing in such a text: "Don't $(rm x)" runs the rm.
      if (deep < 3 && !d.quoted && /['"]/.test(body)) for (let k = body.indexOf('$('); k >= 0; k = body.indexOf('$(', k)) { const j = matchParen(body, k + 1); add(parse(body.slice(k + 2, j), deep + 1)); k = j; }
      at = end[1];
    }
    docs = [];
    return at;
  };
  const pushWord = () => { if (inWord) { cur.push(word); word = ''; inWord = false; } };
  const endSeg = () => { pushWord(); if (cur.length) segments.push(cur); cur = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) { q = null; continue; }
      if (c === '\\' && q === '"' && s[i + 1] === '\n') { i++; continue; }
      if (c === '\\' && q === '"' && i + 1 < s.length) { word += s[++i]; continue; }
      if (q === '"' && c === '$' && s[i + 1] === '(') { const j = matchParen(s, i + 1, endOf); subs.push(s.slice(i + 2, j)); word += s.slice(i, j + 1); i = j; continue; }
      word += c; continue;
    }
    if (c === '$' && s[i + 1] === "'") { const j = ansiEnd(s, i); word += s.slice(i + 2, j).replace(/\\(.)/gs, '$1'); inWord = true; i = j; continue; }
    if (c === "'" || c === '"') { q = c; inWord = true; continue; }
    if (c === '\\' && s[i + 1] === '\n') { i++; continue; } // the command goes on on the next line
    if (c === '\\' && i + 1 < s.length) { word += s[++i]; inWord = true; continue; }
    if (c === '$' && s[i + 1] === '(') { const j = matchParen(s, i + 1, endOf); subs.push(s.slice(i + 2, j)); word += s.slice(i, j + 1); inWord = true; i = j; continue; }
    if (c === '`') { const j = s.indexOf('`', i + 1); const end = j < 0 ? s.length : j; subs.push(s.slice(i + 1, end)); i = end; inWord = true; continue; }
    if (c === '#' && !inWord) { while (i < s.length && s[i] !== '\n') i++; endSeg(); i = texts(i); continue; }
    if (c === '\n' && docs.length) { endSeg(); i = texts(i); reliableExit = false; continue; }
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
    if (c === '<') {
      pushWord();
      if (s.startsWith('<<<', i)) { i += 2; continue; }
      const d = docAt(s, i);
      if (d) { docs.push(d); cur.push(d.end); i += d.size - 1; }
      continue;
    }
    if (/\s/.test(c)) { pushWord(); continue; }
    word += c; inWord = true;
  }
  endSeg();
  for (const sub of subs) { add(parse(sub, deep + 1)); reliableExit = false; }
  // bash -c "..." / sh -lc '...' / powershell -Command "..." / pwsh -c ... / cmd /c ...
  for (const seg of [...segments]) {
    const inner = innerScript(strip(seg));
    if (inner) { const p = parse(inner, deep + 1); add(p); reliableExit &&= p.reliableExit; }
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

/** Where the string that `$'` opens at `i` ends: in this one kind `\'` does not close it. */
function ansiEnd(s, i) {
  let j = i + 2;
  while (j < s.length && s[j] !== "'") j += s[j] === '\\' ? 2 : 1;
  return Math.min(j, s.length);
}
/** The here-document that starts at `<<`, or null. */
function docAt(s, i) {
  const m = s[i] === '<' && s[i + 1] === '<' && /^<<(-?)[ \t]*(?:(['"])([A-Za-z_][\w.-]*)\2|(\\?)([A-Za-z_][\w.-]*))/.exec(s.slice(i, i + 100));
  return m ? { tabs: !!m[1], end: m[3] || m[5], quoted: !!(m[2] || m[4]), size: m[0].length } : null;
}
/** Finds the line that ends a here-document: where it starts and where it stops. No line is looked at twice. */
function endLines(s) {
  let marks = null;
  const list = () => {
    marks = [new Map(), new Map()];
    for (const m of s.matchAll(/^(\t*)([A-Za-z_][\w.-]*)$/gm)) {
      for (const j of m[1] ? [1] : [0, 1]) {
        if (!marks[j].has(m[2])) marks[j].set(m[2], { at: 0, lines: [] });
        marks[j].get(m[2]).lines.push([m.index, m.index + m[0].length]);
      }
    }
  };
  return (d, from) => {
    if (!marks) list();
    const m = marks[d.tabs ? 1 : 0].get(d.end);
    while (m && m.lines[m.at]?.[0] <= from) m.at++;
    return m?.lines[m.at];
  };
}

/** Where a parenthesis closes. One in the text of a here-document ("1) build") closes nothing. */
function matchParen(s, open, endOf = null) {
  let depth = 0, docs = [];
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') { depth--; if (depth === 0) return i; }
    else if (endOf && s[i] === '<') { if (s.startsWith('<<<', i)) i += 2; else { const d = docAt(s, i); if (d) { docs.push(d); i += d.size - 1; } } }
    else if (docs.length && s[i] === '\n') { for (const d of docs) i = endOf(d, i)?.[1] ?? i; docs = []; }
  }
  return s.length - 1;
}

function readTarget(s, i) {
  const goesOn = () => s[i] === '\\' && s[i + 1] === '\n';
  while (i < s.length && (/[ \t]/.test(s[i]) || goesOn())) i += goesOn() ? 2 : 1;
  let w = '', q = null;
  for (; i < s.length; i++) {
    const c = s[i];
    if (q !== "'" && goesOn()) { i++; continue; }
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

/** The here-documents a line opens, the line with its strings blanked, and the quote it leaves open. */
function heredocs(line, q) {
  const docs = [];
  let bare = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\' && q === '"') i++;
      else if (c === q) q = null;
      else bare += /[\w./-]/.test(c) ? c : '_';
      continue;
    }
    if (c === '\\') { i++; bare += '_'; continue; }
    if (c === '$' && line[i + 1] === "'") { const j = ansiEnd(line, i); if (j >= line.length) { q = "'"; break; } bare += '_'; i = j; continue; }
    if (c === '"' || c === "'") { q = c; bare += '_'; continue; }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    if (c === '<' && line.startsWith('<<<', i)) { i += 2; bare += '<'; continue; }
    const d = docAt(line, i);
    if (d) { docs.push(d); bare += '\u0001'; i += d.size - 1; continue; }
    bare += c;
  }
  return { docs, bare, q };
}
/**
 * `cat > file <<…`: does the text go into that file and nowhere else? What stands around that one command
 * (a pipe, a group, `|| exit 1`) gets nothing then. Not with a substitution on the line.
 */
function intoFile(bare) {
  const line = bare.replace(/\$\{\w+\}/g, '_').replace(/\b2>&1/g, ' ');
  if (/`|[$<>]\(|&>|[<>]&/.test(line)) return false;
  const cmd = (line.split(/[|;&(){}]/).find((x) => x.includes('\u0001')) || '').replace('\u0001', ' ').replace(/^\s*(?:(?:then|do|else)\s+)?/, '');
  // Only the standard output (">", "1>") carries the text: "2> errors.log" does not.
  const to = [...cmd.matchAll(/(^|\s)?(\d*)>{1,2}\s*([^\s>]*)/g)].filter((m) => m[1] === undefined || !m[2] || m[2] === '1').map((m) => m[3]);
  return /^cat\s/.test(cmd) && to.length > 0 && to.every((t) => t && !t.replace(/^_/, '').startsWith('/dev/'));
}
/**
 * A command without the text that `cat > file <<'EOF' … EOF` writes into a file: a page of HTML there is no
 * list of redirections. Any other text stays, because a shell may run it: one that is fed to a program, goes
 * down a pipe, stands in a group or a substitution, or holds commands of its own.
 */
export function withoutHeredocs(cmd) {
  const lines = String(cmd || '').replace(/\r\n/g, '\n').split('\n'), out = [];
  // Where each possible end marker stands, as it is and without leading tabs, so that no line is searched twice.
  const marks = [new Map(), new Map()];
  lines.forEach((t, k) => {
    for (const [j, x] of [t, t.replace(/^\t+/, '')].entries()) if (/^[A-Za-z_][\w.-]*$/.test(x)) { if (!marks[j].has(x)) marks[j].set(x, { at: 0, lines: [] }); marks[j].get(x).lines.push(k); }
  });
  const nextMark = (d, from) => { const m = marks[d.tabs ? 1 : 0].get(d.end); while (m && m.lines[m.at] <= from) m.at++; return m?.lines[m.at]; };
  const goesOn = (l) => /\\$/.test(l) && /\\*$/.exec(l.slice(-200))[0].length % 2 === 1;
  let q = null;
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    // Only the command goes on after a backslash at the end of a line; in the text below it a backslash is text.
    const whole = [lines[i]];
    while (q !== "'" && goesOn(whole[whole.length - 1]) && i + 1 < lines.length) { whole[whole.length - 1] = whole[whole.length - 1].slice(0, -1); whole.push(lines[++i]); out.push(lines[i]); }
    const o = heredocs(whole.join(''), q);
    q = o.q;
    // A string that is still open: the text begins only below the line that closes it. Rare, so everything stays.
    if (q && o.docs.length) return out.concat(lines.slice(i + 1)).join('\n');
    for (const d of o.docs) {
      const end = nextMark(d, i);
      if (end === undefined) continue;
      const body = lines.slice(i + 1, end);
      if (o.docs.length > 1 || !intoFile(o.bare) || (!d.quoted && body.some((l) => /\$\(|`/.test(l)))) for (const l of body) out.push(l);
      out.push(lines[end]);
      i = end;
    }
  }
  return out.join('\n');
}

/** Directories the command cd's into (relative targets may be relative to these). */
export function cdDirs(cmd) {
  return commands(cmd).filter((s) => s[0] === 'cd' || s[0] === 'pushd').map((s) => s[1]).filter((d) => d && d !== '-' && !d.startsWith('$') && !d.startsWith('~'));
}

/** Command segments as normalized word arrays (wrappers stripped). */
export function commands(cmd) {
  if (lastLong.found && cmd === lastLong.cmd) return lastLong.found;
  const found = parse(cmd).segments.map(strip).filter((s) => s.length);
  // Every rule asks about the same command: a long one is read once, not once for each rule.
  if (String(cmd || '').length > 2000) lastLong = { cmd, found };
  return found;
}
let lastLong = { cmd: null, found: null };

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
