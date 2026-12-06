// Learner (Project Immune System): turns failure -> fix -> success episodes into lessons.
// Raw command output is never stored: only a failure category and a short, sanitized
// detail (a port number, a module or command name) survive classification.
import { signature, isReadOnly, runsCommand, parse } from '../core/shell.mjs';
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
  ['test_failure', /(\d+ (failed|failing)|tests? failed|FAIL\b|AssertionError|assert)/i],
];

const LEARNABLE = new Set(['connection_refused', 'port_in_use', 'command_not_found', 'module_missing', 'env_missing', 'version_mismatch', 'permission', 'migration', 'file_missing']);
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
  const ep = { sig, category: f.category, detail: f.detail, seq: session.seq, at: nowIso() };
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
