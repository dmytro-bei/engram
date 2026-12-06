// Cognitive orchestrator: the operations hooks, the MCP server and the CLI share.
// Each operation decides which roles it needs; none runs all of them.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { projectRoot, storeDir, load, transact, transactPurge, safeWriteJson, safeWriteText, SecretRejected, withLock } from './core/store.mjs';
import { loadKnownValues, scanValue } from './security/firewall.mjs';
import { isEffective, transition, ValidationError, cleanEnforce, buildRecord, decidedOnLabel } from './core/schema.mjs';
import { readJson, nowIso, clip, normalizeStatement, relToRoot, extractPaths, matchesAny } from './core/util.mjs';
import { remember as libRemember, settleProvenance, forget as libForget, similarity, replacedWord } from './cognition/librarian.mjs';
import { reconcile, decay, checkExpiry, scopePathExists } from './cognition/validator.mjs';
import { rank, buildQuery, renderList, renderMemory, describeExpiry, inModelContext } from './cognition/navigator.mjs';
import { evaluate, denyMessage, warnMessage, describeAction, predicateMatch, effectiveLevel, canBlock } from './cognition/guardian.mjs';
import { classifyPrompt, recentUserTexts, verifyFromUser, claudeMdRules, predicateFromText } from './cognition/observer.mjs';
import { onFailure, onSuccess, resolveEpisode, storeLesson, noteRepeatedFailure, describeFailure } from './cognition/learner.mjs';
import { signature, runsCommand, exitProbe, isReadOnly } from './core/shell.mjs';
import { buildTwin, twinLine } from './core/twin.mjs';

export const REMEMBER_TOOL_RE = /^mcp__plugin_[A-Za-z0-9_-]+_engram__remember$/;
export const ENGRAM_TOOL_RE = /^mcp__plugin_[A-Za-z0-9_-]+_engram__/;
export const EXCEPTION_TOOL_RE = /^mcp__plugin_[A-Za-z0-9_-]+_engram__exception$/;

const normWords = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/**
 * One-off exception asked for by Claude through the exception tool. Language-independent checks only:
 * the quote must be in the user's latest message, and the target must be exactly what the rule protects.
 * Whether those words grant an exception is Claude's reading; the quote is kept in the rule's history.
 */
export function grantException(root, sess, { id, path: p, command, quote } = {}, lastUserText) {
  const doc = load(root);
  const rule = doc.memories.find((m) => m.id === String(id || '') && isEffective(m) && m.enforce);
  if (!rule) return { ok: false, why: `there is no active enforced rule ${id || '(no id)'}.` };
  const q = normWords(quote);
  if (!q || !lastUserText || !normWords(lastUserText).includes(q)) return { ok: false, why: 'the quote is not in the user\'s latest message. Only the user can allow an exception, in their own words.' };
  if (!scanValue(quote).ok) return { ok: false, why: 'the quote looks like it holds a secret; quote only the words that allow the exception.' };
  const e = rule.enforce;
  sess.exceptionFor = []; sess.exceptionPaths = []; sess.exceptionCommands = [];
  let target;
  if (e.paths?.length) {
    const rel = p ? relToRoot(root, String(p)) : null;
    if (!rel || !(matchesAny(rel, e.paths) || matchesAny(`${rel}/x`, e.paths))) return { ok: false, why: `give the exact file the user allowed, inside ${e.paths.join(', ')}.` };
    const dir = fs.statSync(path.resolve(root, rel), { throwIfNoEntry: false })?.isDirectory();
    sess.exceptionPaths = [dir ? `${rel.replace(/\/$/, '')}/` : rel];
    target = rel;
  } else if (e.kind === 'forbid_command' || e.kind === 'require_before') {
    const cmds = [...(e.commands || []), ...(e.command ? [e.command] : [])];
    if (!command || !cmds.some((c) => runsCommand(String(command), c))) return { ok: false, why: `give the exact command line the user allowed (one that runs ${cmds.map((c) => `\`${c}\``).join(', ')}).` };
    sess.exceptionCommands = [String(command)];
    target = `\`${clip(command, 80)}\``;
  } else return { ok: false, why: 'this rule has no single target an exception can name.' };
  sess.exceptionFor = [rule.id];
  sess.exceptionGrant = eventKey(crypto.randomUUID());
  transact(root, (d) => { const m = d.memories.find((x) => x.id === rule.id); if (m) m.history.push({ rev: m.rev, at: nowIso(), change: 'exception_granted', note: clip(`"${quote}" for ${target}`, 160) }); });
  return { ok: true, rule, target };
}

export function exceptionOp(args = {}) {
  return `Request recorded for [${args.id || '?'}]. ENGRAM now checks that the quote is in the user's latest message and that the target is what the rule protects; its note after this call says whether the exception was granted. Without a grant the rule applies as usual.`;
}

// ───────────────────────── sessions (sanitized, per session) ─────────────────────────
const sid = (s) => String(s || 'nosession').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'nosession';
const sessFile = (root, s) => path.join(storeDir(root), 'sessions', `${sid(s)}.json`);

export function loadSession(root, s) {
  return readJson(sessFile(root, s), null) || { id: sid(s), startedAt: nowIso(), injected: [], failures: [], actions: [], ran: [], seq: 0 };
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

function readClaudeMd(root) {
  const out = [];
  const seen = new Set();
  const add = (file, { inContext, dir = '', depth = 0 }) => {
    const norm = path.posix.normalize(file.replace(/\\/g, '/'));
    if (seen.has(norm) || norm.startsWith('..') || out.length >= MAX_RULE_FILES) return;
    let text;
    try { const abs = path.join(root, norm); if (!fs.statSync(abs).isFile()) return; text = fs.readFileSync(abs, 'utf8').slice(0, 200000); } catch { return; }
    seen.add(norm);
    out.push({ file: norm, text, inContext, scope: dir ? [`${dir}/**`] : [] });
    // Follow imports up to 4 levels (Claude Code follows 5); an imported file inherits the importer's context and scope.
    if (depth < 4) for (const imp of importsOf(text)) add(path.posix.join(path.posix.dirname(norm), imp), { inContext, dir, depth: depth + 1 });
  };
  for (const f of CLAUDE_MD_FILES) add(f, { inContext: true });
  try { for (const n of fs.readdirSync(path.join(root, '.claude/rules')).sort()) if (n.endsWith('.md')) add(`.claude/rules/${n}`, { inContext: true }); } catch { /* none */ }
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
        continue;
      }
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
  for (const { file, text } of files) {
    text.split(/\r?\n/).forEach((line, i) => {
      const t = line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim();
      if (t.length < 8) return;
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
    ? `- ${c.file}:${c.line} still says "${c.text}", but that was replaced by [${c.by.id}] "${c.by.statement}". Propose editing that line to the new rule (do not add a second, contradicting line).`
    : `- ${c.file}:${c.line} still says "${c.text}", which ${c.m.lifecycle.state === 'expired' ? `expired (${clip(c.m.lifecycle.reason, 80)})` : 'no longer applies'}. Propose removing it.`);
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
}

const INSTRUCTIONS = `How this memory works: ENGRAM records knowledge through the MCP tool "remember" (server "engram").
- When the user states, even in passing, a decision, preference, convention, constraint, temporary rule or correction that should outlive this session, call remember once, then carry on. Include: statement (one imperative line in the user's language), reason (the user's why, if given), type, subject (reuse an existing subject key for the same topic), by (who said it, if named), decidedOn (when it was decided, if stated: YYYY-MM-DD, resolving "last Monday" against today), quote (the user's exact words), aliases (3-5 search terms the user would use, including terms in other languages used in the project), scope.paths for folder-specific rules, expires for conditional rules ("until feature/x is merged" -> {kind:"branch_merged", branch:"feature/x"}; dates -> {kind:"date", at}), enforce for checkable rules (protect_path / forbid_command / forbid_content / require_before), evidence for facts tied to a file or dependency.
- If it replaces an earlier memory, pass supersedes:[id] — never leave two contradicting rules. If the user corrects you or says a rule was broken again, in any language, call remember: the same rule with violation:true, or the corrected rule with type "correction" and supersedes:[id].
- If the user explicitly allows breaking an enforced rule once (any language), call the exception tool before the action with the rule id, the exact path or command, and their words as quote.
- Do not record one-off task steps. Never put secret values in memory: name the variable or file, never its value.`;

// ───────────────────────── hook operations ─────────────────────────
export function sessionStart(input) {
  const root = projectRoot(input.cwd);
  loadKnownValues(root);
  cleanupSessions(root);
  const files = readClaudeMd(root);
  let changes = [], retiredLines = [], conflicts = [];
  const doc = transact(root, (d) => {
    retiredLines = syncWrittenRules(d, root, files);
    changes = [...reconcile(d, root), ...decay(d)];
    d.lastReconcileAt = nowIso();
    conflicts = claudeMdConflicts(d, files);
    return d;
  });
  let twin = null;
  try { twin = buildTwin(root); safeWriteJson(root, 'twin.json', { builtAt: nowIso(), ...twin }); } catch { /* optional */ }
  writeMemoryMd(root, doc);

  const sess = input.source === 'resume' ? loadSession(root, input.session_id) : { ...loadSession(root, input.session_id), injected: [] };
  const budget = doc.config.contextBudgetChars || 4000;
  const live = doc.memories.filter((m) => isEffective(m) && !inModelContext(m));
  const global = live.filter((m) => !m.scope.paths.length && !m.scope.keywords.length && !m.trigger && m.type !== 'lesson')
    // What fits the budget first: the user's explicit words, then what proved useful, then the newest.
    .sort((a, b) => (b.source.authority === 'explicit') - (a.source.authority === 'explicit') || (b.usage || 0) - (a.usage || 0) || b.createdAt.localeCompare(a.createdAt));
  const lessons = live.filter((m) => m.type === 'lesson');
  const scoped = live.filter((m) => m.scope.paths.length || (m.scope.keywords.length && m.type !== 'lesson'));
  const out = ['## ENGRAM project memory', 'Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user\'s current instructions win.'];
  if (twin) { const tl = twinLine(twin); if (tl) out.push(`Project: ${tl}`); }
  const shown = changes.filter((c) => c.change !== 'active');
  if (shown.length || retiredLines.length) {
    out.push('', 'Changed since the last session:');
    for (const c of shown.slice(0, 8)) out.push(`- [${c.id}] ${c.change.toUpperCase().replace('_', ' ')}: "${clip(c.m.statement, 120)}" — ${clip(c.why || c.m.lifecycle.reason, 160)}.${c.change === 'expired' ? ' It no longer applies; do not follow it.' : c.change === 'needs_verification' ? ' Check with the user before relying on it.' : ''}`);
    for (const m of retiredLines.slice(0, 3)) out.push(`- [${m.id}] retired: the CLAUDE.md line "${clip(m.statement, 80)}" was removed.`);
  }
  const shownIds = [];
  if (global.length) { const r = renderList(global, Math.floor(budget * 0.55)); out.push('', 'Project-wide:', ...r); shownIds.push(...r.ids); }
  if (lessons.length) { const r = renderList(lessons.slice(-6), Math.floor(budget * 0.2)); out.push('', 'Lessons learned (repeated before the matching command):', ...r); shownIds.push(...r.ids); }
  if (scoped.length) {
    const areas = {};
    for (const m of scoped) for (const k of (m.scope.paths.length ? m.scope.paths : m.scope.keywords.map((k) => `"${k}" tasks`))) areas[k] = (areas[k] || 0) + 1;
    out.push('', `Scoped memories, brought up only when you work there: ${Object.entries(areas).slice(0, 10).map(([k, n]) => `${k} (${n})`).join(', ')}.`);
  }
  if (conflicts.length) { out.push('', 'CLAUDE.md needs a cleanup (outdated lines):'); out.push(...conflictNotes(conflicts).slice(0, 5)); }
  const enforced = doc.memories.filter((m) => isEffective(m) && m.enforce && effectiveLevel(m, doc.config) === 'block');
  if (enforced.length) out.push('', `Enforced (actions breaking these are blocked): ${enforced.map((m) => `[${m.id}] ${clip(m.statement, 70)}`).join('; ')}`);
  out.push('', INSTRUCTIONS);
  sess.injected = [...new Set([...(sess.injected || []), ...shownIds])];
  saveSession(root, sess);
  return { root, context: out.join('\n') };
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
  loadKnownValues(root);
  const { doc, changes } = maybeReconcile(root);
  const sess = loadSession(root, input.session_id);
  const prompt = String(input.prompt || '');
  const cls = classifyPrompt(prompt);
  sess.flagged = cls.decision || cls.correction;
  sess.strongDecision = !!(cls.strong || cls.correction);
  // A one-off exception the user grants in this request ("just this once, edit src/pricing/x")
  // is not a violation. It names the rule's target; it ends with the next prompt.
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
  const out = [];
  for (const c of changes.filter((x) => x.change !== 'active')) out.push(`ENGRAM: [${c.id}] is now ${c.change.replace('_', ' ')} — "${clip(c.m.statement, 100)}" (${clip(c.why, 120)}).`);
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
  if (cls.correction) out.push('ENGRAM: the user may be correcting a repeated mistake. If it restates an existing rule, call remember with that rule and violation:true (repeated violations make ENGRAM block the action next time). If it is a new rule, record it.');
  else if (cls.decision) out.push('ENGRAM: this message may set a lasting decision, rule or preference. If so, record it with the remember tool (reason, scope, end condition, quote) before or while doing the task; if it is a one-off instruction, ignore this.');
  saveSession(root, sess);
  markUsed(root, shownIds);
  return { root, context: out.join('\n') };
}

// Real tool-use ids ("toolu_01…") are long random strings the firewall rightly treats as
// token-like, so only a short hash of the id is kept to recognise a repeated delivery.
const eventKey = (id) => `v:${crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 12)}`;

export function preTool(input) {
  const root = projectRoot(input.cwd);
  const tool = input.tool_name;
  if (ENGRAM_TOOL_RE.test(tool || '')) return { root };
  loadKnownValues(root);
  let doc = load(root);
  const sess = loadSession(root, input.session_id);
  // The same tool call delivered twice is judged once (its violation was already counted).
  if (input.tool_use_id && doc.seenEvents.includes(eventKey(input.tool_use_id))) return { root };
  let res = evaluate(doc, root, tool, input.tool_input || {}, sess);
  // A rule must stop blocking the moment its condition is met: re-verify before denying.
  if (res.denies.length) {
    let expired = false;
    for (const { m } of res.denies) for (const e of m.expires) if (checkExpiry(root, e).state === 'met') expired = true;
    if (expired) {
      doc = transact(root, (d) => { reconcile(d, root); d.lastReconcileAt = nowIso(); return d; });
      writeMemoryMd(root, doc);
      res = evaluate(doc, root, tool, input.tool_input || {}, sess);
    }
  }
  const out = { root };
  const a = res.action;
  const episode = { tool, paths: a.paths.slice(0, 3), sig: a.command ? signature(a.command) : null, at: nowIso() };
  if (scanValue(episode).ok === false) { episode.sig = null; }
  // Consume the grant under the store lock so parallel tool calls cannot share it.
  const grant = sess.exceptionGrant;
  const sessionKey = grant && eventKey(`exception-session:${sess.id}`);
  const exc = new Set(grant && doc.consumedExceptions?.[sessionKey] !== grant ? sess.exceptionFor : []);
  const targets = sess.exceptionPaths || [];
  const cmdTargets = sess.exceptionCommands || [];
  const sameCmd = (x, y) => String(x || '').trim().replace(/\s+/g, ' ') === String(y || '').trim().replace(/\s+/g, ' ');
  for (const { m } of [...res.denies, ...res.warns]) {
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
  const excused = [...res.denies, ...res.warns].filter((x) => exc.has(x.m.id));
  const excuseNote = [];
  if (excused.length && res.denies.every((x) => exc.has(x.m.id)) && transact(root, (d) => {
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
  })) {
    res.denies = res.denies.filter((x) => !exc.has(x.m.id));
    res.warns = res.warns.filter((x) => !exc.has(x.m.id));
    res.decision = res.denies.length ? 'deny' : res.warns.length ? 'warn' : 'allow';
    excuseNote.push(`ENGRAM: the user explicitly allowed an exception for this action, so it is not counted as breaking ${excused.map((x) => `[${x.m.id}] "${clip(x.m.statement, 80)}"`).join(', ')}. The rule applies to subsequent actions.`);
  }
  if (res.decision === 'deny') {
    out.deny = denyMessage(res.denies);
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
  const ctx = [...excuseNote];
  if (res.warns.length) {
    ctx.push(warnMessage(res.warns));
    const ids = res.warns.map((x) => x.m.id);
    const evKey = eventKey(input.tool_use_id || `${tool}:${episode.paths.join(',')}:${episode.sig}:${Date.now()}`);
    transact(root, (d) => {
      if (d.seenEvents.includes(evKey)) return; // the same tool call is counted once
      d.seenEvents.push(evKey);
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
  // Context for this exact moment: rules scoped to the target file, lessons for this command.
  // A lesson for this exact command is repeated right before it runs, even if it was shown at session start.
  const triggered = new Set(doc.memories.filter((m) => m.trigger && a.command && runsCommand(a.command, m.trigger.command)).map((m) => m.id));
  // A read-only command cannot break a rule that only protects writes: `ls -la config` gets no
  // reminder about "never edit config/prices.json".
  const writeOnly = a.kind === 'bash' && a.command && isReadOnly(a.command)
    ? doc.memories.filter((m) => m.enforce?.kind === 'protect_path' && !m.enforce.mode).map((m) => m.id) : [];
  const hits = rank(doc, buildQuery({ paths: a.paths, tool, command: a.command }), {
    exclude: new Set([...(sess.injected || []).filter((id) => !triggered.has(id)), ...res.warns.map((w) => w.m.id), ...writeOnly]), limit: 4, minScore: 3,
  });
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
    const g = grantException(root, sess, input.tool_input || {}, recentUserTexts(input.transcript_path, 1)[0]);
    saveSession(root, sess);
    out.context = g.ok
      ? `ENGRAM: exception granted for the next matching action only: [${g.rule.id}] "${clip(g.rule.statement, 80)}" on ${g.target}. The rule applies again after that action, and the exception is logged in the rule's history.`
      : `ENGRAM: no exception granted — ${g.why} Follow the rule, or ask the user.`;
    return out;
  }
  if (REMEMBER_TOOL_RE.test(tool)) {
    const ids = [...new Set((JSON.stringify(input.tool_response || '').match(/\b(?:mem|les)_[0-9a-f]{8}\b/g) || []))];
    sess.rememberedThisTurn = true;
    saveSession(root, sess);
    if (!ids.length) return out;
    const ti = input.tool_input || {};
    if (ti.source === 'claude') return out;
    const texts = recentUserTexts(input.transcript_path);
    const v = verifyFromUser(texts, ti.quote, ti.statement);
    let settled = null;
    transact(root, (d) => { settled = settleProvenance(d, ids[0], v.verified, v.verified && v.quote && scanValue(v.quote).ok ? v.quote : null); });
    writeMemoryMd(root, load(root));
    if (settled) out.context = v.verified
      ? `ENGRAM: [${ids[0]}] matched the user's own words — stored as the user's explicit ${settled.type}${settled.enforce ? (settled.enforcement.requested === 'block' ? '; its rule now blocks any matching action' : '; its rule can escalate to blocking if broken') : ''}.`
      : `ENGRAM: [${ids[0]}] could not be traced to the user's own words, so it is stored as an unconfirmed inference (advisory only, never enforced). If the user did say it, ask them to confirm.`;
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
    onSuccess(sess, { kind: 'bash', command: cmd });
    const cand = resolveEpisode(sess, cmd);
    saveSession(root, sess);
    if (cand) {
      let r = null;
      try { r = transact(root, (d) => storeLesson(d, cand, sess.id)); } catch (e) { if (!(e instanceof SecretRejected)) throw e; }
      if (r) {
        writeMemoryMd(root, load(root));
        out.context = `ENGRAM learned from this failure and retry: [${r.record.id}] ${r.record.statement} It will be shown before \`${cand.trigger.command}\` in future sessions. If the real cause was different, correct it with the remember tool (type lesson, supersedes ${r.record.id}).`;
      }
    }
    return out;
  }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    onSuccess(sess, describeAction(root, tool, input.tool_input || {}));
    saveSession(root, sess);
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

export function stop(input) {
  const root = projectRoot(input.cwd);
  const sess = loadSession(root, input.session_id);
  // Only a strong signal ("from now on", "never", "we decided", a correction) is worth an extra turn;
  // weaker cues already got a hint with the prompt. An unneeded nudge costs the user an extra reply.
  if (!sess.flagged || !sess.strongDecision || sess.rememberedThisTurn || sess.stopNudged || input.stop_hook_active) return { root };
  sess.stopNudged = true;
  saveSession(root, sess);
  return {
    root,
    block: 'ENGRAM: the user\'s last message looked like it set a lasting decision, rule or preference, and nothing was recorded. '
      + 'If it is one, call the engram remember tool now (statement, reason, type, scope, expires, quote). If it was a one-off instruction, end your turn now without another message.',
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
  let r;
  try {
    r = transact(root, (d) => {
      const scan = scanValue(args);
      if (!scan.ok) throw new SecretRejected(scan.reason, scan.field);
      const res = libRemember(d, args, { authority: fromUser ? 'claimed' : 'inferred', role: fromUser ? 'user' : 'claude' });
      const rec = res.record;
      // Which scope paths exist now: only those can later be reported as "no longer exists".
      if (['created', 'superseded'].includes(res.action)) rec.scope.existed = rec.scope.paths.filter((p) => scopePathExists(root, p));
      // An end condition that is already met: the rule never applies, say so now (not at the next session).
      if (rec.expires?.length && isEffective(rec)) {
        const met = rec.expires.map((e) => checkExpiry(root, e)).find((x) => x.state === 'met');
        if (met && transition(rec, 'expired', met.evidence)) { d.counters.expired++; res.alreadyMet = met.evidence; }
      }
      return res;
    });
  } catch (e) {
    if (e instanceof SecretRejected) return { ok: false, text: `ENGRAM refused to store this: ${e.message}. Nothing was written. Restate it without the value (for example: "the API key is read from STRIPE_KEY in .env").` };
    if (e instanceof ValidationError) return { ok: false, text: `ENGRAM could not store this: ${e.message}` };
    throw e;
  }
  const doc = load(root);
  writeMemoryMd(root, doc);
  const m = r.record;
  const lines = [`id: ${m.id}`, `${r.action}: ${renderMemory(m)}`];
  if (r.alreadyMet) lines.push(`This end condition is already met (${clip(r.alreadyMet, 140)}), so the rule was stored as expired and will not be applied. Tell the user; if they meant a different condition, call remember again with it.`);
  if (r.superseded.length) lines.push(`Replaced (no longer applies): ${r.superseded.join(', ')}`);
  const contra = isEffective(m) ? contradicted(doc, m, args.quote) : [];
  if (contra.length) lines.push(`These still say what the new rule replaces (${contra.word}). If it replaces them, call remember again with supersedes:[ids] — for a CLAUDE.md/AGENTS.md line, ENGRAM will then propose editing that line:`, ...contra.map((x) => `- [${x.id}]${x.source.role === 'claude_md' ? ` ${x.source.by}` : ''} ${clip(x.statement, 120)}`));
  if (r.related.length) lines.push('Related memories (if the new one replaces any, call remember again with supersedes:[id]):', ...r.related.map((x) => `- [${x.id}] ${x.statement}`));
  if (m.enforce) {
    const now = m.enforcement.requested === 'block';
    lines.push(`Enforcement: ${m.enforce.kind}${m.enforce.mode ? ` (${m.enforce.mode})` : ''} — ${now ? 'blocks immediately' : `reminds on the first break, blocks after ${doc.config.blockAfterViolations} violation(s)`} once confirmed as the user's words.`);
    if (!now && isEffective(m) && firstBreakIsDamage(m, args.quote)) lines.push('Warning: for this rule the first break may already do the damage (the action cannot be undone, or the user said "never"/"block"). Ask the user whether to block it from the start; if yes, call the policy tool with {id, block:true}.');
  }
  else if (['constraint', 'temporary_constraint', 'convention', 'anti_pattern'].includes(m.type)) lines.push('Note: no enforce predicate, so ENGRAM can remind but never block. Add enforce if the rule is checkable (protect_path, forbid_command, forbid_content, require_before).');
  const conflicts = claudeMdConflicts(doc, readClaudeMd(root));
  if (conflicts.length) lines.push('CLAUDE.md now contradicts memory — propose this edit to the user:', ...conflictNotes(conflicts));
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
  }
  return lines.join('\n');
}

export function policyOp({ id, block = null, kind = null, paths = null, mode = null, commands = null, contains = null, command = null, prerequisite = null } = {}, { cwd } = {}) {
  const root = projectRoot(cwd);
  let msg = `No memory with id ${id}.`;
  transact(root, (d) => {
    const m = d.memories.find((x) => x.id === id);
    if (!m) return;
    if (kind) {
      const e = cleanEnforce({ kind, paths, mode, commands, contains, command, prerequisite });
      if (!e) { msg = 'Invalid rule predicate.'; return; }
      m.enforce = e; if (m.enforcement.level === 'none') m.enforcement.level = 'advisory';
    }
    // Keep the stored level in step with what the guardian will do, so status and memory.json agree.
    if (block === true) { m.enforcement.requested = 'block'; if (canBlock(m)) m.enforcement.level = 'block'; }
    if (block === false) { m.enforcement.requested = null; m.enforcement.violations = 0; m.enforcement.level = m.enforce ? 'advisory' : 'none'; }
    m.rev++; m.history.push({ rev: m.rev, at: nowIso(), change: 'policy', note: `${kind || ''} ${block === true ? 'block' : block === false ? 'reset to advisory' : ''}`.trim() });
    msg = `[${m.id}] rule: ${JSON.stringify(m.enforce)} · level now ${effectiveLevel(m, d.config)}${['explicit', 'written'].includes(m.source.authority) ? '' : ' (advisory only: not confirmed as the user\'s words)'}`;
  });
  return msg;
}

export { projectRoot, load, predicateMatch };
