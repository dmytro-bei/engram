// Learner (Project Immune System): turns failure -> fix -> success episodes into lessons.
// Raw command output is never stored: only a failure category and a short, sanitized
// detail (a port number, a module or command name) survive classification.
import { signature, isReadOnly, runsCommand, parse, mainWords, strip } from '../core/shell.mjs';
import { scanString } from '../security/firewall.mjs';
import { buildRecord, isEffective } from '../core/schema.mjs';
import { nowIso, slug, clip } from '../core/util.mjs';

const RULES = [
  ['transient', /\b(ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket hang up|503 Service|502 Bad Gateway|rate limit|429 Too Many|Interrupted)\b/i],
  ['connection_refused', /(ECONNREFUSED|connection refused|could not connect to|can't connect to|is the server running|failed to connect)/i],
  ['port_in_use', /(EADDRINUSE|address already in use|port \d+ is already)/i],
  ['command_not_found', /(command not found|not recognized as an internal|No such file or directory.*\bspawn\b|spawn \S+ ENOENT|executable file not found)/i],
  ['module_missing', /(Cannot find module|ModuleNotFoundError|No module named|Cannot find package|could not resolve dependency|module not found|ERR_MODULE_NOT_FOUND)/i],
  ['env_missing', /(environment variable|env var|is not set|is not defined in env|missing required (config|env)|\.env\b.*(missing|not found))/i],
  ['version_mismatch', /(unsupported engine|requires node|version mismatch|incompatible version|engine "node" is incompatible|python \d\.\d+ (is )?required)/i],
  ['permission', /(EACCES|permission denied|operation not permitted)/i],
  ['migration', /(pending migration|migrations? (have|has) not|relation .* does not exist|no such table)/i],
  ['build_error', /(error TS\d+|SyntaxError|compilation failed|build failed|cannot compile)/i],
  // Before test_failure: "smoke: FAIL - cannot open data/fixtures.json (no such file)" is a missing
  // prerequisite (fixtures, a generated file), not a failing test.
  ['file_missing', /(No such file or directory|\bENOENT\b|no such file|(cannot|could not|can't|unable to) (open|find|read|load|stat) ['"]?[\w./-]+\.\w+|file not found)/i],
  // The runner found nothing to run: a wrong invocation (missing path, missing PYTHONPATH), not a failing test.
  ['no_tests_ran', /(Ran 0 tests|no tests ran|collected 0 items|No tests found)/i],
  ['test_failure', /(\d+ (failed|failing)|tests? failed|FAIL\b|AssertionError|assert)/i],
];

// Signs of a failure in the output when the exit status cannot be trusted: a pipe or `;` hides it,
// and some tools exit 0 having done nothing.
const OUTPUT_SIGNS = /(command not found|No module named|ModuleNotFoundError|Ran 0 tests|no tests ran|npm ERR!|^error:|\bFAILED\b|Traceback \(most recent call last\)|is not recognized as|No such file or directory|\bERR_[A-Z_]{3,}|ELIFECYCLE|exited with code [1-9])/m;
const DID_NOTHING = /(Ran 0 tests|no tests ran|collected 0 items)/;

/** The output of a command that "succeeded" but did not: its text when it shows a failure, else null. */
export function outputFailure(command, output) {
  if (!signature(command) || isReadOnly(command)) return null;
  // npm echoes the script it runs on lines starting with ">": not output of the command.
  const text = String(output || '').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('>')).join('\n').slice(0, 20000);
  if (DID_NOTHING.test(text)) return text;
  return !parse(command).reliableExit && OUTPUT_SIGNS.test(text) ? text : null;
}

const LEARNABLE = new Set(['connection_refused', 'port_in_use', 'command_not_found', 'module_missing', 'env_missing', 'version_mismatch', 'permission', 'migration', 'file_missing', 'no_tests_ran']);
const CONFIG_FILE = /(^|\/)(package\.json|pyproject\.toml|requirements[^/]*\.txt|Makefile|docker-compose[^/]*\.ya?ml|compose\.ya?ml|\.env\.example|\.nvmrc|\.tool-versions|tsconfig[^/]*\.json|jest\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|setup\.cfg|tox\.ini|Dockerfile)$/;

export function classifyFailure(errorText) {
  const t = String(errorText || '').slice(0, 20000);
  for (const [cat, re] of RULES) if (re.test(t)) return { category: cat, detail: detailFor(cat, t) };
  return { category: 'other', detail: null };
}

function safeDetail(s) {
  if (!s) return null;
  const d = clip(String(s).replace(/[^@\w./: -]/g, ''), 60);
  return d && !scanString(d) ? d : null;
}

function detailFor(cat, t) {
  let m;
  switch (cat) {
    case 'connection_refused': {
      const line = t.match(/(ECONNREFUSED[^\n]*|connection refused[^\n]*|connect to[^\n]*)/i)?.[0] || '';
      m = /:(\d{2,5})\b/.exec(line) || /port (\d{2,5})/i.exec(line);
      return m ? safeDetail(`port ${m[1]}`) : null;
    }
    case 'port_in_use': m = /(?:port|:)\s*(\d{2,5})/i.exec(t); return m ? safeDetail(`port ${m[1]}`) : null;
    case 'command_not_found': m = /([\w.-]+): (?:command )?not found/.exec(t) || /spawn (\S+) ENOENT/.exec(t) || /'([\w.-]+)' is not recognized/.exec(t); return m ? safeDetail(m[1]) : null;
    case 'module_missing': m = /(?:Cannot find (?:module|package)|No module named) ['"]?([@\w./-]+)/.exec(t); return m ? safeDetail(m[1]) : null;
    case 'file_missing': m = /([\w./-]+\.\w+)['"]?\s*[(:]?\s*(?:no such file|not found|does not exist)/i.exec(t) || /(?:open|find|read|load|stat) ['"]?([\w./-]+\.\w+)/i.exec(t) || /\bENOENT\b[^'"\n]*['"]([\w./-]+)['"]/.exec(t);
      // An absolute path can name a home folder: keep only its last two parts.
      return m ? safeDetail(m[1].startsWith('/') ? m[1].split('/').filter(Boolean).slice(-2).join('/') : m[1]) : null;
    case 'env_missing': m = /\b([A-Z][A-Z0-9_]{2,40})\b(?= (?:is not set|is not defined|environment variable|env var|must be set))/.exec(t) || /(?:environment variable|env var)\s+['"]?([A-Z][A-Z0-9_]{2,40})/.exec(t); return m ? safeDetail(m[1]) : null;
    default: return null;
  }
}

const describe = (f) => `${f.category.replace(/_/g, ' ')}${f.detail ? `: ${f.detail}` : ''}`;

/** Record a failed command in session state. Returns the episode or null. */
export function onFailure(session, command, errorText) {
  const sig = signature(command);
  if (!sig || scanString(command) || scanString(sig)) return null;
  const f = classifyFailure(errorText);
  if (f.category === 'transient') return null;
  session.seq = (session.seq || 0) + 1;
  const typed = clip(mainWords(command).join(' '), 160);
  const ep = { sig, category: f.category, detail: f.detail, seq: session.seq, at: nowIso(), ...(typed && !scanString(typed) ? { cmd: typed } : {}) };
  session.failures = [...(session.failures || []).filter((x) => x.sig !== sig), ep].slice(-10);
  return ep;
}

/** Record a successful action (for fix detection). */
export function onSuccess(session, action) {
  session.seq = (session.seq || 0) + 1;
  if (action.kind === 'bash') {
    const sig = signature(action.command);
    if (!sig || scanString(action.command)) return;
    session.ran = [...new Set([...(session.ran || []), clip(action.command.trim(), 160)])].slice(-30).filter((c) => !scanString(c));
    if (!isReadOnly(action.command)) session.actions = [...(session.actions || []), { seq: session.seq, kind: 'bash', cmd: clip(action.command.trim(), 160), sig }].slice(-30);
  } else if (action.kind === 'write' && action.paths?.[0]) {
    session.actions = [...(session.actions || []), { seq: session.seq, kind: 'edit', path: action.paths[0] }].slice(-30);
  }
}

/**
 * A command succeeded: was it failing earlier in this session? If the failure was
 * project-specific and something was done in between, return a lesson candidate.
 */
export function resolveEpisode(session, command) {
  if (!signature(command) || !parse(command).reliableExit) return null;
  // The command that failed earlier may be any part of this one: "bash start-stub.sh && bash smoke.sh".
  const ep = (session.failures || []).find((f) => f.sig === signature(command) || runsCommand(command, f.sig));
  if (!ep) return null;
  const sig = ep.sig;
  session.failures = session.failures.filter((f) => f !== ep);
  if (!LEARNABLE.has(ep.category)) return null;
  const between = (session.actions || []).filter((a) => a.seq > ep.seq && a.sig !== sig && !(a.kind === 'bash' && runsCommand(a.cmd, sig)));
  // The fix may also be part of the succeeding command itself: "docker compose up -d && npm test",
  // "./scripts/start-stub.sh; pytest". Only the parts before the command that had failed count.
  const parts = command.split(/&&|;|\n/).map((s) => s.trim()).filter(Boolean);
  const at = parts.findIndex((s) => runsCommand(s, sig));
  const inline = parts.slice(0, at < 0 ? parts.length : at).filter((s) => signature(s) && signature(s) !== sig && !isReadOnly(s));
  const fixCmds = [...new Set([...between.filter((a) => a.kind === 'bash').map((a) => a.cmd), ...inline])]
    .filter((cmd) => parse(cmd).reliableExit && !isReadOnly(cmd)).slice(-3);
  const fixFiles = [...new Set(between.filter((a) => a.kind === 'edit').map((a) => a.path))];
  const configFiles = fixFiles.filter((p) => CONFIG_FILE.test(p));
  if (!fixCmds.length && !configFiles.length) return null; // no evidence of what fixed it
  const steps = [...fixCmds.map((c) => `\`${c}\``), ...configFiles.map((p) => `a change to ${p}`)];
  // Advice for *before* the next run: shown right before the command, so Claude can check the
  // prerequisite first instead of repeating the failure. "Check whether" because a step that ran in
  // between may be unrelated.
  const statement = `\`${sig}\` failed here (${describe(ep)}) and later succeeded after ${steps.join(' then ')}. Before running it again, check whether ${steps.length > 1 ? 'those steps are' : 'that step is'} needed first.`;
  if (scanString(statement)) return null;
  return {
    type: 'lesson', subject: `cmd ${sig}`, statement, reason: `Observed a failed run and a successful retry after a plausible corrective action: ${describe(ep)}.`,
    trigger: { command: sig }, confidence: 'medium', scope: { keywords: sig.split(' ').slice(0, 2) },
    fix: fixCmds, category: ep.category,
  };
}

// ───────────────────────── another way of running it worked ─────────────────────────
// `npm test` failed and `pnpm test` worked; `python -m unittest discover` ran nothing and
// `PYTHONPATH=src python -m unittest discover -s tests` passed. The lesson is the working form, and
// what made the difference. It also becomes a check: the form known to fail is held before it runs.

/** Words left after env settings and runner prefixes ("npm run", "uv run", "python -m") are peeled off. */
function peel(words) {
  let w = [...words];
  for (let hop = 0; hop < 3; hop++) {
    const before = w.length;
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1);
    const a = (w[0] || '').toLowerCase().replace(/\.(exe|cmd)$/, ''), b = (w[1] || '').toLowerCase();
    if (['npx', 'bunx', 'pnpx', 'dotenv'].includes(a)) w = w.slice(b === '--' ? 2 : 1);
    else if (['npm', 'pnpm', 'yarn', 'bun'].includes(a)) w = w.slice(['run', 'exec', 'dlx', 'x', 'run-script'].includes(b) ? 2 : 1);
    else if (/^(python[0-9.]*|py)$/.test(a) && b === '-m') w = w.slice(2);
    else if (['uv', 'poetry', 'pipenv', 'pdm', 'hatch'].includes(a) && b === 'run') w = w.slice(2);
    else if ((a === 'bundle' || a === 'mise') && b === 'exec') w = w.slice(w[2] === '--' ? 3 : 2);
    else if (a === 'docker' && b === 'compose' && ['run', 'exec'].includes((w[2] || '').toLowerCase())) w = w.slice(4);
    if (w.length === before) break;
  }
  return w;
}

/** If `fixed` is `failed` with words inserted (in order), the inserted groups; else null. */
function inserted(failed, fixed) {
  const groups = [];
  let i = 0, cur = [];
  const flush = () => { if (cur.length) groups.push(cur.join(' ')); cur = []; };
  for (const w of fixed) {
    if (i < failed.length && w === failed[i]) { i++; flush(); continue; }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) { flush(); groups.push(w); continue; } // each env setting is its own item
    cur.push(w);
  }
  flush();
  return i === failed.length && groups.length ? groups : null;
}

/** The form to hold later: the failed command's leading words, as the shell analyser sees them. */
function failedForm(words) {
  const s = strip(words);
  const out = [];
  for (const w of s) {
    if (w.startsWith('-')) { if (out.length >= 2) break; continue; }
    out.push(w);
    if (out.length >= 4) break;
  }
  return out.join(' ');
}

const FAMILY = [
  ['tests', /\b(test|tests|pytest|jest|vitest|unittest|mocha|rspec|phpunit|spec)\b/],
  ['lint', /\b(lint|eslint|ruff|flake8|rubocop|clippy|stylelint)\b/],
  ['build', /\b(build|compile|tsc|webpack|bundle)\b/],
  ['migrations', /\bmigrat\w*\b/],
  ['install', /\b(install|sync|restore|bootstrap)\b/],
];
const familyOf = (words) => { const t = words.join(' ').toLowerCase(); return FAMILY.find(([, re]) => re.test(t))?.[0] || null; };
const HOW = { tests: 'Run the tests with', lint: 'Lint with', build: 'Build with', migrations: 'Run the migrations with', install: 'Install dependencies with' };

/**
 * A command just succeeded. Did a different way of running the same thing fail shortly before?
 * Returns a lesson candidate (with `provisional: true` when only the task family links the two), or null.
 */
export function resolveAlternative(session, command) {
  if (!parse(command).reliableExit) return null;
  const fixed = mainWords(command);
  const fixedText = clip(fixed.join(' '), 160);
  if (!fixed.length || scanString(fixedText)) return null;
  const recent = (session.failures || []).filter((f) => f.cmd && f.cmd !== fixedText && (session.seq || 0) - f.seq <= 12
    // A failing test or a compile error is fixed in the code, and so is anything edited in between.
    && !['test_failure', 'build_error', 'transient'].includes(f.category)
    && !(session.actions || []).some((a) => a.kind === 'edit' && a.seq > f.seq));
  for (const ep of recent.reverse()) {
    const failed = ep.cmd.split(' ');
    const sameTail = peel(failed).join(' ') === peel(fixed).join(' ') && peel(failed).length > 0;
    const ins = inserted(failed, fixed);
    const tail = peel(fixed);
    const runner = sameTail ? fixed.slice(0, fixed.length - tail.length).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)).join(' ') : '';
    const why = ep.category === 'other' ? 'failed here' : `failed here (${describe(ep)})`;
    let statement, needs, provisional = false;
    if (sameTail && runner && (!ins || ins.every((g) => !g.includes('=') && !g.startsWith('-')))) {
      statement = `Use \`${fixedText}\`, not \`${ep.cmd}\`: \`${ep.cmd}\` ${why} and \`${fixedText}\` worked.`;
      needs = [runner];
    } else if (ins) {
      statement = `Run it as \`${fixedText}\`. It needs ${ins.map((g) => `\`${g}\``).join(' and ')}: without ${ins.length > 1 ? 'them' : 'it'}, \`${ep.cmd}\` ${why}.`;
      needs = ins;
    } else {
      // Different programs for the same task ("npm test" failed, "make test" passed): likely, not certain.
      const fam = familyOf(failed);
      if (!fam || fam !== familyOf(fixed)) continue;
      statement = `${HOW[fam]} \`${fixedText}\`: \`${ep.cmd}\` ${why}.`;
      needs = [fixed.filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))[0]];
      provisional = true;
    }
    const form = failedForm(failed);
    if (!form || scanString(statement)) continue;
    session.failures = session.failures.filter((f) => f !== ep);
    return {
      type: 'lesson', subject: `cmd ${ep.sig}`, statement, confidence: provisional ? 'low' : 'medium',
      reason: `Observed: one way of running it failed and another worked (${describe(ep)}).`,
      trigger: { command: form }, scope: { keywords: form.split(' ').slice(0, 2) },
      enforce: { kind: 'avoid_command', commands: [form], instead: fixedText, needs },
      category: ep.category, provisional,
    };
  }
  return null;
}

/** Store or reinforce a lesson. Lessons are advisory: observed authority never blocks. */
export function storeLesson(doc, cand, sessionId) {
  const existing = doc.memories.find((m) => m.type === 'lesson' && isEffective(m) && m.trigger?.command === cand.trigger.command);
  if (existing) {
    existing.usage++;
    existing.confidence = 'high';
    existing.verifiedAt = nowIso();
    if (existing.statement !== cand.statement && existing.source.authority === 'observed') {
      existing.rev++;
      existing.history.push({ rev: existing.rev, at: nowIso(), change: 'revised', statement: cand.statement });
      existing.statement = cand.statement;
    } else existing.history.push({ rev: existing.rev, at: nowIso(), change: 'reconfirmed' });
    return { action: 'reinforced', record: existing };
  }
  const rec = buildRecord(cand, { authority: 'observed', role: 'observed', sessionId });
  // Linked only by the kind of task: kept apart until someone says it is a lesson and not a one-off.
  if (cand.provisional) { rec.lifecycle = { state: 'candidate', reason: 'provisional: waiting to be kept or dismissed', at: rec.createdAt }; rec.provisional = true; }
  doc.memories.push(rec);
  doc.counters.lessonsLearned++;
  return { action: 'created', record: rec };
}

/** Cross-session failure statistics -> "this command keeps failing" lesson. */
export function noteRepeatedFailure(doc, ep, sessionId) {
  doc.failureStats = doc.failureStats || {};
  const key = `${ep.sig}|${ep.category}`;
  const s = doc.failureStats[key] || { sig: ep.sig, category: ep.category, detail: ep.detail, count: 0, sessions: [] };
  s.count++;
  if (sessionId && !s.sessions.includes(sessionId)) s.sessions = [...s.sessions, sessionId].slice(-5);
  doc.failureStats[key] = s;
  const keys = Object.keys(doc.failureStats);
  if (keys.length > 60) delete doc.failureStats[keys[0]];
  const hasLesson = doc.memories.some((m) => m.type === 'lesson' && isEffective(m) && m.trigger?.command === ep.sig);
  if (!hasLesson && s.count >= 3 && s.sessions.length >= 2 && ep.category !== 'other' && ep.category !== 'test_failure') {
    return storeLesson(doc, {
      type: 'lesson', subject: `cmd ${ep.sig}`, confidence: 'low', trigger: { command: ep.sig },
      statement: `\`${ep.sig}\` keeps failing in this project (${describe(ep)}, ${s.count} times across sessions). Check its prerequisites before running it, and record the fix once found.`,
      reason: 'Repeated failure seen across sessions with no recorded fix yet.',
    }, sessionId);
  }
  return null;
}

export { describe as describeFailure, slug };
