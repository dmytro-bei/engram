// Cognitive orchestrator: the operations hooks, the MCP server and the CLI share.
// Each operation decides which roles it needs; none runs all of them.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { projectRoot, storeDir, load, transact, transactPurge, safeWriteJson, safeWriteText, SecretRejected, withLock } from './core/store.mjs';
import { loadKnownValues, scanValue } from './security/firewall.mjs';
import { isEffective, transition, ValidationError, cleanEnforce, buildRecord, decidedOnLabel } from './core/schema.mjs';
import { readJson, nowIso, clip, normText, normalizeStatement, relToRoot, extractPaths, matchesAny } from './core/util.mjs';
import { opposes, sameFamily, adoptClaim, remember as libRemember, settleProvenance, countViolation, fillFromClaim, forget as libForget, similarity, replacedWord, activate, supersede, tellsToUse, contradictions, ruleMeant } from './cognition/librarian.mjs';
import { reconcile, expireFor, decay, checkExpiry, scopePathExists } from './cognition/validator.mjs';
import { rank, buildQuery, renderList, renderMemory, describeExpiry, inModelContext } from './cognition/navigator.mjs';
import { evaluate, denyMessage, warnMessage, holdMessage, describeAction, predicateMatch, effectiveLevel, canBlock } from './cognition/guardian.mjs';
import { unnamedTargets, objection, sameEnforce, keepsChecks, addsOnlyBans } from './cognition/predicates.mjs';
import { straight, leavesOutNo, contentWords, agrees } from './cognition/wording.mjs';
export { unnamedTargets };
import { classifyPrompt, humanWords, holdsQuote, withoutPastes, recentUserTexts, latestPerson, latestPersonWords, verifyFromUser, claudeMdRules, predicateFromText, lastAssistantText, isAgreement, accepts, agreesIn, bareYes, proposalIn, GENERATED_START, GENERATED_END } from './cognition/observer.mjs';
import { onFailure, onSuccess, resolveEpisode, resolveAlternative, outputFailure, storeLesson, noteRepeatedFailure, describeFailure } from './cognition/learner.mjs';
import { lastingIn, draft, handsOffTarget, swapOf, predicateOf } from './cognition/scribe.mjs';
import { checkDiff, stagedDiff, installGitHook } from './cognition/check.mjs';
import { sharingOn, setSharing, exportShared, importShared, announce } from './cognition/team.mjs';
import { noteWritten, settleWritten, changedBack } from './cognition/reverted.mjs';
import { replaceRule, replaceInRule, publishSection, publishFolderRules, isGeneratedRulesFile } from './core/instructions.mjs';
import { signature, runsCommand, exitProbe, isReadOnly, parse as parseShell } from './core/shell.mjs';
import { buildTwin, twinLine } from './core/twin.mjs';
import { userName, renamedTo, everTracked, isRepo, within, outOfTime } from './core/git.mjs';

export const REMEMBER_TOOL_RE = /^mcp__plugin_[A-Za-z0-9_-]+_engram__remember$/;
export const ENGRAM_TOOL_RE = /^mcp__plugin_[A-Za-z0-9_-]+_engram__/;
export const EXCEPTION_TOOL_RE = /^mcp__plugin_[A-Za-z0-9_-]+_engram__exception$/;
export const POLICY_TOOL_RE = /^mcp__plugin_[A-Za-z0-9_-]+_engram__policy$/;


/**
 * One-off exception asked for by Claude through the exception tool. Language-independent checks only:
 * the quote must be in the user's latest message, and the target must be exactly what the rule protects.
 * Whether those words grant an exception is Claude's reading; the quote is kept in the rule's history.
 */
export function grantException(root, sess, { id, path: p, command, quote } = {}, lastUserText, lastUserMessage = null) {
  const doc = load(root);
  const rule = doc.memories.find((m) => m.id === String(id || '') && isEffective(m) && m.enforce);
  if (!rule) return { ok: false, why: `there is no active enforced rule ${id || '(no id)'}.` };
  // What the person allowed, they allowed for the request they were making. Once that turn has ended
  // (Stop), a report or another session starting the next one cannot draw on their words again. A
  // message of theirs that is newer than the one the ended request began with is a request of its own.
  // With a request open, a journal whose latest message of theirs is still the old one says that what
  // opened the request (a scheduled prompt with no wrapper) was not theirs.
  const known = !!(sess.closedOn && lastUserMessage), newer = known && eventKey(lastUserMessage) !== sess.closedOn;
  if (!newer && (known || sess.requestOpen === false)) return { ok: false, why: 'the request those words belonged to has ended. Only words in a request the user is making now can allow an exception.' };
  // A short quote has to be words of its own ("ok" is not in "token").
  const q = normText(quote), theirs = normText(lastUserText);
  if (!q || !(q.length < 8 && /^[\p{Script=Latin}\p{Script=Cyrillic}\p{N} ]+$/u.test(q) ? ` ${theirs} `.includes(` ${q} `) : theirs.includes(q))) return { ok: false, why: 'the quote is not in the user\'s latest message. Only the user can allow an exception, in their own words.' };
  if (leavesOutNo(lastUserText, quote)) return { ok: false, why: 'in the user\'s latest message those words stand behind a "no". Quote the whole sentence that allows the exception.' };
  if (!scanValue(quote).ok) return { ok: false, why: 'the quote looks like it holds a secret; quote only the words that allow the exception.' };
  const e = rule.enforce;
  // Everything is checked before the session changes: a refused call leaves an exception the person
  // typed for this request exactly as it was.
  let target, paths = [], commands = [];
  if (e.paths?.length) {
    const rel = p ? relToRoot(root, String(p)) : null;
    if (!rel || !(matchesAny(rel, e.paths) || matchesAny(`${rel}/x`, e.paths))) return { ok: false, why: `give the exact file the user allowed, inside ${e.paths.join(', ')}.` };
    const dir = fs.statSync(path.resolve(root, rel), { throwIfNoEntry: false })?.isDirectory();
    paths = [dir ? `${rel.replace(/\/$/, '')}/` : rel];
    target = rel;
  } else if (e.kind === 'forbid_command' || e.kind === 'require_before') {
    const cmds = [...(e.commands || []), ...(e.command ? [e.command] : [])];
    if (!command || !cmds.some((c) => runsCommand(String(command), c))) return { ok: false, why: `give the exact command line the user allowed (one that runs ${cmds.map((c) => `\`${c}\``).join(', ')}).` };
    commands = [String(command)];
    target = `\`${clip(command, 80)}\``;
  } else return { ok: false, why: 'this rule has no single target an exception can name.' };
  sess.exceptionFor = [rule.id]; sess.exceptionPaths = paths; sess.exceptionCommands = commands;
  sess.exceptionGrant = eventKey(crypto.randomUUID());
  transact(root, (d) => { const m = d.memories.find((x) => x.id === rule.id); if (m) m.history.push({ rev: m.rev, at: nowIso(), change: 'exception_granted', note: clip(`"${quote}" for ${target}`, 160) }); });
  return { ok: true, rule, target };
}

// ───────────────────────── what a rule of the user's checks ─────────────────────────
/** A rule in force that is the user's own, or a written one: what it enforces is theirs to change. */
const standing = (m) => !!m && isEffective(m) && ['explicit', 'written'].includes(m.source.authority);
function setPredicate(m, e) {
  m.enforce = e;
  if (m.enforcement.level === 'none') m.enforcement.level = 'advisory';
  delete m.askFolder;
}

/** Is what this record checks protected from a tool call? A rule in force; in the turn it was written down, a check that came from the user's own words. */
const guarded = (m) => standing(m) || (!!m && isProvisional(m) && m.source.authority === 'explicit' && !!m.enforce);
const notAppliedNote = (id, o) => (o.narrows
  ? `ENGRAM: the rule to check that this call gave for [${id}] was not applied: with it [${id}] would no longer check what it checks now. A tool call can give a rule of the user's more to check, not less and not something else. What [${id}] checks, and whether it blocks, stay as they were. If the user wants it changed, record the corrected rule in their own words with supersedes:["${id}"], or they can end it with /engram:end ${id}.`
  : `ENGRAM: the rule to check that this call gave for [${id}] was not applied: it names ${o.missing.slice(0, 4).map((x) => `"${clip(x, 60)}"`).join(', ')}, which neither the rule's own words nor the user's latest message name. What [${id}] checks, and whether it blocks, stay as they were. If the user wants this, ask them to name the path or command themselves, then call again.`);

export function exceptionOp(args = {}) {
  return `Request recorded for [${args.id || '?'}]. ENGRAM now checks that the quote is in the user's latest message and that the target is what the rule protects; its note after this call says whether the exception was granted. Without a grant the rule applies as usual.`;
}

// ───────────────────────── sessions (sanitized, per session) ─────────────────────────
const sid = (s) => String(s || 'nosession').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'nosession';
const sessFile = (root, s) => path.join(storeDir(root), 'sessions', `${sid(s)}.json`);

export function loadSession(root, s) {
  return readJson(sessFile(root, s), null) || { id: sid(s), startedAt: nowIso(), injected: [], failures: [], actions: [], ran: [], seq: 0, captured: [], heldAvoid: [], heldEvents: [] };
}
export function saveSession(root, sess) {
  try { safeWriteJson(root, `sessions/${sid(sess.id)}.json`, sess); } catch (e) {
    if (!(e instanceof SecretRejected)) throw e;
    // Never persist something the firewall refused: drop the free-text parts and retry.
    sess.ran = []; sess.actions = []; sess.failures = [];
    safeWriteJson(root, `sessions/${sid(sess.id)}.json`, sess);
  }
}
function cleanupSessions(root) {
  const dir = path.join(storeDir(root), 'sessions');
  let names = []; try { names = fs.readdirSync(dir); } catch { return; }
  const cutoff = Date.now() - 3 * 864e5;
  for (const n of names) { try { const f = path.join(dir, n); if (fs.statSync(f).mtimeMs < cutoff) fs.unlinkSync(f); } catch { /* ignore */ } }
}

// ───────────────────────── metrics (counts and timings only) ─────────────────────────
export function recordMetric(root, hook, ms, extra = {}) {
  try {
    withLock(root, () => {
      const m = readJson(path.join(storeDir(root), 'metrics.json'), { hooks: {}, injectedChars: { n: 0, total: 0, max: 0 } });
      const h = m.hooks[hook] || (m.hooks[hook] = { n: 0, totalMs: 0, maxMs: 0 });
      h.n++; h.totalMs += ms; h.maxMs = Math.max(h.maxMs, ms);
      if (extra.injectedChars) { const ic = m.injectedChars; ic.n++; ic.total += extra.injectedChars; ic.max = Math.max(ic.max, extra.injectedChars); }
      if (extra.notUser) m.notUser = (m.notUser || 0) + 1;
      safeWriteJson(root, 'metrics.json', m);
    });
  } catch { /* metrics are best effort */ }
}

// ───────────────────────── CLAUDE.md (human-written instructions) ─────────────────────────
// Files Claude Code itself loads (so their rules are already in the model's context), plus
// AGENTS.md, the Codex/Cursor convention many repos use instead. Claude Code does not load an
// AGENTS.md that no CLAUDE.md imports, so ENGRAM surfaces those rules itself (inContext: false).
const CLAUDE_MD_FILES = ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'];
const AGENTS_FILES = ['AGENTS.md'];
const NESTED_SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'venv', '__pycache__']);
const MAX_RULE_FILES = 60;

/** `@path` imports in a CLAUDE.md (Claude Code's syntax), outside code spans and fences. */
function importsOf(text) {
  const out = [];
  let fence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    for (const m of line.replace(/`[^`]*`/g, '').matchAll(/(?:^|\s)@([A-Za-z0-9_.][\w./-]*\.[A-Za-z0-9]+|[A-Za-z0-9_.][\w./-]*\/)(?=$|[\s,;)])/g)) out.push(m[1]);
  }
  return out;
}

function nestedRuleFiles(root) {
  const out = [];
  const walk = (rel, depth) => {
    if (depth > 3 || out.length >= MAX_RULE_FILES) return;
    let entries = [];
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || NESTED_SKIP.has(e.name)) continue;
      const sub = rel ? `${rel}/${e.name}` : e.name;
      for (const f of ['CLAUDE.md', 'AGENTS.md']) if (fs.existsSync(path.join(root, sub, f))) out.push({ file: `${sub}/${f}`, dir: sub });
      walk(sub, depth + 1);
    }
  };
  walk('', 1);
  return out;
}

function frontMatterPaths(fm) {
  const out = [];
  let inPaths = false;
  for (const line of fm.split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      inPaths = kv[1] === 'paths';
      if (inPaths && kv[2].trim()) out.push(...kv[2].replace(/^\[|\]$/g, '').split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')));
      continue;
    }
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (inPaths && item) out.push(item[1].trim().replace(/^["']|["']$/g, ''));
  }
  return out.filter((p) => p && !p.includes('..')).slice(0, 20);
}

/** Paths and scripts a written line names (in backticks, or written out) that exist or were once committed. */
function namedFiles(root, text) {
  const out = new Set();
  const consider = (raw) => {
    const rel = raw.replace(/^\.\//, '').replace(/[),.;:]+$/, '');
    if (!rel || rel.length > 200 || rel.includes('..') || path.isAbsolute(rel) || /[*?{<>$]/.test(rel) || !/[./]/.test(rel) || /^https?:/.test(rel) || /^\d+(\.\d+)*$/.test(rel)) return;
    let ok = false;
    try { ok = fs.existsSync(path.join(root, rel)); } catch { /* not a path */ }
    if (ok || everTracked(root, rel)) out.add(rel);
  };
  for (const m of String(text).matchAll(/`([^`]+)`/g)) for (const w of m[1].split(/\s+/)) consider(w);
  for (const p of extractPaths(text)) consider(p);
  return [...out].slice(0, 4);
}

function readClaudeMd(root) {
  const out = [];
  const seen = new Set();
  const add = (file, { inContext, dir = '', depth = 0 }) => {
    const norm = path.posix.normalize(file.replace(/\\/g, '/'));
    if (seen.has(norm) || norm.startsWith('..') || out.length >= MAX_RULE_FILES) return;
    let text;
    try { const abs = path.join(root, norm); if (!fs.statSync(abs).isFile()) return; text = fs.readFileSync(abs, 'utf8').slice(0, 200000); } catch { return; }
    seen.add(norm);
    // A rules file with `paths:` front matter applies to those paths only.
    const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
    const fmPaths = fm ? frontMatterPaths(fm[1]) : [];
    if (fm) text = text.slice(0, fm.index) + fm[0].replace(/[^\r\n]/g, '') + text.slice(fm.index + fm[0].length); // keep line numbers
    out.push({ file: norm, text, inContext, scope: fmPaths.length ? fmPaths : dir ? [`${dir}/**`] : [] });
    // Follow imports up to 4 levels (Claude Code follows 5); an imported file inherits the importer's context and scope.
    if (depth < 4) for (const imp of importsOf(text)) add(path.posix.join(path.posix.dirname(norm), imp), { inContext, dir, depth: depth + 1 });
  };
  for (const f of CLAUDE_MD_FILES) add(f, { inContext: true });
  try { for (const n of fs.readdirSync(path.join(root, '.claude/rules')).sort()) if (n.endsWith('.md') && !isGeneratedRulesFile(`.claude/rules/${n}`)) add(`.claude/rules/${n}`, { inContext: true }); } catch { /* none */ }
  for (const f of AGENTS_FILES) add(f, { inContext: false });
  // Folder-level files apply to that folder only. Claude Code loads a nested CLAUDE.md when it works there; a nested AGENTS.md never.
  for (const n of nestedRuleFiles(root)) add(n.file, { inContext: n.file.endsWith('CLAUDE.md'), dir: n.dir });
  return out;
}

/** Import written rules from CLAUDE.md so repeated breaking can escalate to blocking. */
function syncWrittenRules(doc, root, files) {
  const present = new Set();
  const notes = [];
  for (const { file, text, inContext = true, scope = [] } of files) {
    for (const r of claudeMdRules(text)) {
      if (scanValue(r.text).ok === false) continue;
      const norm = normalizeStatement(r.text);
      present.add(norm);
      const existing = doc.memories.find((m) => m.source.role === 'claude_md' && normalizeStatement(m.statement) === norm);
      if (existing) {
        if (existing.source.by !== `${file}:${r.line}`) existing.source.by = `${file}:${r.line}`;
        existing.source.inContext = inContext;
        if (scope.length && !existing.scope.paths.length) existing.scope.paths = scope;
        // Records from before this check existed get it too: a line is only as good as the files it names.
        if (!existing.evidence.length && !existing.evidenceChecked) { existing.evidence = namedFiles(root, r.text).map((p) => ({ kind: 'file_exists', path: p })); existing.evidenceChecked = true; }
        continue;
      }
      // A line ENGRAM itself wrote in place of an outdated one stands for the memory that replaced it.
      const mine = doc.memories.find((m) => m.source.writtenLine === norm && m.source.role !== 'claude_md');
      if (mine) { mine.source.writtenIn = `${file}:${r.line}`; continue; }
      // The line is the written form of a memory ENGRAM already holds: either it replaced a
      // superseded CLAUDE.md line at the same place (the proposed cleanup was applied), or it
      // duplicates an active memory. Link it instead of creating a second record.
      const at = `${file}:${r.line}`;
      const replaced = doc.memories.find((m) => m.source.role === 'claude_md' && m.lifecycle.state === 'superseded' && m.source.by === at && m.supersededBy);
      const twin = (replaced && doc.memories.find((m) => m.id === replaced.supersededBy && isEffective(m)))
        || doc.memories.find((m) => isEffective(m) && m.source.role !== 'claude_md' && (normalizeStatement(m.statement) === norm || similarity(m.statement, r.text).dup));
      if (twin) { twin.source.writtenIn = at; continue; }
      const enforce = predicateFromText(r.text);
      // Paths in a folder-level file are relative to that folder.
      if (enforce?.kind === 'protect_path' && scope.length) {
        const dir = scope[0].replace(/\/\*\*$/, '');
        enforce.paths = enforce.paths.map((p) => (p.includes('/') && !p.startsWith('**') ? `${dir}/${p.replace(/^\.?\//, '')}` : p));
      }
      try {
        const rec = buildRecord({ type: enforce ? 'constraint' : 'convention', statement: r.text, enforce, by: `${file}:${r.line}`, confidence: 'high', scope: { paths: scope } }, { authority: 'written', role: 'claude_md' });
        rec.reason = `Written in ${file}`;
        rec.source.by = `${file}:${r.line}`;
        rec.source.inContext = inContext;
        // A line that names a script or file depends on it: if that file goes away or is renamed, the line is checked.
        rec.evidence = namedFiles(root, r.text).map((p) => ({ kind: 'file_exists', path: p }));
        rec.evidenceChecked = true;
        doc.memories.push(rec);
      } catch { /* not a valid statement */ }
    }
  }
  // A line deleted from CLAUDE.md retires its record (the human removed the rule).
  for (const m of doc.memories) {
    if (m.source.role === 'claude_md' && isEffective(m) && !present.has(normalizeStatement(m.statement))) {
      transition(m, 'retired', 'line removed from CLAUDE.md'); notes.push(m);
    }
  }
  return notes;
}

/** CLAUDE.md lines that repeat something superseded or expired. */
function claudeMdConflicts(doc, files) {
  const out = [];
  const dead = doc.memories.filter((m) => ['superseded', 'expired'].includes(m.lifecycle.state));
  if (!dead.length) return out;
  const liveNorms = new Set(doc.memories.filter(isEffective).flatMap((m) => [normalizeStatement(m.statement), ...(m.source.writtenLine ? [m.source.writtenLine] : [])]));
  for (const { file, text } of files) {
    let generated = false;
    text.split(/\r?\n/).forEach((line, i) => {
      if (line.includes(GENERATED_START)) generated = true;
      if (line.includes(GENERATED_END)) generated = false;
      if (generated) return;
      const t = line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim();
      if (t.length < 8 || liveNorms.has(normalizeStatement(t))) return;
      for (const m of dead) {
        const same = normalizeStatement(t) === normalizeStatement(m.statement) || similarity(t, m.statement).dup;
        if (!same) continue;
        const by = m.supersededBy && doc.memories.find((x) => x.id === m.supersededBy);
        out.push({ file, line: i + 1, text: clip(t, 120), m, by });
        break;
      }
    });
  }
  return out;
}

function conflictNotes(conflicts) {
  return conflicts.map((c) => c.by
    ? `- ${c.file}:${c.line} still says "${c.text}", but that was replaced by [${c.by.id}] "${c.by.statement}". Edit that line now so it says the new rule, keeping what still holds (do not add a second, contradicting line), and tell the user in one line.`
    : `- ${c.file}:${c.line} still says "${c.text}", which ${c.m.lifecycle.state === 'expired' ? `expired (${clip(c.m.lifecycle.reason, 80)})` : 'no longer applies'}. Propose removing it.`);
}

// ───────────────────────── ENGRAM's own edits to instruction files ─────────────────────────
const isProvisional = (m) => m.lifecycle.state === 'candidate' && !!m.provisional;
const sentence = (s) => { const t = String(s).replace(/\s+/g, ' ').trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };
/** A rule as one line of an instruction file: what, and why when a reason was given. */
// The reason is added unless the statement already carries it ("use pnpm, because the lockfile is pnpm's").
const lineFor = (m) => `${sentence(m.statement)}${m.reason && !/^(Written in|Shared by|Observed:)/.test(m.reason) && !m.statement.toLowerCase().includes(m.reason.replace(/[.\s]+$/, '').toLowerCase()) ? ` Why: ${sentence(m.reason.replace(/[.\s]+$/, ''))}` : ''}`;

/**
 * A written line that a rule the user stated has replaced is rewritten where it stands, so the
 * file stops saying the old thing (it would otherwise load again every session). The line becomes
 * the new rule in the user's words; ENGRAM never rewrites a command inside a line on a guess, so
 * further lines that still use the replaced thing are listed for Claude to edit.
 * Runs inside a transaction; returns what was changed.
 */
function applyInstructionEdits(root, doc) {
  const notes = [];
  if (doc.config.editInstructionFiles === false) return notes;
  for (const old of doc.memories) {
    if (old.source.role !== 'claude_md' || old.lifecycle.state !== 'superseded' || !old.supersededBy || old.lineEdited) continue;
    const by = doc.memories.find((x) => x.id === old.supersededBy);
    if (!by || !isEffective(by) || !canBlock(by) || by.source.role === 'claude_md') continue;
    if (by.source.writtenIn) continue; // the new rule already stands in a file: one line is enough
    const text = lineFor(by);
    const r = replaceRule(root, old.source.by, old.statement, text);
    if (!r.ok) continue;
    by.source.writtenIn = `${r.file}:${r.line}`;
    by.source.writtenLine = normalizeStatement(text);
    old.lineEdited = nowIso();
    old.history.push({ rev: old.rev, at: nowIso(), change: 'line_replaced', note: clip(`${r.file}:${r.line} now reads: ${text}`, 160) });
    doc.counters.lineEdits = (doc.counters.lineEdits || 0) + 1;
    notes.push({ file: r.file, line: r.line, old: old.statement, text, id: by.id });
  }
  return notes;
}

/** A written line names a file git says was renamed (and committed): the line follows the rename. */
function followRenames(root, doc) {
  const notes = [];
  if (doc.config.editInstructionFiles === false || !isRepo(root)) return notes;
  for (const m of doc.memories) {
    if (m.source.role !== 'claude_md' || !isEffective(m)) continue;
    for (const ev of m.evidence) {
      if (ev.kind !== 'file_exists' || fs.existsSync(path.join(root, ev.path)) || !m.statement.includes(ev.path)) continue;
      const to = renamedTo(root, ev.path);
      if (!to || !fs.existsSync(path.join(root, to))) continue;
      const r = replaceInRule(root, m.source.by, m.statement, ev.path, to);
      if (!r.ok) continue;
      const from = ev.path;
      m.statement = m.statement.split(from).join(to);
      ev.path = to;
      if (m.enforce) m.enforce = cleanEnforce(JSON.parse(JSON.stringify(m.enforce).split(from).join(to))) || m.enforce;
      m.rev++;
      m.history.push({ rev: m.rev, at: nowIso(), change: 'revised', note: clip(`${from} was renamed to ${to}; the line was updated`, 160), statement: m.statement });
      doc.counters.lineEdits = (doc.counters.lineEdits || 0) + 1;
      notes.push({ file: r.file, line: r.line, from, to, id: m.id });
    }
  }
  return notes;
}

const editNotes = (edits) => edits.map((e) => `- ${e.file}:${e.line} said "${clip(e.old, 90)}", which [${e.id}] replaced. ENGRAM rewrote that line in place; it now reads: "${clip(e.text, 140)}". The old wording may still be in your context from the start of the session: it no longer applies. Tell the user in one line that the file was updated.`);

/**
 * "Use pnpm, not npm": rules in force that still tell the reader to use the replaced tool are
 * replaced by the new one. Only for a rule confirmed as the user's words (or written in the project).
 */
function autoSupersede(doc, rec, quote) {
  if (!isEffective(rec) || !canBlock(rec)) return [];
  const sw = swapOf(rec.statement) || swapOf(quote || '');
  if (!sw || sw.use.split(/\s+/).includes(sw.not)) return [];
  const names = (s, w) => new RegExp(`(^|[^\\w-])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`, 'i').test(s);
  const out = [];
  for (const m of doc.memories) {
    if (m.id === rec.id || !isEffective(m) || m.type === 'lesson') continue;
    if (!tellsToUse(m.statement, sw.not) || names(m.statement, sw.use)) continue;
    if (m.source.authority === 'explicit' && rec.source.authority !== 'explicit') continue;
    if (supersede(doc, m, rec)) out.push(m.id);
  }
  return out;
}

/** Note on both records that they contradict each other, until the user settles it. */
function markConflicts(doc, rec) {
  const found = contradictions(doc, rec);
  for (const { m } of found) {
    rec.conflicts = [...new Set([...(rec.conflicts || []), m.id])];
    m.conflicts = [...new Set([...(m.conflicts || []), rec.id])];
  }
  return found;
}

/** Pairs of rules in force that contradict each other and that nobody settled. */
function openConflicts(doc) {
  const out = [];
  const seen = new Set();
  for (const a of doc.memories) {
    if (!isEffective(a) || !a.conflicts?.length) continue;
    for (const id of a.conflicts) {
      const b = doc.memories.find((x) => x.id === id);
      const key = [a.id, id].sort().join();
      if (!b || !isEffective(b) || seen.has(key) || (a.standsWith || []).includes(id) || (b.standsWith || []).includes(a.id)) continue;
      seen.add(key);
      out.push([a, b]);
    }
  }
  return out;
}

const conflictText = (a, b) => `[${a.id}] "${clip(a.statement, 90)}" CONTRADICTS [${b.id}] "${clip(b.statement, 90)}". Both are in force until this is settled. Ask the user which one wins, then: the first wins → remember {id:"${a.id}", supersedes:["${b.id}"]}; the second wins → retire {id:"${a.id}"}; both stand (they apply to different cases) → keep {id:"${a.id}", alongside:"${b.id}"}.`;

/**
 * Provisional records the pick selects become rules in force (or fold into one that already says
 * the same). Returns what was kept and what that changed.
 */
function keepRecords(root, pick, note) {
  const kept = [];
  let edits = [];
  if (!load(root).memories.some((m) => isProvisional(m) && pick(m))) return { kept, edits, doc: null };
  const doc = transact(root, (d) => {
    for (const rec of d.memories.filter((m) => isProvisional(m) && pick(m))) {
      const r = activate(d, rec, note);
      const superseded = [...r.superseded, ...autoSupersede(d, r.record, r.record.source.quote)];
      markConflicts(d, r.record);
      kept.push({ m: r.record, action: r.action, superseded });
    }
    edits = applyInstructionEdits(root, d);
    return d;
  });
  writeMemoryMd(root, doc);
  return { kept, edits, doc };
}

function keptNotes({ kept, edits }) {
  const out = [];
  for (const k of kept) out.push(`ENGRAM: [${k.m.id}] "${clip(k.m.statement, 110)}" is now a rule in force (written down from the user's own words${k.superseded.length ? `; it replaced ${k.superseded.join(', ')}` : ''}).`);
  if (edits.length) out.push('ENGRAM updated the project instructions to match:', ...editNotes(edits));
  return out;
}

// ───────────────────────── capture: the hook writes the rule down itself ─────────────────────────
function describeDraft(m) {
  const parts = [];
  parts.push(m.reason ? `why: ${m.reason}` : 'why: not stated');
  parts.push(`applies to: ${m.scope.paths.length ? m.scope.paths.join(', ') : 'the whole project'}`);
  if (m.expires.length) parts.push(`ends: ${m.expires.map(describeExpiry).join(' or ')}`);
  parts.push(m.enforce ? `checked: ${m.enforce.kind} ${(m.enforce.paths || m.enforce.commands || []).join(', ')}` : 'checked: no (reminder only)');
  if (m.source.saidBy || (m.source.by && m.source.by !== 'user')) parts.push(`said by: ${saidBy(m)}`);
  return `- [${m.id}] "${m.statement}" — ${parts.join(' · ')}`;
}

function askFolderText(m) {
  const a = m.provisional?.askFolder || m.askFolder;
  const cands = a?.candidates?.length ? ` Folders it could mean: ${a.candidates.join(', ')}.` : '';
  return `[${m.id}] is a hands-off rule, but the words do not settle which folder or files it covers${a?.word ? ` ("${a.word}" matches ${a.candidates?.length ? 'more than one folder' : 'no folder'})` : ''}.${cands} Ask the user once which folder or files it covers, then call remember with {id:"${m.id}", enforce:{kind:"protect_path", paths:[…]}}. Until then ENGRAM can only remind, never stop the edit.`;
}

/** Write down, as provisional records, the sentences of a prompt whose wording sets a lasting rule. */
function capture(root, sess, prompt) {
  const found = lastingIn(prompt).slice(0, 3);
  if (!found.length) return [];
  const name = userName(root);
  const made = [], again = [];
  try {
    transact(root, (d) => {
      for (const s of found) {
        const dr = draft(root, s.text, s.next);
        const quote = clip(s.text, 160);
        if (!scanValue({ c: dr.candidate, quote }).ok) { d.counters.secretRejections++; continue; }
        const norm = normalizeStatement(dr.candidate.statement);
        // Already a rule (or already written down): restating it is not a second rule. What Claude only
        // inferred is no such rule: the user's sentence is written down and takes its place at Stop.
        const known = d.memories.find((m) => (standing(m) || isProvisional(m)) && (normalizeStatement(m.statement) === norm || (similarity(m.statement, dr.candidate.statement).dup && !opposes(m.statement, dr.candidate.statement))));
        if (known) { if (standing(known) && reworded(known.statement, dr.candidate.statement)) again.push({ m: known, said: quote }); continue; }
        let rec;
        try { rec = buildRecord(dr.candidate, { authority: 'explicit', role: 'user', sessionId: sess.id }); } catch { continue; }
        rec.source.quote = quote;
        if (name && scanValue(name).ok) rec.source.saidBy = clip(name, 60);
        rec.lifecycle = { state: 'candidate', reason: 'written down from the user\'s message; in force when the turn ends unless dismissed', at: rec.createdAt };
        rec.provisional = { by: 'scribe', session: sess.id, asked: false, ...(dr.askFolder ? { askFolder: dr.askFolder } : {}) };
        rec.scope.existed = rec.scope.paths.filter((p) => scopePathExists(root, p));
        d.memories.push(rec);
        d.counters.captured = (d.counters.captured || 0) + 1;
        made.push(rec);
      }
    });
  } catch (e) { if (!(e instanceof SecretRejected)) throw e; return []; }
  // The user may be changing the rule or only repeating it: which one, only a reader can tell.
  for (const { m, said } of again) made.push(`ENGRAM: the user's sentence "${clip(said, 140)}" is close to the rule on record, [${m.id}] "${clip(m.statement, 140)}", which stays as it is. If they changed the rule, call remember with the new statement, their sentence as quote and supersedes:["${m.id}"]. If they only repeated it, do nothing.${m.enforcement.requested === 'block' ? ' It blocks now, and so will the new one as long as it checks the same; pass block:false if a reminder is enough for them.' : ''}`);
  return made;
}
/** Does one of two near-identical rules hold a word of its own that the other lacks? */
function reworded(a, b) {
  const A = new Set(contentWords(a)), B = new Set(contentWords(b));
  return [...A].some((w) => !B.has(w)) || [...B].some((w) => !A.has(w));
}

function captureNotes(made) {
  const out = ['ENGRAM wrote this down itself from the user\'s message, in their own words. It becomes a rule in force when this turn ends:', ...made.map(describeDraft)];
  out.push('Follow it now. If the user\'s words (here or earlier in the conversation) give something the record lacks (the reason, the folder, when it ends, a checkable rule), add it: call remember with the id and only the fields to add. If it was only about the task at hand, call dismiss with the id. Do not record it a second time.');
  for (const m of made.filter((x) => x.provisional.askFolder)) out.push(askFolderText(m));
  return out;
}

/** Written lines a freshly captured "use X, not Y" rule makes outdated: Claude edits them in this turn. */
function outdatedLines(doc, made) {
  const out = [];
  for (const rec of made) {
    const sw = swapOf(rec.statement);
    if (!sw || sw.use.split(/\s+/).includes(sw.not)) continue;
    for (const m of doc.memories) {
      if (m.source.role !== 'claude_md' || !isEffective(m) || !tellsToUse(m.statement, sw.not) || new RegExp(`(^|[^\\w-])${sw.use.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`, 'i').test(m.statement)) continue;
      out.push(`- ${m.source.by} says "${clip(m.statement, 110)}", which [${rec.id}] replaces (${sw.use}, not ${sw.not}). Edit that line now so it uses ${sw.use}, keeping what still holds, and tell the user in one line. If it still says ${sw.not} when the turn ends, ENGRAM replaces the first such line with the rule itself.`);
    }
  }
  return out.slice(0, 5);
}

// ───────────────────────── commands the user types, carried out by the hook ─────────────────────────
const TYPED = /^\/engram:(rules|why|end|keep|dismiss|check|share|publish|remember)\b[ \t]*([^\r\n]*)/;

/** `/engram:remember <text>`: the user asked in so many words, so the text is stored as it stands. */
function rememberTyped(root, text, sessionId) {
  const t = straight(text).trim();
  if (t.length < 6) return 'Nothing to remember: write the rule after the command, for example /engram:remember use pnpm, not npm, because of the lockfile.';
  const name = userName(root);
  const [first, ...rest] = t.split(/(?<=[.!?])\s+/);
  const dr = draft(root, first.length >= 6 ? first : t, rest.join(' '));
  let rec = null, res = null, edits = [], found = [];
  try {
    transact(root, (d) => {
      const scan = scanValue({ c: dr.candidate, quote: t });
      if (!scan.ok) throw new SecretRejected(scan.reason, scan.field);
      res = libRemember(d, dr.candidate, { authority: 'explicit', role: 'user', sessionId });
      rec = res.record;
      rec.source.quote = clip(t, 160);
      if (name && scanValue(name).ok) rec.source.saidBy = clip(name, 60);
      if (['created', 'superseded'].includes(res.action)) rec.scope.existed = rec.scope.paths.filter((p) => scopePathExists(root, p));
      if (dr.askFolder && !rec.enforce) rec.askFolder = dr.askFolder;
      res.superseded.push(...autoSupersede(d, rec, t));
      found = markConflicts(d, rec);
      edits = applyInstructionEdits(root, d);
    });
  } catch (e) {
    if (e instanceof SecretRejected) return `ENGRAM refused to store this: it looks like it holds a credential (${e.reason}). Nothing was written. Name the variable or file, never its value.`;
    if (e instanceof ValidationError) return `ENGRAM could not store this: ${e.message}`;
    throw e;
  }
  writeMemoryMd(root, load(root));
  const lines = [`${res.action === 'created' ? 'Remembered' : res.action === 'superseded' ? 'Remembered (replacing an earlier rule)' : 'Already known, confirmed'}:`, describeDraft(rec)];
  if (res.superseded.length) lines.push(`Replaced (no longer applies): ${res.superseded.join(', ')}`);
  for (const { m } of found) lines.push(conflictText(rec, m));
  if (edits.length) lines.push('The project instructions were updated to match:', ...edits.map((e) => `- ${e.file}:${e.line} now reads: "${clip(e.text, 140)}"`));
  if (rec.askFolder) lines.push(askFolderText(rec));
  return lines.join('\n');
}

function typedCommand(root, prompt, input) {
  const m = TYPED.exec(prompt);
  if (!m) return null;
  const [, cmd, arg] = m;
  const ctx = { cwd: input.cwd };
  const word = arg.trim().split(/\s+/)[0] || '';
  let text;
  switch (cmd) {
    case 'rules': text = rulesOp({ path: word || null }, ctx); break;
    case 'why': text = /^(mem|les)_[0-9a-f]{8}$/.test(word) ? explainOp({ id: word }, ctx) : word ? explainOp({ path: word }, ctx) : explainOp({}, ctx); break;
    case 'end': text = word ? retireOp({ id: word, reason: 'ended by the user' }, ctx) : 'Give the id of the rule to end (see /engram:rules).'; break;
    case 'keep': text = keepOp({ id: word }, ctx); break;
    case 'dismiss': text = dismissOp({ id: word }, ctx); break;
    case 'check': text = checkOp({}, ctx).text; break;
    case 'share': text = shareOp({ mode: word || 'status' }, ctx); break;
    case 'publish': text = publishOp({ mode: word || 'status' }, ctx); break;
    case 'remember': text = rememberTyped(root, arg, input.session_id); break;
    default: return null;
  }
  return `ENGRAM carried out /engram:${cmd} itself (in code, before this message reached you). Its output is below: show it to the user as it is and run nothing more for it${cmd === 'remember' ? ', except to add a missing field with remember {id, …} if the user\'s words give one' : ''}.\n${text}`;
}

// ───────────────────────── optional generated files ─────────────────────────
const byPriority = (cfg) => (a, b) => (effectiveLevel(b, cfg) === 'block') - (effectiveLevel(a, cfg) === 'block')
  || (b.enforcement.violations || 0) - (a.enforcement.violations || 0) || (b.usage || 0) - (a.usage || 0)
  || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
const saidBy = (m) => (m.source.by && m.source.by !== 'user' ? m.source.by : m.source.saidBy ? `${m.source.saidBy} (per git config)` : m.source.authority === 'explicit' ? 'user' : m.source.role);
const publishedLine = (m) => `- ${lineFor(m)}${m.expires.length ? ` ${sentence(m.expires.map(describeExpiry).join(', or ').replace(/^./, (c) => c.toUpperCase()))}` : ''} [${saidBy(m)}, ${decidedOnLabel(m.decidedOn) || m.createdAt.slice(0, 10)}]`;
const folderOf = (glob) => { const cut = glob.split('/').filter((seg, i, all) => !all.slice(0, i + 1).some((x) => /[*?{]/.test(x))).join('/'); return cut || glob; };

/** With publishing on: a section of CLAUDE.md and one rules file per folder, rebuilt from memory. */
function publish(root, doc) {
  const on = doc.config.publish === true;
  const live = on ? doc.memories.filter((m) => isEffective(m) && m.source.role !== 'claude_md' && !m.source.writtenIn && (canBlock(m) || (m.type === 'lesson' && m.source.authority === 'observed'))).sort(byPriority(doc.config)) : [];
  const wide = live.filter((m) => !m.scope.paths.length);
  const lines = wide.slice(0, 12).map(publishedLine);
  if (wide.length > 12) lines.push(`${wide.length - 12} more rule${wide.length - 12 > 1 ? 's are' : ' is'} kept in \`.engram/\` and still enforced. \`/engram:rules\` shows them all.`);
  const groups = new Map();
  for (const m of live.filter((x) => x.scope.paths.length)) {
    const folder = folderOf(m.scope.paths[0]);
    const g = groups.get(folder) || { folder, globs: [], lines: [] };
    g.globs.push(...m.scope.paths); g.lines.push(publishedLine(m));
    groups.set(folder, g);
  }
  const changed = [];
  const f = publishSection(root, lines); if (f) changed.push(f);
  changed.push(...publishFolderRules(root, [...groups.values()]));
  return changed;
}

/** Statements the generated section already puts in Claude's context at session start. */
function publishedStatements(files) {
  const out = new Set();
  for (const { text } of files) {
    const a = text.indexOf(GENERATED_START), b = text.indexOf(GENERATED_END);
    if (a < 0 || b < a) continue;
    for (const line of text.slice(a, b).split(/\r?\n/)) { const m = /^- (.+?)(?: Why: | \[|$)/.exec(line); if (m) out.add(normalizeStatement(m[1])); }
  }
  return out;
}

// ───────────────────────── generated human-readable view ─────────────────────────
export function writeMemoryMd(root, doc) {
  const live = doc.memories.filter(isEffective);
  const groups = {};
  for (const m of live) (groups[m.type] = groups[m.type] || []).push(m);
  const lines = [`# ENGRAM memory — ${doc.project.name}`, '', `Generated ${nowIso()} from .engram/memory.json. Do not edit: use /engram:remember, /engram:forget.`, ''];
  for (const [t, ms] of Object.entries(groups)) {
    lines.push(`## ${t.replace(/_/g, ' ')}`);
    for (const m of ms) lines.push(renderMemory(m));
    lines.push('');
  }
  const gone = doc.memories.filter((m) => !isEffective(m)).slice(-15);
  if (gone.length) {
    lines.push('## No longer applies');
    for (const m of gone) lines.push(`- [${m.id}] ~~${m.statement}~~ — ${m.lifecycle.state}: ${clip(m.lifecycle.reason, 140)}`);
  }
  try { safeWriteText(root, 'MEMORY.md', lines.join('\n') + '\n'); } catch { /* firewall refused: leave previous view */ }
  // Optional views of the same memory, both off unless the user turned them on.
  try { if (sharingOn(root)) exportShared(root, doc); } catch { /* best effort */ }
  try { if (doc.config.publish === true) publish(root, doc); } catch { /* best effort */ }
}

const INSTRUCTIONS = `How this memory works: ENGRAM records knowledge through the MCP tool "remember" (server "engram").
- When the user states, even in passing, a decision, preference, convention, constraint, temporary rule or correction that should outlive this session, call remember once, then carry on. Include: statement (one imperative line in the user's language), reason (the user's why, if given), type, subject (reuse an existing subject key for the same topic), by (who said it, if named), decidedOn (when it was decided, if stated: YYYY-MM-DD, resolving "last Monday" against today), quote (the user's exact words), aliases (3-5 search terms the user would use, including terms in other languages used in the project), scope.paths for folder-specific rules, expires for conditional rules ("until feature/x is merged" -> {kind:"branch_merged", branch:"feature/x"}; a release tag -> {kind:"tag_exists", tag}; dates -> {kind:"date", at}; an end no code can check -> {kind:"manual", text}), enforce for checkable rules (protect_path / forbid_command / forbid_content / require_before), evidence for facts tied to a file or dependency.
- When a note in your context says ENGRAM wrote a rule down itself from the user's message, do not record it again: complete it with remember {id, …only what the words did not settle}, or call dismiss {id} if it was about the task at hand. It is in force when the turn ends unless dismissed.
- If it replaces an earlier memory, pass supersedes:[id] — never leave two contradicting rules. If the user corrects you or says a rule was broken again, in any language, call remember: the same rule with violation:true, or the corrected rule with type "correction" and supersedes:[id].
- If the user explicitly allows breaking an enforced rule once (any language), call the exception tool before the action with the rule id, the exact path or command, and their words as quote.
- Do not record one-off task steps. Never put secret values in memory: name the variable or file, never its value.`;

// ───────────────────────── hook operations ─────────────────────────
export function sessionStart(input) {
  const root = projectRoot(input.cwd);
  loadKnownValues(root);
  cleanupSessions(root);
  // startup and clear begin a new working session; resume and compact continue one.
  const fresh = !['resume', 'compact'].includes(input.source);
  let files = readClaudeMd(root);
  let changes = [], retiredLines = [], conflicts = [], news = [], renames = [], edits = [], idle = [], unconfirmed = [], firstTime = false;
  const kept = [];
  const doc = transact(root, (d) => {
    firstTime = fresh && !d.welcomed;
    if (fresh) d.welcomed = true;
    retiredLines = syncWrittenRules(d, root, files);
    try { news = importShared(root, d); } catch { news = []; }
    renames = followRenames(root, d);
    if (fresh) {
      for (const rec of d.memories.filter(isProvisional)) {
        if (rec.provisional.by === 'scribe') {
          // Written down from the user's own words in an earlier session and never dismissed: kept.
          const r = activate(d, rec, 'kept: not dismissed');
          kept.push({ m: r.record, action: r.action, superseded: [...r.superseded, ...autoSupersede(d, r.record, r.record.source.quote)] });
          markConflicts(d, r.record);
        } else {
          // A likely lesson nobody confirmed: shown once more, then dropped.
          rec.provisional.starts = (rec.provisional.starts || 0) + 1;
          if (rec.provisional.starts >= 2) libForget(d, rec.id); else unconfirmed.push(rec);
        }
      }
    }
    changes = [...reconcile(d, root), ...decay(d)];
    d.lastReconcileAt = nowIso();
    edits = applyInstructionEdits(root, d);
    if (fresh) {
      // Rules that never come up: counted per working session, pointed out, never retired on a guess.
      const every = d.config.idleSessions || 20;
      for (const m of d.memories) {
        if (!isEffective(m) || m.source.role === 'claude_md' || !(m.scope.paths.length || m.trigger || m.enforce)) continue;
        const activity = (m.usage || 0) + (m.enforcement.violations || 0) + (m.enforcement.blocked || 0);
        m.idle = m.seenActivity === activity ? (m.idle || 0) + 1 : 0;
        m.seenActivity = activity;
        if (m.idle >= every && m.idle % every === 0) idle.push(m);
      }
    }
    if (renames.length || edits.length) files = readClaudeMd(root);
    conflicts = claudeMdConflicts(d, files);
    return d;
  });
  let twin = null;
  try { twin = buildTwin(root); safeWriteJson(root, 'twin.json', { builtAt: nowIso(), ...twin }); } catch { /* optional */ }
  writeMemoryMd(root, doc);
  let back = [];
  if (fresh) { try { back = changedBack(root, input.session_id); } catch { back = []; } }

  const sess = input.source === 'resume' ? loadSession(root, input.session_id) : { ...loadSession(root, input.session_id), injected: [] };
  // A session taken up again under a new id, or after its file was cleaned away: what the journal
  // already holds belongs to requests that are over.
  if (sess.requestOpen === undefined && input.transcript_path) { sess.requestOpen = false; sess.closedOn = lastSaid(input.transcript_path); }
  const budget = doc.config.contextBudgetChars || 4000;
  const published = publishedStatements(files);
  const live = doc.memories.filter((m) => isEffective(m) && !inModelContext(m) && !published.has(normalizeStatement(m.statement)));
  const global = live.filter((m) => !m.scope.paths.length && !m.scope.keywords.length && !m.trigger && m.type !== 'lesson')
    // What fits the budget first: rules that block, the user's explicit words, then the most broken, the most used, the newest.
    .sort((a, b) => (effectiveLevel(b, doc.config) === 'block') - (effectiveLevel(a, doc.config) === 'block')
      || (b.source.authority === 'explicit') - (a.source.authority === 'explicit') || byPriority(doc.config)(a, b));
  const lessons = live.filter((m) => m.type === 'lesson');
  const scoped = live.filter((m) => m.scope.paths.length || (m.scope.keywords.length && m.type !== 'lesson'));
  const out = ['## ENGRAM project memory', 'Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user\'s current instructions win.'];
  if (twin) { const tl = twinLine(twin); if (tl) out.push(`Project: ${tl}`); }
  const teamNews = announce(news);
  if (teamNews) out.push('', teamNews);
  const shown = changes.filter((c) => c.change !== 'active');
  if (shown.length || retiredLines.length || renames.length || kept.length) {
    out.push('', 'Changed since the last session:');
    for (const c of shown.slice(0, 8)) out.push(`- [${c.id}] ${c.change.toUpperCase().replace('_', ' ')}: "${clip(c.m.statement, 120)}" — ${clip(c.why || c.m.lifecycle.reason, 160)}.${c.change === 'expired' ? ' It no longer applies; do not follow it.' : c.change === 'needs_verification' ? ' Check with the user before relying on it.' : ''}`);
    for (const m of retiredLines.slice(0, 3)) out.push(`- [${m.id}] retired: the CLAUDE.md line "${clip(m.statement, 80)}" was removed.`);
    for (const r of renames.slice(0, 4)) out.push(`- [${r.id}] ${r.file}:${r.line} named \`${r.from}\`, which git shows was renamed to \`${r.to}\`. ENGRAM updated the line. Tell the user in one line.`);
    for (const k of kept.slice(0, 4)) out.push(`- [${k.m.id}] is now a rule in force (written down from the user's own words in an earlier session and not dismissed): "${clip(k.m.statement, 110)}".`);
  }
  if (edits.length) out.push('', 'ENGRAM updated the project instructions to match memory:', ...editNotes(edits).slice(0, 4));
  const shownIds = [];
  if (global.length) { const r = renderList(global, Math.floor(budget * 0.55)); out.push('', 'Project-wide:', ...r); shownIds.push(...r.ids); }
  if (lessons.length) { const r = renderList(lessons.slice(-6), Math.floor(budget * 0.2)); out.push('', 'Lessons learned (repeated before the matching command):', ...r); shownIds.push(...r.ids); }
  if (scoped.length) {
    const areas = {};
    for (const m of scoped) for (const k of (m.scope.paths.length ? m.scope.paths : m.scope.keywords.map((k) => `"${k}" tasks`))) areas[k] = (areas[k] || 0) + 1;
    out.push('', `Scoped memories, brought up only when you work there: ${Object.entries(areas).slice(0, 10).map(([k, n]) => `${k} (${n})`).join(', ')}.`);
  }
  if (conflicts.length) { out.push('', 'CLAUDE.md needs a cleanup (outdated lines):'); out.push(...conflictNotes(conflicts).slice(0, 5)); }
  const open = openConflicts(doc);
  if (open.length) out.push('', 'Rules that contradict each other and were never settled:', ...open.slice(0, 3).map(([a, b]) => `- ${conflictText(a, b)}`));
  if (unconfirmed.length) out.push('', 'Likely lessons nobody confirmed (shown this once more, then dropped):', ...unconfirmed.slice(0, 3).map((m) => `- [${m.id}] ${clip(m.statement, 160)} Keep it with keep {id}, or leave it.`));
  if (idle.length) out.push('', ...idle.slice(0, 3).map((m) => `[${m.id}] has not come up in ${m.idle} sessions: "${clip(m.statement, 90)}". If it no longer applies, the user can end it with /engram:end ${m.id}. ENGRAM never retires a stated rule on a guess.`));
  if (back.length) {
    out.push('', ...back.slice(0, 3).map((b) => `Changed back since an earlier session: ${b.gone} of the ${b.total} lines Claude wrote in \`${b.file}\` on ${b.at.slice(0, 10)} are gone or rewritten (${b.how}).`));
    if (back.length > 3) out.push(`The same goes for ${back.length - 3} more file(s).`);
    out.push('Carry on with what the user asks. At the end of your first reply, ask once, in one sentence, whether a rule is behind that change; if they name one, record it with remember. This is not brought up again.');
  }
  const enforced = doc.memories.filter((m) => isEffective(m) && m.enforce && effectiveLevel(m, doc.config) === 'block');
  if (enforced.length) out.push('', `Enforced (actions breaking these are blocked): ${enforced.map((m) => `[${m.id}] ${clip(m.statement, 70)}`).join('; ')}`);
  out.push('', INSTRUCTIONS);
  sess.injected = [...new Set([...(sess.injected || []), ...shownIds])];
  saveSession(root, sess);
  // What the person at the keyboard is told directly (not through Claude).
  const say = [];
  if (firstTime) {
    const read = [...new Set(files.map((f) => f.file))].slice(0, 3);
    const tracked = doc.memories.filter((m) => m.source.role === 'claude_md' && isEffective(m)).length;
    say.push(`ENGRAM is on for this project.${read.length ? ` It read ${read.join(', ')} and tracks ${tracked} of their instruction lines; the files were not changed.` : ''} Say a rule in passing and it is kept with who said it, when and why, and checked by hooks. /engram:rules lists what it holds; /engram:remember <text> adds one.`);
  }
  if (teamNews) say.push(`ENGRAM: ${teamNews}`);
  if (edits.length || renames.length) say.push(`ENGRAM updated ${[...new Set([...edits, ...renames].map((e) => e.file))].join(', ')} to match the project's rules (${edits.length + renames.length} line${edits.length + renames.length > 1 ? 's' : ''}); see git diff.`);
  if (back.length) say.push(`ENGRAM noticed that lines Claude wrote in ${back.slice(0, 3).map((b) => `\`${b.file}\``).join(', ')} were changed back since an earlier session. Claude will ask once whether a rule is behind it.`);
  return { root, context: out.join('\n'), ...(say.length ? { userMessage: say.join('\n') } : {}) };
}

function maybeReconcile(root) {
  const doc = load(root);
  if (doc.lastReconcileAt && Date.now() - new Date(doc.lastReconcileAt).getTime() < 120000) return { doc, changes: [] };
  let changes = [];
  const d = transact(root, (x) => { changes = reconcile(x, root); x.lastReconcileAt = nowIso(); return x; });
  if (changes.length) writeMemoryMd(root, d);
  return { doc: d, changes };
}

function markUsed(root, ids) {
  if (!ids.length) return;
  try { transact(root, (d) => { for (const m of d.memories) if (ids.includes(m.id)) { m.usage++; m.lastUsedAt = nowIso(); } }); } catch { /* best effort */ }
}

/** Enforced rules whose id, path or command this prompt names (no wording involved). */
function namedRules(doc, prompt) {
  const p = prompt.replace(/\\/g, '/');
  const mentioned = extractPaths(p);
  return doc.memories.filter((m) => isEffective(m) && m.enforce).filter((m) => {
    const e = m.enforce;
    if (p.includes(m.id)) return true;
    if (e.paths?.length) {
      if (mentioned.some((x) => matchesAny(x, e.paths) || matchesAny(`${x.replace(/\/$/, '')}/x`, e.paths))) return true;
      if (e.paths.some((g) => { const base = g.replace(/\/?\*.*$/, '').replace(/\/$/, ''); return base.length > 2 && p.includes(base); })) return true;
    }
    const cmds = [...(e.commands || []), ...(e.command ? [e.command] : [])];
    return cmds.some((c) => c && p.toLowerCase().includes(c.toLowerCase()));
  }).map((m) => m.id);
}

export function userPrompt(input) {
  const root = projectRoot(input.cwd);
  // Claude Code runs this hook for messages nobody typed, too: a background task's report, a
  // subagent's hand-back, another session's message. Only the person's words are read from here on.
  // A message with none of them is left alone altogether: nothing in it is recorded or acted on (a
  // counter of such messages is all that moves), and what
  // the person set in their own turn (a one-off exception, a rule waiting to be kept or dismissed)
  // stays exactly as it was.
  const raw = String(input.prompt || '');
  const prompt = humanWords(raw, input);
  if (raw.trim() && !prompt.trim()) return { root, notUser: true };
  loadKnownValues(root);
  let { doc, changes } = maybeReconcile(root);
  const sess = loadSession(root, input.session_id);
  // What the person typed, without what they pasted: a complaint or a "yes" inside a pasted log is not theirs.
  const typedWords = withoutPastes(prompt);
  const cls = classifyPrompt(typedWords);
  // What the hook wrote down in an earlier turn and nobody dismissed is kept as written.
  const leftover = keepRecords(root, (m) => m.provisional.by === 'scribe', 'kept: not dismissed');
  if (leftover.doc) doc = leftover.doc;
  const pendingNotes = [...(sess.pendingNotes || []), ...keptNotes(leftover)];
  sess.pendingNotes = [];
  sess.captured = [];
  sess.acceptedProposal = null;
  // A message of the person's opens a request. It stays open until the turn ends (Stop).
  sess.requestOpen = true;
  const typed = typedCommand(root, prompt, input);
  if (typed) {
    sess.flagged = false; sess.strongDecision = false; sess.rememberedThisTurn = true;
    // Their next message ends an exception they did not use, whatever that message is.
    sess.exceptionFor = []; sess.exceptionPaths = []; sess.exceptionCommands = []; sess.exceptionGrant = null;
    saveSession(root, sess);
    return { root, context: [...pendingNotes, typed].join('\n') };
  }
  sess.flagged = cls.decision || cls.correction;
  sess.strongDecision = !!(cls.strong || cls.correction);
  // A one-off exception the user grants in this request ("just this once, edit src/pricing/x")
  // is not a violation. It names the rule's target; it ends with the turn, or with the next prompt.
  const directive = /^\[engram:once (mem_[a-f0-9]{8})(?: ([^\r\n\]]+))?\][ \t]*(?:\r?\n|$)/.exec(prompt);
  const exactPath = directive?.[2] ? relToRoot(root, directive[2]) : null;
  const rule = directive && doc.memories.find((m) => m.id === directive[1] && isEffective(m) && m.enforce);
  // No phrase list decides whether the user granted an exception: the user types the directive, or
  // Claude (the language layer) calls the exception tool, whose quote must be in this very message.
  sess.exceptionFor = directive && rule && (!rule.enforce.paths?.length || exactPath && matchesAny(exactPath, rule.enforce.paths)) ? [rule.id] : [];
  sess.exceptionPaths = sess.exceptionFor.length && exactPath ? [exactPath] : [];
  sess.exceptionCommands = [];
  sess.exceptionGrant = sess.exceptionFor.length ? eventKey(crypto.randomUUID()) : null;
  const named = directive ? [] : namedRules(doc, prompt);
  sess.rememberedThisTurn = false;
  sess.stopNudged = false;
  const out = [...pendingNotes];
  for (const c of changes.filter((x) => x.change !== 'active')) out.push(`ENGRAM: [${c.id}] is now ${c.change.replace('_', ' ')} — "${clip(c.m.statement, 100)}" (${clip(c.why, 120)}).`);
  // "I told you not to touch billing again": the rule meant is counted as broken, in code.
  let corrected = null;
  if (cls.correction) {
    const meant = ruleMeant(doc, typedWords);
    if (meant) {
      let n = 0, blocks = false;
      doc = transact(root, (d) => {
        const m = d.memories.find((x) => x.id === meant.id);
        if (!m) return d;
        m.enforcement.violations++; m.enforcement.lastViolationAt = nowIso();
        m.history.push({ rev: m.rev, at: nowIso(), change: 'violation', note: 'the user said it was broken again' });
        if (m.enforce && canBlock(m)) { m.enforcement.requested = 'block'; m.enforcement.level = 'block'; blocks = true; }
        n = m.enforcement.violations;
        return d;
      });
      corrected = `ENGRAM counted this as [${meant.id}] "${clip(meant.statement, 100)}" being broken again (${n}x).${blocks ? ' From now on an action that breaks it is blocked.' : meant.enforce ? ' It was never confirmed as the user\'s words, so it still only reminds.' : ' It has no checkable rule, so ENGRAM can only remind: if the user names the path or command, add one with the policy tool.'} Do not record it again; if the user meant a different rule, record that one.`;
      sess.rememberedThisTurn = true;
    }
  }
  // A sentence whose wording sets a lasting rule is written down here, in code, before Claude acts.
  const captured = corrected || directive ? [] : capture(root, sess, prompt);
  const made = captured.filter((m) => typeof m !== 'string'), again = captured.filter((m) => typeof m === 'string');
  sess.captured = made.map((m) => m.id);
  // "Yes, do that" after Claude proposed a lasting rule: the agreement is the decision.
  let proposal = null;
  if (!made.length && !corrected && accepts(typedWords)) {
    proposal = proposalIn(lastAssistantText(input.transcript_path));
    if (proposal && scanValue(proposal).ok) { sess.flagged = true; sess.strongDecision = true; sess.acceptedProposal = clip(proposal, 200); } else proposal = null;
  }
  // Precision over recall: a floor, and nothing far below the best match. A weak hit is shown once
  // but does not count as "shown" for the session, so it can come back when a request really is about it.
  const STRONG = 3;
  const weakSeen = new Set(sess.weakShown || []);
  let hits = rank(doc, buildQuery({ text: prompt }), { exclude: new Set(sess.injected || []), limit: 8, minScore: 1.3 });
  const top = hits[0]?.score || 0;
  hits = hits.filter((h) => h.score >= top * 0.45 && (h.score >= STRONG || !weakSeen.has(h.m.id))).slice(0, 4);
  let shownIds = [];
  if (hits.length) {
    out.push('ENGRAM memories relevant to this request:');
    const r = renderList(hits, Math.floor((doc.config.contextBudgetChars || 4000) * 0.5));
    out.push(...r);
    shownIds = r.ids;
    const strongIds = hits.filter((h) => h.score >= STRONG && r.ids.includes(h.m.id)).map((h) => h.m.id);
    sess.injected = [...new Set([...(sess.injected || []), ...strongIds])];
    sess.weakShown = [...new Set([...(sess.weakShown || []), ...r.ids.filter((id) => !strongIds.includes(id))])].slice(-50);
  }
  if (!hits.length && /\p{L}/u.test(prompt) && doc.memories.some(isEffective)) {
    out.push('ENGRAM: no memory matched automatically. If project rules or decisions may apply, call the engram recall tool using paths, command names, or search terms in the languages used in project memory.');
  }
  if (named.length) out.push(`ENGRAM: this request names what enforced rule(s) ${named.map((id) => `[${id}]`).join(', ')} protect. If, in this message and in any language, the user explicitly allows breaking one of them once, call the engram exception tool BEFORE the action with {id, path or command (the exact target), quote (the user's exact words that allow it)}. If they did not, follow the rule.`);
  out.push(...again);
  if (corrected) out.push(corrected);
  else if (cls.correction) out.push('ENGRAM: the user may be correcting a repeated mistake. If it restates an existing rule, call remember with that rule and violation:true (repeated violations make ENGRAM block the action next time). If it is a new rule, record it.');
  else if (made.length) out.push(...captureNotes(made), ...outdatedLines(doc, made));
  else if (proposal) out.push(`ENGRAM: the user just agreed to what you put to them ("${clip(proposal, 180)}"). If that settles a lasting rule or decision for this project, record it now with remember: statement = what was agreed (in the words of your proposal), quote = the user's reply, source "user". If it only concerned the task at hand, ignore this.`);
  else if (cls.decision) out.push('ENGRAM: this message may set a lasting decision, rule or preference. If so, record it with the remember tool (reason, scope, end condition, quote) before or while doing the task; if it is a one-off instruction, ignore this.');
  saveSession(root, sess);
  markUsed(root, shownIds);
  return { root, context: out.join('\n') };
}

// Real tool-use ids ("toolu_01…") are long random strings the firewall rightly treats as
// token-like, so only a short hash of the id is kept to recognise a repeated delivery.
const eventKey = (id) => `v:${crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 12)}`;

const FILE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

/**
 * The string values of a few keys at the top level of a JSON object, and of its "tool_input" object,
 * read from a text that may be cut off anywhere. Keys are taken where they stand as keys: text inside
 * a string value, or a key of the same name deeper down, is never one of them.
 */
function headFields(text, wanted) {
  const top = {}, input = {};
  const stack = [];
  const n = text.length;
  let i = 0, key = null, expectKey = false, inInput = false;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (j >= n) break; // the string was cut: nothing after it is known
      const isKey = expectKey;
      const keep = isKey || (key != null && wanted.includes(key) && (stack.length === 1 || (stack.length === 2 && inInput)));
      let value = null;
      if (keep) { try { value = JSON.parse(text.slice(i, j + 1)); } catch { value = null; } }
      i = j + 1;
      if (isKey) { key = value; expectKey = false; continue; }
      if (keep && typeof value === 'string') { const into = stack.length === 1 ? top : input; if (!(key in into)) into[key] = value; }
      key = null;
      continue;
    }
    if (c === '{') { inInput = inInput || (stack.length === 1 && key === 'tool_input'); stack.push('o'); expectKey = true; key = null; }
    else if (c === '[') { stack.push('a'); key = null; }
    else if (c === '}' || c === ']') { stack.pop(); if (stack.length <= 1) inInput = false; key = null; }
    else if (c === ',') { expectKey = stack[stack.length - 1] === 'o'; key = null; }
    i++;
  }
  return { top, input };
}

const TOO_LARGE = 'ENGRAM blocked this action before it ran: the call is too large for ENGRAM to check (over 2 MB of input, or thousands of places in one command), and this project has rules that block. Do it in smaller parts, so each part can be checked.';
/**
 * A PreToolUse input that was cut at the size limit, so it is not valid JSON and cannot be read.
 * Until 1.1.2 such a call went through unchecked: 2 MB of content was a way past a blocking rule.
 * What stands in front of the cut is still known (where, which tool, which file), so a file tool is
 * judged on its path. Where a blocking rule would need the part that was cut (what the content
 * holds, what a command does, which file it is), the call is refused: it cannot be shown to be allowed.
 */
export function preToolOversized(head) {
  const { top, input } = headFields(String(head || ''), ['cwd', 'session_id', 'tool_name', 'file_path', 'notebook_path']);
  const tool = top.tool_name || null;
  if (tool && ENGRAM_TOOL_RE.test(tool)) return { root: null };
  const cwd = top.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const root = projectRoot(cwd);
  const doc = load(root);
  const blocking = doc.memories.filter((m) => isEffective(m) && m.enforce && effectiveLevel(m, doc.config) === 'block');
  const tooLarge = blocking.length ? { root, deny: TOO_LARGE } : { root };
  if (!tool || tool === 'Bash') return tooLarge;
  if (!FILE_TOOLS.includes(tool)) {
    // Read, Grep, Glob: what they reach is in the pattern as well as in the path.
    return blocking.some((m) => m.enforce.kind === 'protect_path' && ['read', 'any'].includes(m.enforce.mode)) ? tooLarge : { root };
  }
  const file = input.file_path || input.notebook_path;
  if (!file) return tooLarge;
  // A rule about what a file may hold cannot be checked without the content. Asked first: a call that
  // is refused as too large must not use up an exception the person allowed for the file.
  const rel = relToRoot(root, file);
  if (blocking.some((m) => m.enforce.kind === 'forbid_content' && (!m.enforce.paths?.length || !rel || matchesAny(rel, m.enforce.paths)))) return tooLarge;
  // The path is known, so rules about the path hold as for any other call, reminders and their count included.
  return preTool({ cwd, session_id: top.session_id || undefined, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: file, notebook_path: file, content: '', old_string: '', new_string: '' } });
}

// Hold: context a PreToolUse hook adds reaches Claude with the tool's result, which is too late
// for the first write in a folder with rules of its own, or the first run of a command a lesson
// is about. So that first call is stopped once, with what applies as the reason; the retry passes.
function holdOnce(root, doc, sess, { tool, a, hits, triggered, avoids, event, notes }) {
  const changes = FILE_TOOLS.includes(tool) || (a.kind === 'bash' && a.command && !isReadOnly(a.command));
  if (changes && doc.config.holdFirstWrite !== false) {
    const seen = new Set(sess.injected || []);
    const applies = (m) => m.scope.paths.length && a.paths.some((p) => matchesAny(p, m.scope.paths));
    const items = [];
    for (const h of hits) {
      // A lesson about one failing form is held only for that form (below), not for the form that works.
      if (triggered.has(h.m.id)) { if (h.m.enforce?.kind !== 'avoid_command' && !(sess.heldLessons || []).includes(h.m.id)) items.push({ kind: 'lesson', m: h.m }); } else if (applies(h.m) && !seen.has(h.m.id)) items.push({ kind: 'rule', m: h.m });
    }
    // A new file: Claude Code loads the folder's own rules files only after the write.
    const creates = FILE_TOOLS.includes(tool) && a.paths.some((p) => !fs.existsSync(path.join(root, p)));
    if (creates) for (const m of doc.memories) if (isEffective(m) && m.source.role === 'claude_md' && applies(m) && !seen.has(m.id) && items.length < 8) items.push({ kind: 'rule', m });
    for (const x of avoids || []) if (![...(sess.heldAvoid || []), ...(sess.heldLessons || [])].includes(x.m.id) && !items.some((i) => i.m.id === x.m.id)) items.push({ kind: 'avoid', m: x.m, why: x.why });
    if (items.length) {
      const text = [holdMessage(items, a, (m) => renderMemory(m)), ...notes].join('\n');
      const ids = items.map((i) => i.m.id);
      sess.injected = [...new Set([...(sess.injected || []), ...items.filter((i) => i.kind === 'rule').map((i) => i.m.id)])];
      sess.heldLessons = [...new Set([...(sess.heldLessons || []), ...items.filter((i) => i.kind === 'lesson').map((i) => i.m.id)])];
      sess.heldAvoid = [...new Set([...(sess.heldAvoid || []), ...items.filter((i) => i.kind === 'avoid').map((i) => i.m.id)])];
      if (event && scanValue(text).ok) sess.heldEvents = [...(sess.heldEvents || []), { key: eventKey(event), text }].slice(-3);
      saveSession(root, sess);
      markUsed(root, ids);
      try { transact(root, (d) => { d.counters.holds = (d.counters.holds || 0) + 1; }); } catch { /* a counter only */ }
      return { root, deny: text, hold: true };
    }
  }
  return null;
}

export function preTool(input) {
  const root = projectRoot(input.cwd);
  const tool = input.tool_name;
  if (ENGRAM_TOOL_RE.test(tool || '')) return { root };
  loadKnownValues(root);
  let doc = load(root);
  const sess = loadSession(root, input.session_id);
  // The same tool call delivered twice is judged once (its violation was already counted).
  if (input.tool_use_id && doc.seenEvents.includes(eventKey(input.tool_use_id))) return { root };
  // ...and a call that was held is still held when the same delivery arrives again.
  const held = (sess.heldEvents || []).find((h) => input.tool_use_id && h.key === eventKey(input.tool_use_id));
  if (held) return { root, deny: held.text, hold: true };
  let res = evaluate(doc, root, tool, input.tool_input || {}, sess);
  const out = { root };
  const a = res.action;
  const episode = { tool, paths: a.paths.slice(0, 3), sig: a.command ? signature(a.command) : null, at: nowIso() };
  if (scanValue(episode).ok === false) { episode.sig = null; }
  // The rules among these that the user allowed to be broken once, by this very call.
  const grant = sess.exceptionGrant;
  const sessionKey = grant && eventKey(`exception-session:${sess.id}`);
  const targets = sess.exceptionPaths || [];
  const cmdTargets = sess.exceptionCommands || [];
  const sameCmd = (x, y) => String(x || '').trim().replace(/\s+/g, ' ') === String(y || '').trim().replace(/\s+/g, ' ');
  const allowedOnce = ({ denies, warns }) => {
    const exc = new Set(grant && doc.consumedExceptions?.[sessionKey] !== grant ? sess.exceptionFor : []);
    for (const { m } of [...denies, ...warns]) {
      if (!exc.has(m.id)) continue;
      // A command exception covers exactly that command line.
      if (cmdTargets.length) { if (!a.command || !cmdTargets.some((c) => sameCmd(c, a.command))) exc.delete(m.id); continue; }
      if (!m.enforce.paths?.length) continue;
      if (!targets.length) { exc.delete(m.id); continue; }
      const mode = m.enforce.mode || 'write';
      const actualPaths = m.enforce.kind === 'protect_path'
        ? [...(mode === 'read' ? [] : a.paths), ...(mode === 'write' ? [] : a.readPaths)]
        : a.paths;
      const affected = actualPaths.filter((p) => matchesAny(p, m.enforce.paths) || matchesAny(`${p}/x`, m.enforce.paths));
      if (!affected.length || !affected.every((p) => targets.some((t) => t === p || t.endsWith('/') && (`${p}/` === t || p.startsWith(t))))) {
        exc.delete(m.id);
      }
    }
    return exc;
  };
  // A rule must stop applying the moment its end condition is met: it is checked again before a
  // deny, and before a reminder too (a reminder counts the action as breaking the rule).
  // Conditions that ask git take several processes each, and a hook that runs out of time blocks
  // nothing. So every one is asked once, for rules that block for four seconds in all, for rules that
  // only remind no more than three of them within two; what could not be asked still counts as in
  // force. Only the rules that wait for a condition just found met end here: everything else is
  // looked at when the next request or session starts. A call that is denied anyway does not wait
  // for the reminders.
  const ended = [];
  for (const remind of [false, true]) {
    if (remind && res.denies.length) { const exc = allowedOnce(res); if (res.denies.some((x) => !exc.has(x.m.id))) break; }
    const rules = remind ? res.warns : res.denies, met = [], seen = new Set(), ctx = {};
    if (!rules.some(({ m }) => m.expires.length)) continue;
    let left = 3;
    within(remind ? 2000 : 4000, () => {
      for (const { m } of rules) for (const e of m.expires) {
        const key = JSON.stringify(e), git = ['branch_merged', 'tag_exists'].includes(e.kind);
        if (seen.has(key) || (git && (outOfTime() || (remind && left-- <= 0)))) continue;
        seen.add(key);
        const r = checkExpiry(root, e, ctx);
        if (r.state === 'met') met.push({ e, evidence: r.evidence });
      }
    });
    if (!met.length) continue;
    doc = transact(root, (d) => { ended.push(...expireFor(d, met)); return d; });
    writeMemoryMd(root, doc);
    res = evaluate(doc, root, tool, input.tool_input || {}, sess);
  }
  const endedNotes = ended.slice(0, 5).map((c) => `ENGRAM: [${c.id}] is now expired — "${clip(c.m.statement, 100)}" (${clip(c.why, 120)}). It no longer applies.`);
  const exc = allowedOnce(res);
  // More places in one command than can be looked up in time (thousands of `cd`): what else it writes to
  // is not known, so an exception for one place does not let it through, and is not used up by it.
  if (a.unread && res.denies.every((x) => exc.has(x.m.id)) && doc.memories.some((m) => isEffective(m) && m.enforce?.kind === 'protect_path' && effectiveLevel(m, doc.config) === 'block')) return { root, deny: [TOO_LARGE, ...endedNotes].join('\n') };
  const excused = [...res.denies, ...res.warns].filter((x) => exc.has(x.m.id));
  const excuseNote = [];
  const whole = res;
  const covered = excused.length > 0 && res.denies.every((x) => exc.has(x.m.id));
  if (covered) {
    const warns = res.warns.filter((x) => !exc.has(x.m.id));
    res = { ...res, denies: [], warns, decision: warns.length ? 'warn' : 'allow' };
  }
  // Context for this exact moment: rules scoped to the target file, lessons for this command.
  // A lesson for this exact command is repeated right before it runs, even if it was shown at session start.
  const triggered = new Set(doc.memories.filter((m) => m.trigger && a.command && runsCommand(a.command, m.trigger.command)).map((m) => m.id));
  // A read-only command cannot break a rule that only protects writes: `ls -la config` gets no
  // reminder about "never edit config/prices.json".
  const writeOnly = a.kind === 'bash' && a.command && isReadOnly(a.command)
    ? doc.memories.filter((m) => m.enforce?.kind === 'protect_path' && !m.enforce.mode).map((m) => m.id) : [];
  const hits = res.decision === 'deny' ? [] : rank(doc, buildQuery({ paths: a.paths, tool, command: a.command }), {
    exclude: new Set([...(sess.injected || []).filter((id) => !triggered.has(id)), ...res.warns.map((w) => w.m.id), ...writeOnly]), limit: 4, minScore: 3,
  });
  // A held call has not been made, so it is held before the exception for it is used up.
  const hold = res.decision === 'allow' && holdOnce(root, doc, sess, { tool, a, hits, triggered, avoids: res.avoids, event: input.tool_use_id, notes: endedNotes });
  if (hold) return hold;
  // The grant is used up under the store lock, so parallel tool calls cannot share it.
  if (covered && !transact(root, (d) => {
    const event = input.tool_use_id && eventKey(input.tool_use_id);
    if (event && d.seenEvents.includes(event)) return true;
    if (d.consumedExceptions?.[sessionKey] === grant || loadSession(root, input.session_id).exceptionGrant !== grant) return false;
    d.consumedExceptions ??= {};
    d.consumedExceptions[sessionKey] = grant;
    if (event) d.seenEvents.push(event);
    for (const m of d.memories) if (excused.some((x) => x.m.id === m.id)) {
      m.history.push({ rev: m.rev, at: nowIso(), change: 'exception', note: `user allowed it once: ${tool} ${episode.paths[0] || episode.sig || ''}`.trim() });
    }
    return true;
  })) res = whole; // a call made at the same time has used it
  else if (covered) {
    excuseNote.push(`ENGRAM: the user explicitly allowed an exception for this action, so it is not counted as breaking ${excused.map((x) => `[${x.m.id}] "${clip(x.m.statement, 80)}"`).join(', ')}. The rule applies to subsequent actions.`);
  }
  if (res.decision === 'deny') {
    out.deny = [denyMessage(res.denies), ...endedNotes].join('\n');
    const ids = res.denies.map((x) => x.m.id);
    transact(root, (d) => {
      d.counters.blockedActions++;
      for (const m of d.memories) if (ids.includes(m.id)) {
        m.enforcement.level = 'block';
        m.enforcement.blocked = (m.enforcement.blocked || 0) + 1;
        m.episodes = [...(m.episodes || []), { ...episode, outcome: 'blocked' }].slice(-5);
        m.lastUsedAt = nowIso(); m.usage++;
      }
      d.lastBlock = { ids, at: nowIso(), tool, paths: episode.paths, sig: episode.sig };
    });
    return out;
  }
  const ctx = [...excuseNote, ...endedNotes];
  if (res.warns.length) {
    ctx.push(warnMessage(res.warns));
    const ids = res.warns.map((x) => x.m.id);
    const evKey = eventKey(input.tool_use_id || `${tool}:${episode.paths.join(',')}:${episode.sig}:${Date.now()}`);
    transact(root, (d) => {
      // The same tool call is counted once. An exception used up just now, for another rule, has noted this call already.
      if (!excuseNote.length) { if (d.seenEvents.includes(evKey)) return; d.seenEvents.push(evKey); }
      d.counters.warnings++;
      for (const m of d.memories) if (ids.includes(m.id)) {
        m.enforcement.violations++;
        m.enforcement.lastViolationAt = nowIso();
        m.enforcement.level = effectiveLevel(m, d.config) === 'block' ? 'warning' : 'advisory';
        m.episodes = [...(m.episodes || []), { ...episode, outcome: 'warned' }].slice(-5);
        m.history.push({ rev: m.rev, at: nowIso(), change: 'violation', note: `${tool} ${episode.paths[0] || episode.sig || ''}`.trim() });
      }
    });
  }
  if (hits.length) {
    ctx.push(`ENGRAM — applies to this ${a.kind === 'bash' ? 'command' : 'file'}:`);
    const r = renderList(hits, 1800);
    ctx.push(...r);
    sess.injected = [...new Set([...(sess.injected || []), ...r.ids])];
    saveSession(root, sess);
    markUsed(root, r.ids);
  }
  if (ctx.length) out.context = ctx.join('\n');
  return out;
}

function responseFailed(resp) {
  if (typeof resp === 'string') return /^(Exit code [1-9]|Error)/.test(resp) ? resp : null;
  if (resp && typeof resp === 'object') {
    const code = resp.exitCode ?? resp.exit_code ?? resp.returnCode;
    if (typeof code === 'number' && code !== 0) return `${resp.stderr || ''}\n${resp.stdout || ''}`;
  }
  return null;
}

export function postTool(input) {
  const root = projectRoot(input.cwd);
  const tool = input.tool_name || '';
  loadKnownValues(root);
  const sess = loadSession(root, input.session_id);
  const out = { root };
  if (EXCEPTION_TOOL_RE.test(tool)) {
    const latest = latestPerson(input.transcript_path);
    const g = grantException(root, sess, input.tool_input || {}, latest?.words || '', latest?.which || null);
    saveSession(root, sess);
    out.context = g.ok
      ? `ENGRAM: exception granted for the next matching action only: [${g.rule.id}] "${clip(g.rule.statement, 80)}" on ${g.target}. The rule applies again after that action, and the exception is logged in the rule's history.`
      : `ENGRAM: no exception granted — ${g.why} Follow the rule, or ask the user.`;
    return out;
  }
  if (POLICY_TOOL_RE.test(tool)) {
    // The policy tool left a predicate the rule's own words do not name unapplied (policyOp). The
    // journal is readable here: it is applied if the person's latest message names it.
    const ti = input.tool_input || {};
    const want = ti.kind ? cleanEnforce(ti) : null;
    const m = want && load(root).memories.find((x) => x.id === String(ti.id || ''));
    if (!guarded(m) || sameEnforce(m.enforce, want)) return out;
    const against = objection(m, want, [latestPersonWords(input.transcript_path)]);
    out.context = against ? notAppliedNote(m.id, against)
      : `ENGRAM: the user's latest message names it, so the change was made. ${policyOp(ti, { cwd: input.cwd, userNamed: true })}`;
    return out;
  }
  if (REMEMBER_TOOL_RE.test(tool)) {
    const ids = [...new Set((JSON.stringify(input.tool_response || '').match(/\b(?:mem|les)_[0-9a-f]{8}\b/g) || []))];
    sess.rememberedThisTurn = true;
    saveSession(root, sess);
    if (!ids.length) return out;
    const ti = input.tool_input || {};
    if (ti.source === 'claude') return out;
    const before = load(root).memories.find((m) => m.id === ids[0]);
    // A rule that already stood as the user's (or a written one) before this call spoke of it.
    const stood = standing(before);
    const byId = !!ti.id && !!before;
    // The call landed on a record that was there already (the librarian merged it in).
    const merged = !ti.id && !!before && before.history.length > 1 && before.history[before.history.length - 1].change === 'confirmed';
    // A record the hook wrote down from the user's prompt and Claude only completed, with its id or
    // without (then the call's words led to it): its provenance is already settled.
    const completed = (byId || (stood && !merged)) && before.source.authority === 'explicit' && !!before.source.quote;
    const inItsWords = completed && !byId && !!ti.quote && (holdsQuote(before.source.quote, ti.quote) || holdsQuote(ti.quote, before.source.quote.replace(/…$/, '')));
    const broken = stood && byId && !!ti.violation && before.history.length > 1;
    // "Yes, do that" answers what Claude said right before it, not what Claude proposed later.
    const times = [], texts = completed && !broken ? [] : recentUserTexts(input.transcript_path, 12, times);
    let v = completed ? { verified: true, quote: before.source.quote }
      : verifyFromUser(texts, ti.quote, ti.statement || before?.statement, isAgreement(ti.quote) ? lastAssistantText(input.transcript_path, { beforeQuote: ti.quote }) : '');
    // A rule that stands needs no proof that it is the user's. What a restatement brings along (an end
    // date, a break, another rule it replaces) needs words of theirs that are news: not the words the
    // rule already rests on or the rest of that same message, said long ago, and not the mere fact that
    // they once said the rule.
    let restated = false;
    const latest = latestPersonWords(input.transcript_path);
    // Newest first: is the newest message of theirs with these words older than the one with the rule's, or the same?
    // A yes stands at the head of a message ("Yes, and tidy the header too"), and is looked for the way it was
    // checked. One that answered no proposal proves nothing by itself: there their words held the rule.
    const holds = (t, quote) => holdsQuote(t, quote) || (!!v.accepted && isAgreement(quote) && agreesIn(t, quote, ti.statement));
    const place = (quote) => texts.findIndex((t) => (bareYes(quote) && !v.accepted ? verifyFromUser([t], null, ti.statement).verified : holds(t, quote)));
    const old = (quote, m, replacing = false) => {
      const base = m.source.quote;
      if (holds(latest, quote)) return false;
      // Every "yes, do that" reads alike, so which one a rule rests on cannot be told: the oldest of them counts,
      // of those said before the rule was recorded. The same words said again later are news.
      if (bareYes(base)) {
        if (!replacing && holdsQuote(base, quote)) return true;
        const at = place(quote), rule = texts.findLastIndex((t, i) => agreesIn(t, base, '') && !(times[i] > Date.parse(m.createdAt)));
        return at >= 0 && rule >= 0 && at >= rule;
      }
      if (base && holdsQuote(base, quote)) return true;
      const at = place(quote), rule = base ? place(base) : texts.findIndex((t) => verifyFromUser([t], null, m.statement).verified);
      // "I said never edit X: from today that goes for Y too" repeats the rule of an earlier message and changes it.
      const again = base && at === rule && texts.slice(rule + 1).some((t) => holdsQuote(t, base));
      return at >= 0 && rule >= 0 && (base && !again ? at >= rule : at > rule);
    };
    const theirs = (m) => ['explicit', 'written'].includes(m.source.authority);
    const isNews = (m) => (v.quote ? !old(v.quote, m, true) : verifyFromUser([latest], ti.quote, ti.statement).verified);
    let stale = null;
    if (stood && merged && v.verified) {
      if (v.quote) restated = old(v.quote, before);
      else if (!verifyFromUser([latest], ti.quote, ti.statement).verified) v = { verified: false };
    } else if (before && !stood && !merged && v.verified) {
      // The same for a new rule that takes the place of one of theirs: neither the words the old rule rests
      // on nor what they said before it say that it has changed.
      stale = load(root).memories.find((m) => before.supersedes.includes(m.id) && theirs(m) && !isNews(m)) || null;
      if (stale) v = { verified: false };
    }
    // Said again, by the user themselves, about a rule addressed by its id.
    const brokenAgain = broken && !!ti.quote && texts.some((t) => holdsQuote(t, ti.quote)) && !old(ti.quote, before);
    // What was only Claude's inference and is now found in the user's words.
    const adopted = !!before && !stood && (merged || byId) && before.source.role === 'claude' && v.verified && !completed;
    // The person's own words, quoted in this call and found in a message of theirs.
    const quoted = !completed && v.verified && !!v.quote && !restated;
    // A call that cannot be traced takes nothing from a rule that already stood: it stays the user's.
    const untouched = stood && !byId && (!v.verified || restated);
    // Fields added by id to a rule that stands (a written one, or one kept without its quote): it stays what it is.
    const kept = stood && byId && !completed && !v.verified;
    let settled = null, auto = [], edits = [], found = [], held = null;
    const replaced = [], stands = [], carried = [], lost = [];
    const asked = (Array.isArray(ti.supersedes) ? ti.supersedes : ti.supersedes ? [ti.supersedes] : []).map(String);
    // A rule recorded by this call, or set aside by an earlier one that could not be traced: all it replaces, it replaces now.
    const takesPlace = !!before && !merged && (before.history.length === 1 || (before.lifecycle.state === 'candidate' && !isProvisional(before)));
    const after = transact(root, (d) => {
      const m = d.memories.find((x) => x.id === ids[0]);
      if (m && adopted) { adoptClaim(m, ti, [v.quote]); m.scope.existed = m.scope.paths.filter((x) => scopePathExists(root, x)); }
      settled = !m ? null : completed || untouched || kept ? m : settleProvenance(d, ids[0], v.verified, v.verified && v.quote && scanValue(v.quote).ok ? (stood && merged && ti.violation && before.source.quote) || v.quote : null);
      if (settled) {
        // What the call asked for beyond the rule's words. On a rule that stood, none of it was
        // applied when the call ran. It is added here once the restatement is traced to a message the
        // person typed; a break is counted only when the quote itself is found there (a statement that
        // matches their words says the rule is theirs, not that they said it was broken).
        const want = ti.enforce ? cleanEnforce(ti.enforce) : null;
        if ((merged && ti.violation && quoted) || brokenAgain) countViolation(settled, 'user restated the rule after it was broken');
        if (stood && !merged && want && !sameEnforce(settled.enforce, want)) {
          held = objection(settled, want, [latest]);
          if (!held) { setPredicate(settled, want); if (ti.block === true) settled.enforcement.requested = 'block'; }
        } else if (stood && merged && !untouched) {
          fillFromClaim(settled, ti, before.source.quote);
          if (want && !settled.enforce) { held = objection(settled, want, [v.quote, latest]); if (!held) setPredicate(settled, want); }
          // "I said hands off src/payments": the place is in the words that were just checked.
          else if (!settled.enforce && quoted && settled.type !== 'lesson') { const ho = handsOffTarget(root, v.quote); const e = ho?.paths && cleanEnforce({ kind: 'protect_path', paths: ho.paths }); if (e) setPredicate(settled, e); }
          if (ti.block === true && !held) settled.enforcement.requested = 'block';
        }
        if ((merged && stood && !untouched) || adopted) for (const oid of asked) {
          const o = d.memories.find((x) => x.id === oid && x.id !== settled.id && isEffective(x));
          if (!o) continue;
          if (theirs(o) && !isNews(o)) stands.push(o.id); else if (supersede(d, o, settled)) replaced.push(o.id);
        }
        // A corrected rule goes on blocking where the one it replaces did: they check the same, or one of them a part
        // of the other. Only what the user's words rule out, though: not the command they said to use instead.
        if (v.verified && !untouched && !kept && ti.block !== false && settled.enforcement.requested !== 'block') {
          for (const o of d.memories) {
            if (o.supersededBy !== settled.id || !theirs(o) || !o.enforce || o.enforcement.requested !== 'block' || !(takesPlace || asked.includes(o.id))) continue;
            const words = [v.quote, settled.statement];
            // Called without a check: the command their sentence rules out is one, as when the prompt hook writes a rule down.
            const own = !settled.enforce && cleanEnforce(predicateOf(v.quote || settled.statement, []) || {});
            if (own && (keepsChecks(o.enforce, own) || keepsChecks(own, o.enforce))) setPredicate(settled, own);
            if (settled.enforce && (keepsChecks(settled.enforce, o.enforce) || (keepsChecks(o.enforce, settled.enforce) && addsOnlyBans(o, settled.enforce, words)))) carried.push(o.id);
            // Not where they now allow what it ruled out: there is nothing left to block.
            else if (agrees(settled.statement, o.statement)) lost.push(o.id);
          }
          if (carried.length) settled.enforcement.requested = 'block';
        }
        if (settled.enforce && settled.enforcement.requested === 'block' && canBlock(settled)) settled.enforcement.level = 'block';
      }
      if (settled && v.verified && !untouched && !kept) {
        // Nobody was named: it was said by whoever is at the keyboard, and git knows their name.
        if (!settled.source.saidBy) { const n = userName(root); if (n && scanValue(n).ok) settled.source.saidBy = clip(n, 60); }
        if (v.accepted) settled.history.push({ rev: settled.rev, at: nowIso(), change: 'agreed', note: 'the user accepted what Claude proposed' });
        auto = autoSupersede(d, settled, v.quote);
        found = markConflicts(d, settled);
        edits = applyInstructionEdits(root, d);
      }
      return d;
    });
    writeMemoryMd(root, after);
    if (settled) {
      const off = !isEffective(settled) && !isProvisional(settled);
      const lines = [stale
        ? `ENGRAM: the words quoted for [${ids[0]}] are those [${stale.id}] rests on, or the user typed them before that rule, so they do not say that it has changed: [${stale.id}] stands, and [${ids[0]}] is stored as an unconfirmed inference (advisory only, never enforced). If the user has changed their mind since, quote the sentence that says so.`
        : v.verified && off && !untouched && !kept
        ? `ENGRAM: [${ids[0]}] matched the user's own words, but it is not in force (${settled.lifecycle.state.replace('_', ' ')}${settled.lifecycle.reason ? `: ${clip(settled.lifecycle.reason, 140)}` : ''}).`
        : restated
        ? `ENGRAM: [${ids[0]}] already rests on those words of the user's, and their latest message does not repeat them, so nothing about it was changed. For anything new (an end, a break, a check), quote the words that say it.`
        : kept
        ? `ENGRAM: [${ids[0]}] was completed; it stays ${settled.source.authority === 'written' ? 'a written rule of this project' : `the user's ${settled.type}`}${settled.enforce && settled.enforcement.requested === 'block' ? '; it blocks any matching action' : ''}.`
        : untouched
        ? `ENGRAM: [${ids[0]}] could not be traced to the user's own words this time. It already is ${settled.source.authority === 'written' ? 'a written rule of this project' : 'the user\'s rule'} and stands exactly as it was: nothing about it was changed (no count of a break, no new check, no blocking).`
        : v.verified
          ? `ENGRAM: [${ids[0]}] ${completed && !inItsWords ? 'was completed; it stays' : v.accepted ? 'is what the user agreed to — stored as' : 'matched the user\'s own words — stored as'} the user's explicit ${settled.type}${settled.enforce ? (settled.enforcement.requested === 'block' ? '; its rule now blocks any matching action' : '; its rule can escalate to blocking if broken') : ''}.`
          : `ENGRAM: [${ids[0]}] could not be traced to the user's own words, so it is stored as an unconfirmed inference (advisory only, never enforced). If the user did say it, call remember again with their whole sentence as quote, or ask them to confirm.`];
      if (adopted && normalizeStatement(settled.statement) !== normalizeStatement(before.statement)) lines.push(`It now reads: "${clip(settled.statement, 200)}".`);
      if (merged && stood && !untouched && ti.statement && reworded(ti.statement, settled.statement)) lines.push(`Its wording and what it checks stay as they were: "${clip(settled.statement, 120)}". If the user changed the rule, call remember again with their words and supersedes:["${ids[0]}"].`);
      if (held) lines.push(notAppliedNote(ids[0], held));
      if ((merged && ti.violation && !quoted && (restated || !untouched)) || (broken && !brokenAgain)) lines.push(`ENGRAM: no break of [${ids[0]}] was counted: the call gave no words of the user's, found in a message they typed, that say it was broken.`);
      if (replaced.length) lines.push(`It replaced (no longer applies): ${replaced.join(', ')}.`);
      for (const id of stands) lines.push(`ENGRAM: the user's rule [${id}] stands: the words quoted are those it rests on, or older. To replace it, quote the sentence that says it has changed.`);
      if (carried.length) lines.push(`The rule it replaced (${carried.join(', ')}) blocked, so this one blocks too. If the user only wants a reminder, call policy with {id:"${ids[0]}", block:false}.`);
      if (lost.length) lines.push(`Note: the rule it replaced (${lost.join(', ')}) blocked and this one does not, because it ${settled.enforce ? 'does not check the same' : 'has nothing to check'}. Ask the user whether it should block; if yes, call policy with {id:"${ids[0]}", block:true${settled.enforce ? '' : ', kind, and the paths or commands it forbids'}}.`);
      if (auto.length) lines.push(`It replaced what still told the reader to use the old way: ${auto.join(', ')}.`);
      if (edits.length) lines.push('ENGRAM updated the project instructions to match:', ...editNotes(edits));
      for (const { m } of found) lines.push(`ENGRAM: ${conflictText(settled, m)}`);
      out.context = lines.join('\n');
    }
    return out;
  }
  if (tool === 'Bash') {
    let cmd = String(input.tool_input?.command || '');
    const failed = responseFailed(input.tool_response);
    if (failed) return failure({ ...input, error: failed });
    // `cmd; echo "exit=$?"`: the tool call succeeded, but the command it reports on did not.
    const resp = input.tool_response;
    const stdout = typeof resp === 'string' ? resp : `${resp?.stdout ?? ''}`;
    const probe = exitProbe(cmd, stdout);
    if (probe && probe.code !== 0) {
      const err = typeof resp === 'string' ? resp : `${resp?.stderr ?? ''}\n${resp?.stdout ?? ''}`;
      return failure({ ...input, tool_input: { ...input.tool_input, command: probe.command }, error: err });
    }
    if (probe) cmd = probe.command;
    // Exit status 0, but the output says otherwise: a pipe hid the status, or nothing ran at all.
    const said = outputFailure(cmd, typeof resp === 'string' ? resp : `${resp?.stderr ?? ''}\n${resp?.stdout ?? ''}`);
    if (said) return failure({ ...input, tool_input: { ...input.tool_input, command: cmd }, error: said });
    onSuccess(sess, { kind: 'bash', command: cmd });
    // The same command in another form first: the episode resolver would otherwise take the failure
    // for itself (same program) and find no fix in between.
    const cand = resolveAlternative(sess, cmd) || resolveEpisode(sess, cmd);
    saveSession(root, sess);
    const ctx = [];
    if (cand) {
      let r = null;
      try {
        r = transact(root, (d) => {
          const x = storeLesson(d, cand, sess.id);
          if (x.record.provisional === true) x.record.provisional = { by: 'learner', session: sess.id, asked: false, starts: 0 };
          return x;
        });
      } catch (e) { if (!(e instanceof SecretRejected)) throw e; }
      if (r && isProvisional(r.record)) ctx.push(`ENGRAM noticed a likely lesson: [${r.record.id}] ${r.record.statement} It is not in force yet: the two commands are linked only by the kind of task. If that is how this project works, call keep {id:"${r.record.id}"}; if it was a one-off, call dismiss.`);
      else if (r) {
        writeMemoryMd(root, load(root));
        ctx.push(cand.enforce?.kind === 'avoid_command'
          ? `ENGRAM learned which way works here: [${r.record.id}] ${r.record.statement} From the next session on, \`${cand.trigger.command}\` is held once before it runs, with this as the reason. If the real cause was different, correct it with the remember tool (type lesson, supersedes ${r.record.id}).`
          : `ENGRAM learned from this failure and retry: [${r.record.id}] ${r.record.statement} It will be shown before \`${cand.trigger.command}\` in future sessions. If the real cause was different, correct it with the remember tool (type lesson, supersedes ${r.record.id}).`);
      }
    }
    // A way of running something that a lesson warned about just worked: the lesson no longer holds.
    if (parseShell(cmd).reliableExit) {
      const a = describeAction(root, 'Bash', { command: cmd });
      const wrong = load(root).memories.filter((m) => isEffective(m) && m.enforce?.kind === 'avoid_command' && predicateMatch(m, a, sess)).map((m) => m.id);
      if (wrong.length) {
        const d = transact(root, (x) => { for (const m of x.memories) if (wrong.includes(m.id) && transition(m, 'retired', 'the way it warned about ran without failing')) x.counters.retired++; return x; });
        writeMemoryMd(root, d);
        ctx.push(`ENGRAM retired ${wrong.map((id) => `[${id}]`).join(', ')}: the way it warned about just ran without failing.`);
      }
    }
    // Commands that can end a rule (a merge, a tag, a deleted or moved file) are checked at once, not at the next session.
    if (/(?:^|[\s;&|(])(?:rm|mv|git\s+(?:mv|rm|merge|checkout|switch|pull|rebase|tag|branch|reset|cherry-pick))\b/.test(cmd)) {
      let ch = [];
      const d = transact(root, (x) => { ch = reconcile(x, root); x.lastReconcileAt = nowIso(); return x; });
      if (ch.length) {
        writeMemoryMd(root, d);
        for (const c of ch.filter((x) => x.change !== 'active').slice(0, 5)) ctx.push(`ENGRAM: [${c.id}] is now ${c.change.replace('_', ' ')} — "${clip(c.m.statement, 100)}" (${clip(c.why, 120)}).${c.change === 'expired' ? ' It no longer applies.' : ''}`);
      }
    }
    if (ctx.length) out.context = ctx.join('\n');
    return out;
  }
  if (FILE_TOOLS.includes(tool)) {
    const a = describeAction(root, tool, input.tool_input || {});
    onSuccess(sess, a);
    saveSession(root, sess);
    // Which lines Claude wrote (as short hashes), so a later session can tell if they were changed back.
    try {
      const ti = input.tool_input || {};
      const added = tool === 'Write' ? ti.content : tool === 'MultiEdit' ? (ti.edits || []).map((e) => e?.new_string || '').join('\n') : (ti.new_string ?? ti.new_source);
      const before = tool === 'Write' ? null : tool === 'MultiEdit' ? (ti.edits || []).map((e) => e?.old_string || '').join('\n') : (ti.old_string ?? '');
      if (a.paths[0] && typeof added === 'string') noteWritten(root, a.paths[0], { added, before, sessionId: input.session_id });
    } catch { /* best effort */ }
  }
  return out;
}

export function failure(input) {
  const root = projectRoot(input.cwd);
  const out = { root };
  if (input.tool_name !== 'Bash' || input.is_interrupt) return out;
  loadKnownValues(root);
  const sess = loadSession(root, input.session_id);
  const cmd = String(input.tool_input?.command || '');
  const ep = onFailure(sess, cmd, input.error || '');
  saveSession(root, sess);
  if (!ep) return out;
  let doc;
  try { doc = transact(root, (d) => { noteRepeatedFailure(d, ep, sess.id); return d; }); } catch { doc = load(root); }
  const lesson = doc.memories.find((m) => m.type === 'lesson' && isEffective(m) && m.trigger && runsCommand(cmd, m.trigger.command));
  if (lesson) out.context = `ENGRAM: this failure (${describeFailure(ep)}) matches a lesson from an earlier session: [${lesson.id}] ${lesson.statement}`;
  return out;
}

/** The person's latest message so far, as a key: 'none' when they have said nothing yet, null when the journal cannot say. */
function lastSaid(transcriptPath) {
  const latest = latestPerson(transcriptPath);
  return latest ? eventKey(latest.which) : transcriptPath && fs.existsSync(transcriptPath) ? 'none' : null;
}
/**
 * The turn ends, and with it the request the person made: an exception they allowed for it and did
 * not use, and what was noticed about their message, end here. A turn that a report or another
 * session starts afterwards finds none of it.
 */
function endRequest(root, sess, transcriptPath) {
  const open = sess.requestOpen === true || sess.exceptionFor?.length || sess.exceptionGrant || sess.flagged || sess.strongDecision || sess.acceptedProposal;
  // The person's latest message so far, when the journal can say: only a later one is a new request.
  // It can be one they typed while Claude worked in a turn a report had started.
  const closedOn = lastSaid(transcriptPath);
  // (A session file of 1.1.1 does not say whether a request is open: it is over now.)
  if (!open && (sess.requestOpen === false ? sess.closedOn === closedOn : !closedOn)) return;
  sess.requestOpen = false;
  sess.closedOn = closedOn;
  sess.exceptionFor = []; sess.exceptionPaths = []; sess.exceptionCommands = []; sess.exceptionGrant = null;
  sess.flagged = false; sess.strongDecision = false; sess.acceptedProposal = null;
  saveSession(root, sess);
}

export function stop(input) {
  const root = projectRoot(input.cwd);
  const sess = loadSession(root, input.session_id);
  try { settleWritten(root, input.session_id); } catch { /* best effort */ }
  const mine = load(root).memories.filter((m) => isProvisional(m) && m.provisional.session === sess.id);
  // Asked once, never twice: a hands-off rule whose folder nobody named, a likely lesson nobody confirmed.
  const ask = input.stop_hook_active ? [] : mine.filter((m) => !m.provisional.asked && (m.provisional.by === 'learner' || m.provisional.askFolder));
  if (ask.length) {
    transact(root, (d) => { for (const m of d.memories) if (ask.some((x) => x.id === m.id) && m.provisional) m.provisional.asked = true; });
    const lines = ['ENGRAM needs one thing settled before this turn ends:'];
    for (const m of ask) lines.push(m.provisional.by === 'learner'
      ? `- Likely lesson [${m.id}]: ${m.statement} If that is how this project works, call keep {id:"${m.id}"}. If it was a one-off, call dismiss {id:"${m.id}"}.`
      : `- ${askFolderText(m)}`);
    lines.push('If none of this can be settled now, end your turn without another message: the lesson stays unconfirmed and the rule is kept as a reminder.');
    return { root, block: lines.join('\n') };
  }
  // What the hook wrote down this turn and nobody dismissed is now a rule in force.
  const settledNow = keepRecords(root, (m) => m.provisional.by === 'scribe' && m.provisional.session === sess.id, 'kept at the end of the turn');
  if (settledNow.kept.length) {
    // Nothing can be said to Claude from here without costing a turn: it is told with the next message.
    const notes = settledNow.edits.length ? ['ENGRAM updated the project instructions at the end of the last turn:', ...editNotes(settledNow.edits)] : [];
    sess.pendingNotes = notes.filter((n) => scanValue(n).ok).slice(0, 6);
    saveSession(root, sess);
  }
  // Only a strong signal ("from now on", "never", "we decided", a correction) is worth an extra turn;
  // weaker cues already got a hint with the prompt. An unneeded nudge costs the user an extra reply.
  if (!sess.flagged || !sess.strongDecision || sess.rememberedThisTurn || sess.stopNudged || input.stop_hook_active || sess.captured?.length) { endRequest(root, sess, input.transcript_path); return { root }; }
  sess.stopNudged = true;
  saveSession(root, sess);
  return {
    root,
    block: sess.acceptedProposal
      ? `ENGRAM: the user agreed to what you proposed ("${sess.acceptedProposal}"), and nothing was recorded. If that settles a lasting rule or decision, call the engram remember tool now (statement = what was agreed, quote = the user's reply, source "user"). If it only concerned this task, end your turn now without another message.`
      : 'ENGRAM: the last message the user typed themselves (not a task report, a hand-back or another session\'s message) looked like it set a lasting decision, rule or preference, and nothing was recorded. '
      + 'If it is one, call the engram remember tool now (statement, reason, type, scope, expires, quote from that message). If it was a one-off instruction, end your turn now without another message.',
  };
}

// ───────────────────────── tool / command operations ─────────────────────────
// Commands whose first run can already be the damage (publishing, deploying, deleting, pushing).
const DANGEROUS_CMD = /^(git push|npm publish|pnpm publish|yarn publish|cargo publish|twine upload|gh release|gh workflow run|docker push|helm (upgrade|install|uninstall)|kubectl (apply|delete|rollout)|terraform (apply|destroy)|pulumi (up|destroy)|rm -rf|rm -r|drop |dropdb|aws s3 rm|gsutil rm|.*\bdeploy\b)/i;
function firstBreakIsDamage(m, quote) {
  const e = m.enforce;
  if (e.kind === 'forbid_command' && e.commands.some((c) => DANGEROUS_CMD.test(c.trim()))) return true;
  if (e.kind === 'protect_path' && e.mode && e.mode !== 'write') return true; // reading data cannot be undone
  return /\b(never|block|forbid(den)?|must not|under no circumstances)\b/i.test(String(quote || ''));
}

/** "Use uv, not pip" / "instead of pip": active memories and written lines that still use the replaced tool. */
function contradicted(doc, m, quote) {
  const text = `${m.statement} ${quote || ''}`;
  const hit = /\b(?:never|don'?t use|stop using)\s+(?:(?:plain|bare|raw|just|the)\s+)*`?([A-Za-z][\w.+-]{1,30})`?/i.exec(text);
  const word = replacedWord(m.statement) || replacedWord(quote) || hit?.[1]?.toLowerCase();
  if (!word || ['the', 'a', 'an', 'to', 'be', 'by', 'in', 'on', 'it', 'this', 'that', 'edit', 'run', 'use', 'commit', 'push'].includes(word)) return [];
  const re = new RegExp(`(^|[^\\w-])${word.replace(/[.+]/g, '\\$&')}([^\\w-]|$)`, 'i');
  const out = doc.memories.filter((x) => x.id !== m.id && isEffective(x) && re.test(x.statement)
    && !new RegExp(`\\b(not|instead of|rather than|no longer|never)\\s+\`?${word.replace(/[.+]/g, '\\$&')}`, 'i').test(x.statement)).slice(0, 5);
  out.word = `"${word}"`;
  return out;
}

export function rememberOp(args, { cwd } = {}) {
  const root = projectRoot(cwd);
  loadKnownValues(root);
  const fromUser = args.source !== 'claude';
  if (args.id) { const known = load(root).memories.some((m) => m.id === String(args.id)); if (!known) return { ok: false, text: `ENGRAM has no record ${args.id} to complete. Leave out id to record a new one.` }; }
  let r;
  try {
    r = transact(root, (d) => {
      const scan = scanValue(args);
      if (!scan.ok) throw new SecretRejected(scan.reason, scan.field);
      // Completing a record that exists (one the hook wrote down, or a rule in force): same record, more fields.
      const target = args.id ? d.memories.find((m) => m.id === String(args.id)) : null;
      // Claude recording, in its own words, a sentence the hook already wrote down: one record, not two.
      // The quote may hold more of the message than the one sentence that was written down.
      const whole = (m) => !!args.quote && holdsQuote(args.quote, String(m.source.quote || '').replace(/…$/, ''));
      const saysIt = (m) => verifyFromUser([m.source.quote], null, args.statement).verified;
      const twin = target || d.memories.find((m) => isProvisional(m) && m.provisional.by === 'scribe' && (verifyFromUser([m.source.quote], args.quote, args.statement).verified || (whole(m) && saysIt(m))));
      if (twin && isProvisional(twin)) {
        const quote = twin.source.quote;
        // Claude may put the rule in its own words: with the user's sentence as the quote, or in words that
        // still say the same. A piece of the sentence ("deploy to production" out of "ask me before you
        // deploy to production") is no ground for other words.
        const most = !!args.quote && holdsQuote(quote, args.quote) && normText(args.quote).length >= 0.8 * normText(quote).length;
        const sameWords = !args.statement || most || whole(twin) || saysIt(twin);
        const want = args.enforce ? cleanEnforce(args.enforce) : null;
        // A check that came from the user's own words is theirs already.
        const waits = !!want && guarded(twin) && !sameEnforce(twin.enforce, want) && !!objection(twin, want, []);
        if (waits) args = { ...args, block: undefined };
        args = {
          ...args, type: args.type || twin.type, statement: sameWords && args.statement ? args.statement : twin.statement, reason: args.reason || twin.reason,
          by: args.by || (twin.source.by !== 'user' ? twin.source.by : undefined), scope: args.scope?.paths?.length || args.scope?.keywords?.length ? args.scope : twin.scope,
          expires: args.expires?.length ? args.expires : twin.expires, enforce: (!waits && args.enforce) || twin.enforce, confidence: 'high',
        };
        libForget(d, twin.id);
        const res = libRemember(d, args, { authority: 'explicit', role: 'user', words: [quote] });
        // Folded into a rule that stood before, it keeps the words that rule was made with.
        if (['created', 'superseded'].includes(res.action) || !res.record.source.quote) res.record.source.quote = quote;
        res.wordingKept = !sameWords; res.predicateWaits = waits;
        if (twin.source.saidBy) res.record.source.saidBy = twin.source.saidBy;
        res.completed = twin.id;
        res.record.scope.existed = res.record.scope.paths.filter((p) => scopePathExists(root, p));
        return finishRemember(root, d, res, args);
      }
      if (target) {
        // A rule in force: fields are added; its wording changes only when the new wording is still what was said.
        const m = target;
        // A rule of the user's says what they said. In the turn they said it Claude may put it in its own
        // words (above); afterwards a call completes the rule and does not reword it. No check of the new
        // wording can be trusted here: the same words in another order can say the opposite, and the
        // wording is also what a new check is held against (objection()).
        const sameWords = !args.statement || normalizeStatement(args.statement) === normalizeStatement(m.statement)
          || (!standing(m) && verifyFromUser([m.source.quote || '', m.statement], args.quote, args.statement).verified);
        const rec = buildRecord({ ...args, type: args.type || m.type, statement: sameWords && args.statement ? args.statement : m.statement }, { authority: m.source.authority, role: m.source.role });
        if (sameWords && args.statement) m.statement = rec.statement;
        if (args.reason) m.reason = rec.reason;
        // On a rule that stands a call fills in what is missing. Where the rule applies, what kind of rule it
        // is and who said it are not Claude's to replace: any of them can put the rule out of sight.
        const fixed = standing(m), kept = [];
        if (args.type && rec.type !== m.type) { if (!fixed || (sameFamily(rec.type, m.type) && rec.type !== 'lesson')) m.type = rec.type; else kept.push('type'); }
        if (args.subject) m.subject = rec.subject;
        if (rec.scope.paths.length || rec.scope.keywords.length) {
          const paths = !fixed ? rec.scope.paths : m.scope.paths.length ? [...new Set([...m.scope.paths, ...rec.scope.paths])].slice(0, 20)
            : !unnamedTargets({ paths: rec.scope.paths }, [m.source.quote, m.statement]).length ? rec.scope.paths : (kept.push('scope'), []);
          const keywords = fixed ? [...new Set([...m.scope.keywords, ...rec.scope.keywords])].slice(0, 12) : rec.scope.keywords;
          m.scope = { ...m.scope, ...rec.scope, keywords, paths: fixed && !paths.length ? m.scope.paths : paths };
          m.scope.existed = m.scope.paths.filter((x) => scopePathExists(root, x));
        }
        if (rec.expires.length) m.expires = rec.expires;
        // What a rule of the user's checks changes only on their words. A predicate the rule's own
        // words name is applied here; any other waits for the hook after this call, which can read
        // the user's latest message (and the block request of the call waits with it).
        const waits = !!rec.enforce && standing(m) && !sameEnforce(m.enforce, rec.enforce) && !!objection(m, rec.enforce, []);
        if (rec.enforce && !waits) setPredicate(m, rec.enforce);
        if (rec.aliases.length) m.aliases = [...new Set([...(m.aliases || []), ...rec.aliases])].slice(0, 12);
        if (rec.decidedOn && rec.decidedOn !== m.decidedOn) { if (!fixed || !m.decidedOn) m.decidedOn = rec.decidedOn; else kept.push('decidedOn'); }
        if (args.by && rec.source.by !== m.source.by) { if (!fixed) m.source.by = rec.source.by; else kept.push('by'); }
        if (args.block === true && !waits) m.enforcement.requested = 'block';
        m.rev++; m.history.push({ rev: m.rev, at: nowIso(), change: 'revised', note: sameWords ? 'completed' : 'completed (wording kept)', statement: m.statement });
        const superseded = [], later = [];
        for (const id of (Array.isArray(args.supersedes) ? args.supersedes : args.supersedes ? [args.supersedes] : []).map(String)) {
          const o = d.memories.find((x) => x.id === id && isEffective(x));
          // What is only inferred ends no rule of the user's: the hook after this call looks for their words first.
          if (o && standing(o) && !standing(m)) later.push(o.id); else if (o && supersede(d, o, m)) superseded.push(o.id);
        }
        return finishRemember(root, d, { action: 'completed', record: m, superseded, later, related: [], wordingKept: !sameWords, predicateWaits: waits, kept }, args);
      }
      const res = libRemember(d, args, { authority: fromUser ? 'claimed' : 'inferred', role: fromUser ? 'user' : 'claude' });
      return finishRemember(root, d, res, args);
    });
  } catch (e) {
    if (e instanceof SecretRejected) return { ok: false, text: `ENGRAM refused to store this: ${e.message}. Nothing was written. Restate it without the value (for example: "the API key is read from STRIPE_KEY in .env").` };
    if (e instanceof ValidationError) return { ok: false, text: `ENGRAM could not store this: ${e.message}` };
    throw e;
  }
  return rememberReport(root, r, args);
}

/** After the Librarian stored a record: what only a look at the project can add. Runs inside the transaction. */
function finishRemember(root, d, res, args) {
  const rec = res.record;
  // Changed by Claude on its own account: what the record holds now is no longer only what the refused claim gave.
  if (args.source === 'claude') delete rec.source.unproven;
  // A hands-off rule ("leave billing alone") is only checkable once it names a place.
  if (!rec.enforce && isEffective(rec) && rec.type !== 'lesson') {
    // For a rule that stood before this call, only its own words: the quote of the call has not been checked yet.
    const fresh = ['created', 'superseded'].includes(res.action);
    const ho = handsOffTarget(root, `${rec.statement}. ${(fresh ? args.quote : rec.source.quote) || ''}`);
    if (ho?.paths) {
      rec.enforce = cleanEnforce({ kind: 'protect_path', paths: ho.paths });
      if (rec.enforce) { rec.enforcement.level = 'advisory'; if (!rec.scope.paths.length) rec.scope.paths = ho.paths; res.derived = ho.paths; }
    } else if (ho?.ask) { rec.askFolder = { word: ho.word, candidates: ho.candidates }; res.askFolder = true; }
  }
  res.conflicts = markConflicts(d, rec).map((x) => x.m);
  // Which scope paths exist now: only those can later be reported as "no longer exists".
  if (['created', 'superseded'].includes(res.action)) rec.scope.existed = rec.scope.paths.filter((p) => scopePathExists(root, p));
  // An end condition that is already met: the rule never applies, say so now (not at the next session).
  if (rec.expires?.length && isEffective(rec)) {
    const met = rec.expires.map((e) => checkExpiry(root, e)).find((x) => x.state === 'met');
    if (met && transition(rec, 'expired', met.evidence)) { d.counters.expired++; res.alreadyMet = met.evidence; }
  }
  return res;
}

function rememberReport(root, r, args) {
  const doc = load(root);
  writeMemoryMd(root, doc);
  const m = r.record;
  const lines = [`id: ${m.id}`, `${r.action}: ${renderMemory(m)}`];
  if (r.completed) lines.push(`This completes ${r.completed}, which ENGRAM had written down from the user's own words; it is stored as the user's explicit ${m.type}.`);
  if (r.wordingKept && !['explicit', 'written'].includes(m.source.authority)) lines.push('The wording stays as it was until ENGRAM has found the user\'s words for the new one; its note after this call says how the record reads then.');
  else if (r.wordingKept) lines.push('The wording was kept as it was: a rule keeps the wording it was recorded with. If the user now says it differently, record the new rule in their words with supersedes.');
  if (r.kept?.length) lines.push(`Not changed, because this rule already stands: ${r.kept.join(', ')}. If the user now says it differently, record the new rule in their words with supersedes.`);
  if (r.predicateWaits) lines.push(`The new check was not applied yet: this rule is the user's, and a new check for it must be named in its own words or in the user's latest message, and must keep what the rule checks now. ENGRAM's note after this call says whether the rule was changed. Until then [${m.id}] checks what it checked before.`);
  if (r.derived) lines.push(`Hands-off rule: ENGRAM derived what it protects from the words (${r.derived.join(', ')}), so an edit there can be stopped. If the user meant another folder, record the rule again in their words, with that folder and supersedes:["${m.id}"].`);
  if (r.askFolder) lines.push(askFolderText(m));
  for (const c of r.conflicts || []) lines.push(conflictText(m, c));
  if (r.alreadyMet) lines.push(`This end condition is already met (${clip(r.alreadyMet, 140)}), so the rule was stored as expired and will not be applied. Tell the user; if they meant a different condition, call remember again with it.`);
  if (r.superseded.length) lines.push(`Replaced (no longer applies): ${r.superseded.join(', ')}`);
  if (r.later?.length) lines.push(`Not replaced yet: ${r.later.join(', ')}. A rule of the user's ends only with words of theirs; ENGRAM's note after this call says whether it did.`);
  const contra = isEffective(m) ? contradicted(doc, m, args.quote) : [];
  if (contra.length) lines.push(`These still say what the new rule replaces (${contra.word}). If it replaces them, call remember again with supersedes:[ids] — for a CLAUDE.md/AGENTS.md line, ENGRAM then rewrites that line in place once the rule is confirmed as the user's words:`, ...contra.map((x) => `- [${x.id}]${x.source.role === 'claude_md' ? ` ${x.source.by}` : ''} ${clip(x.statement, 120)}`));
  if (r.related.length) lines.push('Related memories (if the new one replaces any, call remember again with supersedes:[id]):', ...r.related.map((x) => `- [${x.id}] ${x.statement}`));
  if (m.enforce) {
    const now = m.enforcement.requested === 'block';
    lines.push(`Enforcement: ${m.enforce.kind}${m.enforce.mode ? ` (${m.enforce.mode})` : ''} — ${now ? 'blocks immediately' : `reminds on the first break, blocks after ${doc.config.blockAfterViolations} violation(s)`} once confirmed as the user's words.`);
    if (!now && isEffective(m) && firstBreakIsDamage(m, args.quote)) lines.push('Warning: for this rule the first break may already do the damage (the action cannot be undone, or the user said "never"/"block"). Ask the user whether to block it from the start; if yes, call the policy tool with {id, block:true}.');
  }
  else if (!r.askFolder && ['constraint', 'temporary_constraint', 'convention', 'anti_pattern'].includes(m.type)) lines.push('Note: no enforce predicate, so ENGRAM can remind but never block. Add enforce if the rule is checkable (protect_path, forbid_command, forbid_content, require_before).');
  const conflicts = claudeMdConflicts(doc, readClaudeMd(root));
  if (conflicts.length) lines.push('The project instructions now contradict memory. Once this rule is confirmed as the user\'s words ENGRAM rewrites the first such line itself; any line still listed after that is yours to edit in this turn:', ...conflictNotes(conflicts));
  return { ok: true, id: m.id, text: lines.join('\n') };
}

// ───────────────────────── import of existing memory files ─────────────────────────
// Claude auto-memory format: MEMORY.md index + one fact per file with frontmatter
// (name, description, type). AGENTS.md / CLAUDE.md rules need no import: they are read live.
const IMPORT_TYPES = { feedback: 'preference', user: 'fact', project: 'fact', reference: 'fact', incident: 'lesson', runbook: 'procedure', trap: 'anti_pattern' };
function parseMemoryFile(text) {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  const fm = {};
  let cur = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) { cur = kv[1].toLowerCase(); fm[cur] = kv[2].replace(/^["']|["']$/g, '').trim(); }
    else if (cur && /^\s+\S/.test(line) && !/^\s+[\w-]+:/.test(line)) fm[cur] = `${fm[cur]} ${line.trim()}`.trim();
    else if (/^\s+type:\s*(.+)$/.test(line)) fm.type = fm.type || line.replace(/^\s+type:\s*/, '').trim(); // metadata: { type }
  }
  const body = m[2];
  const why = /\*\*Why:?\*\*:?\s*(.+)/i.exec(body)?.[1]?.trim() || null;
  const firstLine = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^(#|\*\*(why|how to apply)|<!--)/i.test(l)) || '';
  return { fm, why, firstLine };
}

export function importOp({ dir } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  loadKnownValues(root);
  const src = path.resolve(cwd || root, String(dir || ''));
  let names = [];
  try { names = fs.readdirSync(src).filter((n) => n.endsWith('.md') && n !== 'MEMORY.md').sort(); } catch { return `Cannot read ${src}.`; }
  const res = { created: [], duplicate: [], skipped: [], refused: [], invalid: [] };
  for (const n of names.slice(0, 500)) {
    let parsed = null;
    try { parsed = parseMemoryFile(fs.readFileSync(path.join(src, n), 'utf8').slice(0, 20000)); } catch { /* unreadable */ }
    if (!parsed) { res.skipped.push(n); continue; }
    const { fm, why, firstLine } = parsed;
    const t = String(fm.type || 'fact').toLowerCase();
    const args = { type: IMPORT_TYPES[t] || t, subject: fm.name || n.replace(/\.md$/, ''), statement: clip(fm.description || firstLine, 400), reason: why ? clip(why, 400) : null, confidence: 'medium' };
    try {
      transact(root, (d) => {
        if (!scanValue(args).ok) throw new SecretRejected('import', n);
        const r = libRemember(d, args, { authority: 'claimed', role: 'import' });
        r.record.source.by = r.record.source.by || `imported:${n}`;
        (['created', 'superseded'].includes(r.action) ? res.created : res.duplicate).push(`${n} → [${r.record.id}]${r.action === 'superseded' ? ` (replaced ${r.superseded.join(', ')})` : ['merged', 'confirmed'].includes(r.action) ? ' (same as an existing memory)' : ''}`);
      });
    } catch (e) {
      if (e instanceof SecretRejected) res.refused.push(n);
      else if (e instanceof ValidationError) res.invalid.push(`${n} (${e.message})`);
      else throw e;
    }
  }
  writeMemoryMd(root, load(root));
  const out = [`Imported from ${path.relative(root, src) || src}: ${res.created.length} new, ${res.duplicate.length} duplicates merged, ${res.skipped.length} without frontmatter skipped, ${res.refused.length} refused by the secret firewall, ${res.invalid.length} invalid.`,
    'Imported memories are "reported" (not the user\'s words in a session), so they remind but never block until the user confirms them.'];
  if (res.duplicate.length) out.push('Duplicates:', ...res.duplicate.map((x) => `- ${x}`));
  if (res.skipped.length) out.push(`Skipped: ${res.skipped.join(', ')}`);
  if (res.refused.length) out.push(`Refused (looked like a credential; nothing stored): ${res.refused.join(', ')}`);
  if (res.invalid.length) out.push('Invalid:', ...res.invalid.map((x) => `- ${x}`));
  return out.join('\n');
}

export function recallOp({ query = '', path: p = null, all = false } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  const doc = load(root);
  if (all || !query && !p) {
    const live = doc.memories.filter(isEffective);
    return live.length ? `${live.length} active memories:\n${live.map((m) => renderMemory(m)).join('\n')}` : 'No active memories yet.';
  }
  const rel = p ? relToRoot(root, p) : null;
  const hits = rank(doc, buildQuery({ text: query, paths: rel ? [rel] : [] }), { limit: 10, minScore: 0.5, includeWritten: true, gate: false });
  return hits.length ? hits.map((h) => renderMemory(h.m, { why: h.why.join(', ') })).join('\n') : 'Nothing relevant in memory.';
}

export function forgetOp({ id, reason = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  let found = false;
  transactPurge(root, (d) => { found = libForget(d, id); if (found) d.counters.forgotten = (d.counters.forgotten || 0) + 1; });
  if (found) writeMemoryMd(root, load(root));
  return found ? `Forgot ${id}: removed from memory.json, its backup, MEMORY.md and every reference.${reason ? '' : ''}` : `No memory with id ${id}.`;
}

export function retireOp({ id, reason = 'retired by the user' } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  let ok = false;
  transact(root, (d) => { const m = d.memories.find((x) => x.id === id); if (m) { ok = transition(m, 'retired', reason); d.counters.retired++; } });
  if (ok) writeMemoryMd(root, load(root));
  return ok ? `Retired ${id} (kept in history, no longer applied).` : `Nothing to retire for ${id}.`;
}

export function statusOp({ cwd } = {}) {
  const root = projectRoot(cwd);
  const doc = load(root);
  const by = (s) => doc.memories.filter((m) => m.lifecycle.state === s).length;
  const live = doc.memories.filter(isEffective);
  const metrics = readJson(path.join(storeDir(root), 'metrics.json'), null);
  const lines = [
    `ENGRAM — ${doc.project.name} (${storeDir(root)})`,
    `Active: ${by('active')} (+${by('needs_verification')} needing verification) · lessons: ${live.filter((m) => m.type === 'lesson').length} · candidates: ${by('candidate')}`,
    `No longer applied: expired ${by('expired')}, superseded ${by('superseded')}, stale ${by('stale')}, retired ${by('retired')}`,
    `Rules with predicates: ${live.filter((m) => m.enforce).length} · currently blocking: ${live.filter((m) => m.enforce && effectiveLevel(m, doc.config) === 'block').length} · actions blocked: ${doc.counters.blockedActions} · reminders: ${doc.counters.warnings}`,
    `Secret firewall rejections: ${doc.counters.secretRejections} · merged duplicates: ${doc.counters.merged} · lessons learned: ${doc.counters.lessonsLearned}`,
  ];
  if (metrics) lines.push(`Hook latency (avg/max ms): ${Object.entries(metrics.hooks).map(([k, h]) => `${k} ${Math.round(h.totalMs / h.n)}/${h.maxMs}`).join(', ')}`);
  return lines.join('\n');
}

export function explainOp({ id = null, path: p = null, command = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  const doc = load(root);
  if (!id && !p && !command) id = doc.lastBlock?.ids?.[0];
  if (p || command) {
    const tool = command ? 'Bash' : 'Edit';
    const res = evaluate(doc, root, tool, command ? { command } : { file_path: p, new_string: '' }, {});
    const a = res.action;
    const hits = rank(doc, buildQuery({ paths: a.paths, tool, command: a.command }), { limit: 8, minScore: 1, includeWritten: true });
    const lines = [`For ${command ? `\`${command}\`` : p}: decision ${res.decision.toUpperCase()}`];
    for (const x of [...res.denies, ...res.warns]) lines.push(`- [${x.m.id}] ${x.level}: ${x.why}`);
    if (hits.length) lines.push('Memories that would be shown:', ...hits.map((h) => renderMemory(h.m, { why: h.why.join(', ') })));
    return lines.join('\n');
  }
  const m = doc.memories.find((x) => x.id === id);
  if (!m) return id ? `No memory with id ${id}.` : 'Nothing has been blocked yet. Pass an id, a path or a command.';
  const lines = [renderMemory(m), `Type ${m.type}, subject "${m.subject}", state ${m.lifecycle.state} (${m.lifecycle.reason}).`,
    `Source: ${m.source.role}, authority ${m.source.authority}${m.source.by ? `, by ${m.source.by}` : ''}${m.source.quote ? `, user's words: "${m.source.quote}"` : ''}; ${m.decidedOn ? `decided ${decidedOnLabel(m.decidedOn)}, ` : ''}recorded ${m.createdAt}.`];
  if (m.scope.paths.length || m.scope.keywords.length) lines.push(`Scope: ${[...m.scope.paths, ...m.scope.keywords.map((k) => `"${k}"`)].join(', ')} — shown only there.`);
  else lines.push('Scope: project-wide.');
  for (const e of m.expires) { const r = checkExpiry(root, e); lines.push(`Ends ${describeExpiry(e)} — now: ${r.state} (${r.evidence}).`); }
  for (const e of m.evidence) lines.push(`Evidence: ${JSON.stringify(e)}`);
  if (m.enforce) lines.push(`Rule: ${JSON.stringify(m.enforce)} · level now ${effectiveLevel(m, doc.config)} · violations ${m.enforcement.violations} · blocked ${m.enforcement.blocked || 0}${['explicit', 'written'].includes(m.source.authority) ? '' : ' · cannot block (not confirmed as the user\'s words)'}`);
  if (m.supersedes.length) lines.push(`Replaced: ${m.supersedes.join(', ')}`);
  if (m.supersededBy) lines.push(`Replaced by: ${m.supersededBy}`);
  if (doc.lastBlock?.ids?.includes(m.id)) lines.push(`Last block: ${doc.lastBlock.tool} ${doc.lastBlock.paths.join(', ') || doc.lastBlock.sig || ''} at ${doc.lastBlock.at}`);
  lines.push('History:', ...m.history.map((h) => `  r${h.rev} ${h.at.slice(0, 19)} ${h.change}${h.note ? ` — ${h.note}` : ''}${h.statement && h.change !== 'created' ? ` — "${h.statement}"` : ''}`));
  return lines.join('\n');
}

export function historyOp({ subject = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  const doc = load(root);
  const ms = doc.memories.filter((m) => !subject || m.subject === subject || m.subject.includes(subject) || m.id === subject);
  const events = ms.flatMap((m) => m.history.map((h) => ({ ...h, id: m.id, statement: m.statement })))
    .sort((a, b) => a.at.localeCompare(b.at)).slice(-40);
  return events.length ? events.map((e) => `${e.at.slice(0, 16).replace('T', ' ')} [${e.id}] ${e.change}: ${clip(e.statement, 80)}${e.note ? ` — ${clip(e.note, 80)}` : ''}`).join('\n') : 'No history.';
}

export function graphOp({ cwd } = {}) {
  const root = projectRoot(cwd);
  const doc = load(root);
  const ms = doc.memories.filter((m) => isEffective(m) || ['superseded', 'expired'].includes(m.lifecycle.state)).slice(-30);
  const q = (s) => clip(s, 48).replace(/"/g, "'").replace(/[[\]{}()<>|]/g, ' ');
  const lines = ['```mermaid', 'graph LR'];
  const extra = new Map();
  const node = (key, label, shape = '([', end = '])') => { if (!extra.has(key)) { extra.set(key, true); lines.push(`  ${key}${shape}"${q(label)}"${end}`); } };
  for (const m of ms) {
    const dead = !isEffective(m);
    lines.push(`  ${m.id}["${dead ? '✗ ' : ''}${q(m.statement)}"]`);
    for (const p of m.scope.paths) { const k = `p_${p.replace(/[^A-Za-z0-9]/g, '_')}`; node(k, p); lines.push(`  ${m.id} -->|applies to| ${k}`); }
    for (const s of m.supersedes) if (ms.some((x) => x.id === s)) lines.push(`  ${m.id} -->|supersedes| ${s}`);
    for (const r of m.related) if (ms.some((x) => x.id === r)) lines.push(`  ${m.id} -.related.- ${r}`);
    for (const e of m.expires) { const k = `x_${(e.branch || e.path || e.name || e.at || '').replace(/[^A-Za-z0-9]/g, '_')}`; node(k, describeExpiry(e), '{{', '}}'); lines.push(`  ${m.id} -->|ends| ${k}`); }
    for (const p of m.enforce?.paths || []) { if (m.scope.paths.includes(p)) continue; const k = `p_${p.replace(/[^A-Za-z0-9]/g, '_')}`; node(k, p); lines.push(`  ${m.id} -->|guards| ${k}`); }
    for (const c of m.enforce?.commands || []) { const k = `c_${c.replace(/[^A-Za-z0-9]/g, '_')}`; node(k, c, '[/', '/]'); lines.push(`  ${m.id} -->|forbids| ${k}`); }
    if (m.trigger) { const k = `c_${m.trigger.command.replace(/[^A-Za-z0-9]/g, '_')}`; node(k, m.trigger.command, '[/', '/]'); lines.push(`  ${m.id} -->|before| ${k}`); }
    for (const e of m.evidence) { const k = `e_${(e.path || e.name).replace(/[^A-Za-z0-9]/g, '_')}`; node(k, e.path || e.name, '[(', ')]'); lines.push(`  ${m.id} -->|evidence| ${k}`); }
  }
  lines.push('```');
  return ms.length ? lines.join('\n') : 'Memory is empty.';
}

/** Memory Doctor: integrity and quality checks. fix=true applies only safe repairs. */
export function doctorOp({ fix = false } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  loadKnownValues(root);
  const doc = load(root);
  const issues = [];
  const live = doc.memories.filter(isEffective);
  const ids = new Set(doc.memories.map((m) => m.id));
  const scan = scanValue(doc);
  if (!scan.ok) issues.push(`UNSAFE: stored data matches a secret detector (${scan.reason}) — run /engram:forget on it`);
  for (const m of doc.memories) {
    if (!m.id || !m.statement || !m.lifecycle || !m.source) issues.push(`corrupt record ${m.id || '?'}`);
    for (const r of [...m.related, ...m.supersedes, ...(m.supersededBy ? [m.supersededBy] : [])]) if (!ids.has(r)) issues.push(`[${m.id}] dangling reference to ${r}${fix ? ' (fixed)' : ''}`);
    if (m.enforce && !cleanEnforce(m.enforce)) issues.push(`[${m.id}] rule predicate is invalid`);
    if (m.enforcement.requested === 'block' && !['explicit', 'written'].includes(m.source.authority)) issues.push(`[${m.id}] asks to block but is not confirmed as the user's words — it will only remind`);
  }
  const bySubject = {};
  for (const m of live) (bySubject[m.subject] = bySubject[m.subject] || []).push(m);
  for (const [s, ms] of Object.entries(bySubject)) if (ms.length > 1 && new Set(ms.map((m) => m.scope.paths.join())).size < ms.length) issues.push(`possible conflict on "${s}": ${ms.map((m) => `[${m.id}] ${clip(m.statement, 50)}`).join(' vs ')}`);
  for (const m of live.filter((x) => x.lifecycle.state === 'needs_verification')) issues.push(`[${m.id}] needs verification: ${m.lifecycle.reason}`);
  const twin = readJson(path.join(storeDir(root), 'twin.json'), null);
  if (twin?.packageManager) for (const m of live) {
    const pm = /\b(npm|pnpm|yarn|bun)\b/.exec(m.statement.toLowerCase().replace(/not (npm|pnpm|yarn|bun)|instead of (npm|pnpm|yarn|bun)/g, ''));
    if (pm && /package|install|use|manager/.test(m.statement.toLowerCase()) && pm[1] !== twin.packageManager) issues.push(`[${m.id}] says ${pm[1]} but the lockfile in the repo is for ${twin.packageManager}`);
  }
  for (const c of claudeMdConflicts(doc, readClaudeMd(root))) issues.push(`${c.file}:${c.line} repeats a ${c.m.lifecycle.state} rule: "${c.text}"`);
  for (const { file, text } of readClaudeMd(root)) {
    const seen = new Map();
    text.split(/\r?\n/).forEach((l, i) => { const n = normalizeStatement(l.replace(/^\s*[-*+]\s+/, '')); if (n.length > 12) { if (seen.has(n)) issues.push(`${file}:${i + 1} duplicates line ${seen.get(n)}`); else seen.set(n, i + 1); } });
  }
  // Written prohibitions ENGRAM cannot check: it can show them, never block them. A verb map
  // for unquoted commands ("never push") would guess; the user can add an exact predicate.
  const unchecked = live.filter((m) => m.source.role === 'claude_md' && !m.enforce && /\b(never|don'?t|do not|must not|forbidden|no longer allowed)\b/i.test(m.statement));
  for (const m of unchecked.slice(0, 8)) {
    const quoted = /`[^`]+`/.test(m.statement);
    const hint = quoted
      ? 'ENGRAM did not recognise its verb (it understands edit/write/delete, read/open, run/use, commit): add the predicate with /engram:policy'
      : 'put the command or path in backticks in the file, or add a predicate with /engram:policy';
    issues.push(`[${m.id}] ${m.source.by} is a written prohibition with no checkable predicate, so it can never block: "${clip(m.statement, 90)}". To make it checkable, ${hint}.`);
  }
  if (unchecked.length > 8) issues.push(`…and ${unchecked.length - 8} more written prohibitions without a predicate`);
  const ctxSize = live.filter((m) => !m.scope.paths.length && !inModelContext(m)).reduce((n, m) => n + renderMemory(m).length, 0);
  if (ctxSize > (doc.config.contextBudgetChars || 4000)) issues.push(`project-wide memories need ${ctxSize} chars, over the ${doc.config.contextBudgetChars} budget — scope some to paths or retire unused ones`);
  if (fix) transact(root, (d) => { const all = new Set(d.memories.map((m) => m.id)); for (const m of d.memories) { m.related = m.related.filter((r) => all.has(r)); m.supersedes = m.supersedes.filter((r) => all.has(r)); if (m.supersededBy && !all.has(m.supersededBy)) m.supersededBy = null; } });
  return issues.length ? `Memory Doctor found ${issues.length} issue(s):\n${issues.map((i) => `- ${i}`).join('\n')}` : `Memory Doctor: ${doc.memories.length} records, all consistent. Firewall rescan clean. Project-wide context ≈ ${ctxSize} chars.`;
}

/**
 * Behavioral replay: re-run recorded moments through the deterministic engine with the
 * memory present and with it removed, and report whether the outcome changes.
 */
export function replayOp({ id = null, prune = false } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  const doc = load(root);
  const targets = doc.memories.filter((m) => isEffective(m) && (!id || m.id === id));
  const out = [];
  const noEffect = [];
  for (const m of targets) {
    const without = { ...doc, memories: doc.memories.filter((x) => x.id !== m.id) };
    const moments = [];
    for (const ep of m.episodes || []) moments.push(ep.tool === 'Bash' ? { tool: 'Bash', input: { command: ep.sig || '' } } : { tool: ep.tool, input: { file_path: ep.paths[0] || '', new_string: '', content: '' } });
    if (m.trigger) moments.push({ tool: 'Bash', input: { command: m.trigger.command } });
    if (!moments.length && m.scope.paths.length) moments.push({ tool: 'Edit', input: { file_path: m.scope.paths[0].replace(/\*\*?.*$/, 'x.txt').replace(/\/\//g, '/'), new_string: '' } });
    if (!moments.length) { out.push(`[${m.id}] no recorded moment to replay (project-wide memory, always in context)`); continue; }
    let changed = false;
    for (const mo of moments) {
      const sim = (d) => {
        const ev = evaluate(d, root, mo.tool, mo.input, {});
        const a = ev.action;
        const shown = rank(d, buildQuery({ paths: a.paths, tool: mo.tool, command: a.command }), { limit: 10, minScore: 3 }).some((h) => h.m.id === m.id);
        return { decision: ev.decision, shown };
      };
      const w = sim(doc), wo = sim(without);
      const diff = w.decision !== wo.decision || w.shown !== wo.shown;
      changed = changed || diff;
      const label = mo.tool === 'Bash' ? `\`${mo.input.command}\`` : `${mo.tool} ${mo.input.file_path}`;
      out.push(`[${m.id}] ${label}: with memory → ${w.decision}${w.shown ? ' + shown to Claude' : ''}; without → ${wo.decision}${wo.shown ? ' + shown' : ''} ⇒ ${diff ? 'CHANGES the outcome' : 'no change'}`);
    }
    if (!changed) noEffect.push(m);
  }
  if (prune && noEffect.length) {
    const ids = noEffect.filter((m) => !['explicit', 'written'].includes(m.source.authority)).map((m) => m.id);
    transact(root, (d) => { for (const m of d.memories) if (ids.includes(m.id)) { transition(m, 'retired', 'replay showed it never changes an outcome'); d.counters.retired++; } });
    if (ids.length) { writeMemoryMd(root, load(root)); out.push(`Retired ${ids.length} memory(ies) with no effect: ${ids.join(', ')} (user-stated rules are never auto-retired).`); }
  }
  return out.length ? out.join('\n') : 'Nothing to replay.';
}

export function reconcileOp({ cwd } = {}) {
  const root = projectRoot(cwd);
  let changes = [];
  const doc = transact(root, (d) => { changes = [...reconcile(d, root), ...decay(d)]; d.lastReconcileAt = nowIso(); return d; });
  writeMemoryMd(root, doc);
  return changes.length ? changes.map((c) => `[${c.id}] → ${c.change}: ${clip(c.m.statement, 80)}${c.why ? ` (${clip(c.why, 100)})` : ''}`).join('\n') : 'Reconciled: every memory still matches the project.';
}

export function twinOp({ cwd } = {}) {
  const root = projectRoot(cwd);
  const t = buildTwin(root);
  safeWriteJson(root, 'twin.json', { builtAt: nowIso(), ...t });
  return `Project profile: ${twinLine(t)}\nTop-level dirs: ${t.topDirs.join(', ')}\nEvidence: ${t.evidence.join(', ')}`;
}

export function metricsOp({ cwd } = {}) {
  const root = projectRoot(cwd);
  const m = readJson(path.join(storeDir(root), 'metrics.json'), null);
  const doc = load(root);
  const lines = ['Counters: ' + Object.entries(doc.counters).map(([k, v]) => `${k}=${v}`).join(', ')];
  if (m) {
    for (const [k, h] of Object.entries(m.hooks)) lines.push(`${k}: ${h.n} runs, avg ${Math.round(h.totalMs / h.n)} ms, max ${h.maxMs} ms`);
    if (m.injectedChars.n) lines.push(`Context injected: ${m.injectedChars.n} times, avg ${Math.round(m.injectedChars.total / m.injectedChars.n)} chars, max ${m.injectedChars.max}`);
    if (m.notUser) lines.push(`Messages that were not the user's (task reports, other sessions, reminders), left alone: ${m.notUser}`);
  }
  return lines.join('\n');
}

/**
 * A new predicate for a rule of the user's is applied only when the rule's own words name what it
 * checks. Otherwise nothing of the call is applied here, and the hook that runs after the tool
 * decides on the user's latest message: it calls again with `userNamed` when that message names it.
 */
export function policyOp({ id, block = null, kind = null, paths = null, mode = null, commands = null, contains = null, command = null, prerequisite = null } = {}, { cwd, userNamed = false } = {}) {
  const root = projectRoot(cwd);
  let msg = `No memory with id ${id}.`;
  transact(root, (d) => {
    const m = d.memories.find((x) => x.id === id);
    if (!m) return;
    if (kind) {
      const e = cleanEnforce({ kind, paths, mode, commands, contains, command, prerequisite });
      if (!e) { msg = 'Invalid rule predicate.'; return; }
      if (!userNamed && guarded(m) && !sameEnforce(m.enforce, e) && objection(m, e, [])) {
        msg = `Request recorded for [${m.id}]. This rule is the user's: a new check for it must be named in its own words or in the user's latest message, and must keep what the rule checks now. ENGRAM's note after this call says whether the rule was changed. Until then nothing about [${m.id}] has changed.`;
        return;
      }
      m.enforce = e; if (m.enforcement.level === 'none') m.enforcement.level = 'advisory';
    }
    // Keep the stored level in step with what the guardian will do, so status and memory.json agree.
    if (block === true && !m.enforce) { msg = `[${m.id}] has nothing to check yet, so it cannot block, and nothing was changed. Call policy again with block:true and the check: kind protect_path with paths, or forbid_command with commands.`; return; }
    if (block === true) { m.enforcement.requested = 'block'; if (canBlock(m)) m.enforcement.level = 'block'; }
    if (block === false) { m.enforcement.requested = null; m.enforcement.violations = 0; m.enforcement.level = m.enforce ? 'advisory' : 'none'; }
    m.rev++; m.history.push({ rev: m.rev, at: nowIso(), change: 'policy', note: `${kind || ''} ${block === true ? 'block' : block === false ? 'reset to advisory' : ''}`.trim() });
    msg = `[${m.id}] rule: ${JSON.stringify(m.enforce)} · level now ${effectiveLevel(m, d.config)}${['explicit', 'written'].includes(m.source.authority) ? '' : ' (advisory only: not confirmed as the user\'s words)'}`;
  });
  return msg;
}

/** What is in force, most important first: blocking rules, the ones broken most, the most used, the newest. */
export function rulesOp({ path: p = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  const doc = load(root);
  const rel = p ? relToRoot(root, p) : null;
  const here = (m) => !rel || !m.scope.paths.length || matchesAny(rel, m.scope.paths) || matchesAny(`${rel.replace(/\/$/, '')}/x`, m.scope.paths);
  const live = doc.memories.filter((m) => isEffective(m) && here(m)).sort(byPriority(doc.config));
  const own = live.filter((m) => m.source.role !== 'claude_md');
  const written = live.filter((m) => m.source.role === 'claude_md');
  const pending = doc.memories.filter(isProvisional);
  if (!own.length && !written.length && !pending.length) return 'ENGRAM holds no rules for this project yet. Say one in passing, or add one with /engram:remember <text>.';
  const lines = [`${own.length} rule${own.length === 1 ? '' : 's'} in force${rel ? ` for ${rel}` : ''}:`];
  for (const m of own.slice(0, 40)) {
    lines.push(`- ${sentence(m.statement)}`);
    lines.push(`    Why: ${m.reason || 'not stated'}`);
    lines.push(`    Said by: ${saidBy(m)}, ${decidedOnLabel(m.decidedOn) || m.createdAt.slice(0, 16).replace('T', ' ')}${m.source.quote ? ` — "${clip(m.source.quote, 100)}"` : ''}`);
    lines.push(`    Applies to: ${m.scope.paths.length ? m.scope.paths.join(', ') : 'the whole project'}${m.expires.length ? ` · Ends: ${m.expires.map(describeExpiry).join(' or ')}` : ''}`);
    const lvl = effectiveLevel(m, doc.config);
    lines.push(`    ${m.enforce ? (m.enforce.kind === 'avoid_command' ? 'Held once before the failing form runs' : lvl === 'block' ? 'Blocks an action that breaks it' : canBlock(m) ? 'Reminds on the first break, then blocks' : 'Reminds only (not confirmed as the user\'s words)') : 'Reminds only (no checkable rule)'}${m.enforcement.violations ? ` · broken ${m.enforcement.violations}x` : ''}${m.idle >= (doc.config.idleSessions || 20) ? ` · has not come up in ${m.idle} sessions` : ''} · id: ${m.id}`);
  }
  if (own.length > 40) lines.push(`…and ${own.length - 40} more (engram recall lists them all).`);
  if (pending.length) lines.push('', 'Written down, not yet in force:', ...pending.map((m) => `- [${m.id}] ${clip(m.statement, 140)} (${m.provisional.by === 'learner' ? 'a likely lesson: keep or dismiss it' : 'in force when the turn ends unless dismissed'})`));
  const open = openConflicts(doc);
  if (open.length) lines.push('', 'Contradictions nobody settled:', ...open.slice(0, 5).map(([a, b]) => `- [${a.id}] "${clip(a.statement, 70)}" vs [${b.id}] "${clip(b.statement, 70)}"`));
  if (written.length) lines.push('', `Also tracked: ${written.length} line${written.length === 1 ? '' : 's'} of the project's own instruction files (${[...new Set(written.map((m) => String(m.source.by).replace(/:\d+$/, '')))].slice(0, 4).join(', ')}).`);
  return lines.join('\n');
}

/** Keep a provisional record as a rule in force; or say that two contradicting rules both stand. */
export function keepOp({ id, alongside = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  loadKnownValues(root);
  const doc = load(root);
  const m = doc.memories.find((x) => x.id === String(id || ''));
  if (!m) return `No record with id ${id || '(none given)'}.`;
  if (alongside) {
    let ok = false;
    transact(root, (d) => {
      const a = d.memories.find((x) => x.id === m.id), b = d.memories.find((x) => x.id === String(alongside));
      if (!a || !b) return;
      a.standsWith = [...new Set([...(a.standsWith || []), b.id])]; b.standsWith = [...new Set([...(b.standsWith || []), a.id])];
      for (const x of [a, b]) x.history.push({ rev: x.rev, at: nowIso(), change: 'stands_with', note: x === a ? b.id : a.id });
      ok = true;
    });
    return ok ? `Settled: [${m.id}] and [${alongside}] both stand. The contradiction is not brought up again.` : `No record with id ${alongside}.`;
  }
  if (!isProvisional(m)) return isEffective(m) ? `[${m.id}] is already a rule in force.` : `[${m.id}] is ${m.lifecycle.state}; it cannot be kept. Record it again if it applies.`;
  const r = keepRecords(root, (x) => x.id === m.id, 'kept');
  const k = r.kept[0];
  if (!k) return `[${m.id}] could not be kept.`;
  const lines = [k.action === 'merged' ? `[${m.id}] says the same as [${k.m.id}], which is already in force; they are one rule now.` : `Kept: [${k.m.id}] "${clip(k.m.statement, 140)}" is now in force.`];
  if (k.superseded.length) lines.push(`It replaced: ${k.superseded.join(', ')}.`);
  if (r.edits.length) lines.push('The project instructions were updated to match:', ...r.edits.map((e) => `- ${e.file}:${e.line} now reads: "${clip(e.text, 140)}"`));
  for (const [a, b] of openConflicts(r.doc).filter(([a, b]) => a.id === k.m.id || b.id === k.m.id)) lines.push(conflictText(a, b));
  return lines.join('\n');
}

/** Drop a provisional record: it was about the task at hand, not a rule. */
export function dismissOp({ id } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  const m = load(root).memories.find((x) => x.id === String(id || ''));
  if (!m) return `No record with id ${id || '(none given)'}.`;
  if (!isProvisional(m)) return `[${m.id}] is ${isEffective(m) ? 'a rule in force' : m.lifecycle.state}, not something waiting to be kept. To stop applying it use retire; to delete it use forget (only when the user asks).`;
  transactPurge(root, (d) => { libForget(d, m.id); });
  writeMemoryMd(root, load(root));
  return `Dismissed [${m.id}]: it was not kept and nothing of it remains.`;
}

/** Hold a diff (default: what is staged) against the rules in force. {text, code}. */
export function checkOp({ diff = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  let text = diff;
  if (text == null) {
    text = stagedDiff(root);
    if (text == null) return { text: 'engram: this is not a git repository; pass a diff with --diff <file> or --diff -.', code: 2 };
  }
  return checkDiff(load(root), root, text);
}

export function installHookOp({ cli } = {}, { cwd } = {}) {
  return installGitHook(projectRoot(cwd), cli);
}

/** Team memory through git: one committed file per rule under .engram/shared/. Off unless turned on. */
export function shareOp({ mode = 'status' } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  loadKnownValues(root);
  if (mode === 'on') {
    setSharing(root, true);
    const n = exportShared(root, load(root));
    return `Sharing is on. ${n} rule file${n === 1 ? '' : 's'} written to .engram/shared/ (one per rule; only the user's own confirmed rules and learned lessons). Commit that folder and .engram/.gitignore: teammates with ENGRAM get the rules at their next session, announced once with the author's name. Everything else in .engram/ stays local.`;
  }
  if (mode === 'off') { setSharing(root, false); return 'Sharing is off. .engram/ is local again and .engram/shared/ was removed from the working tree (commit that removal to stop sharing with the team).'; }
  const on = sharingOn(root);
  const doc = load(root);
  return on ? `Sharing is on: ${doc.memories.filter((m) => m.source.role === 'team' && isEffective(m)).length} rule(s) in force came from teammates through git. Turn it off with /engram:share off.`
    : 'Sharing is off: memory stays on this machine. /engram:share on writes one file per rule to .engram/shared/ for you to commit.';
}

/** Optional generated views: a section of CLAUDE.md and one rules file per folder. Off unless turned on. */
export function publishOp({ mode = 'status' } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  loadKnownValues(root);
  if (mode === 'on' || mode === 'off') {
    const doc = transact(root, (d) => { d.config.publish = mode === 'on'; return d; });
    const changed = publish(root, doc);
    return mode === 'on'
      ? `Publishing is on.${changed.length ? ` Written: ${changed.join(', ')}.` : ' Nothing to write yet.'} CLAUDE.md gets a section between ${GENERATED_START} and ${GENERATED_END} (at most 12 project-wide rules); each folder with rules of its own gets .claude/rules/engram-<folder>.md. Only those spans are ever rewritten.`
      : `Publishing is off.${changed.length ? ` Removed: ${changed.join(', ')}.` : ''} The rules themselves are unchanged.`;
  }
  return load(root).config.publish === true ? 'Publishing is on: CLAUDE.md carries a generated section and .claude/rules/ one file per folder. Turn it off with /engram:publish off.' : 'Publishing is off: ENGRAM tells Claude the rules through hooks only. /engram:publish on also writes them into CLAUDE.md (a marked section) and .claude/rules/.';
}

/** Settings a person may change from a shell. Not offered to Claude as a tool: they loosen or tighten its own guard rails. */
const SETTINGS = {
  holdFirstWrite: ['bool', 'hold the first change in a folder with rules of its own, and a command known to fail, once before it runs'],
  editInstructionFiles: ['bool', 'rewrite a line of CLAUDE.md / AGENTS.md / .claude/rules in place when a newer rule replaces it or git shows the file it names was renamed'],
  blockAfterViolations: ['int', 'how many times a rule may be broken before the next break is blocked'],
  idleSessions: ['int', 'point out a rule that has not come up in this many sessions'],
};
export function configOp({ key = null, value = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  const show = (c) => Object.entries(SETTINGS).map(([k, [, what]]) => `${k} = ${c[k]}\n    ${what}`).join('\n');
  if (!key) return `${show(load(root).config)}\nChange one with: engram config <name> <value>   (sharing and publishing: engram share on|off, engram publish on|off)`;
  const def = SETTINGS[key];
  if (!def) return `engram: no setting named ${key}. Settings: ${Object.keys(SETTINGS).join(', ')}.`;
  if (value == null) return `${key} = ${load(root).config[key]}`;
  let v;
  if (def[0] === 'bool') { if (!/^(on|off|true|false)$/i.test(String(value))) return `engram: ${key} takes on or off.`; v = /^(on|true)$/i.test(String(value)); }
  else { v = Number(value); if (!Number.isInteger(v) || v < 1 || v > 1000) return `engram: ${key} takes a whole number from 1 to 1000.`; }
  transact(root, (d) => { d.config[key] = v; });
  return `${key} = ${v}`;
}

export { projectRoot, load, predicateMatch };
