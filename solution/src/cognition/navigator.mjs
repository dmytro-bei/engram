// Navigator: selects the few memories that matter right now and renders them compactly.
// Pipeline: validity filter -> scope gate (paths / keywords / tools / command trigger)
// -> lexical relevance -> authority & usage weighting -> token budget.
import { isEffective, decidedOnLabel } from '../core/schema.mjs';
import { tokenize, matchesAny, extractPaths, clip, globToRegExp } from '../core/util.mjs';
import { runsCommand } from '../core/shell.mjs';

const AUTH_W = { explicit: 1.0, written: 0.9, claimed: 0.6, observed: 0.6, inferred: 0.3 };

// Folder names too generic to mean "the user is talking about this area".
const GENERIC_DIRS = new Set(['src', 'lib', 'app', 'apps', 'packages', 'pkg', 'test', 'tests', 'spec', 'internal', 'cmd', 'source', 'code', 'main', 'common', 'shared']);
function pathTokens(globs) {
  return new Set(globs.flatMap((g) => g.split('/').filter((s) => s && !/[*?{]/.test(s))).map((s) => s.toLowerCase().replace(/\.[a-z0-9]+$/, ''))
    .filter((s) => !GENERIC_DIRS.has(s)));
}

/** Gate + score one memory against a query. Returns {score, why} or null (excluded). */
export function scoreMemory(m, q, df = {}, n = 1, { gate = true } = {}) {
  const why = [];
  let score = 0;
  const qTokens = q.tokens || new Set();
  // Command trigger (lessons): strongest signal.
  if (m.trigger?.command && q.command && runsCommand(q.command, m.trigger.command)) { score += 10; why.push(`you are about to run \`${m.trigger.command}\``); }
  // Path scope is a hard gate.
  if (m.scope.paths.length) {
    const hit = (q.paths || []).find((p) => matchesAny(p, m.scope.paths));
    if (hit) { score += 6; why.push(`applies to ${hit}`); }
    else {
      const pt = pathTokens(m.scope.paths);
      const mention = [...pt].find((t) => t.length > 2 && qTokens.has(t));
      const mentionedGlob = (q.mentioned || []).find((p) => m.scope.paths.some((g) => globToRegExp(g).test(p) || p.startsWith(g.replace(/\/?\*.*$/, ''))));
      if (mentionedGlob) { score += 4; why.push(`you mentioned ${mentionedGlob}`); }
      else if (mention && !q.paths?.length) { score += 2; why.push(`task mentions "${mention}"`); }
      else if (!score && gate) return null;
    }
  }
  if (m.scope.tools.length && q.tool && !m.scope.tools.includes(q.tool)) return null;
  if (m.scope.keywords.length) {
    const kw = m.scope.keywords.find((k) => qTokens.has(k) || tokenize(k).some((t) => qTokens.has(t)));
    if (kw) { score += 2; why.push(`task is about "${kw}"`); }
    else if (!score && !m.scope.paths.length && gate) return null;
  }
  // Lexical relevance (idf-weighted overlap).
  const mt = new Set(tokenize(`${m.subject} ${m.statement} ${m.reason || ''} ${m.scope.keywords.join(' ')} ${(m.aliases || []).join(' ')}`));
  let lex = 0; const shared = [];
  for (const t of mt) if (qTokens.has(t)) { lex += Math.log(1 + n / (1 + (df[t] || 0))); shared.push(t); }
  if (lex > 0) { score += lex; if (!why.length) why.push(`matches "${shared.slice(0, 3).join('", "')}"`); }
  if (!score) return null;
  score *= 0.6 + 0.4 * (AUTH_W[m.source.authority] ?? 0.3);
  if (m.lifecycle.state === 'needs_verification') score *= 0.7;
  return { score, why };
}

export function buildQuery({ text = '', paths = [], tool = null, command = null } = {}) {
  const mentioned = extractPaths(text);
  return { tokens: new Set(tokenize(`${text} ${paths.join(' ')} ${command || ''}`)), paths, mentioned, tool, command };
}

/** A written rule from a file Claude Code already loads (CLAUDE.md and its imports): repeating it wastes context. */
export const inModelContext = (m) => m.source.role === 'claude_md' && m.source.inContext !== false;

// gate:false is for an explicit search (the recall tool): scope decides when a memory is brought up
// unasked, not whether a direct search can find it.
export function rank(doc, query, { minScore = 1.2, limit = 6, exclude = new Set(), includeWritten = false, gate = true } = {}) {
  const live = doc.memories.filter((m) => isEffective(m) && !exclude.has(m.id) && (includeWritten || !inModelContext(m)));
  // Term rarity is measured over the whole store, so excluding already-shown memories does not
  // shift the scores of the rest (it made a relevant hit drop under the floor).
  const all = doc.memories.filter(isEffective);
  const df = {};
  for (const m of all) for (const t of new Set(tokenize(`${m.subject} ${m.statement} ${(m.aliases || []).join(' ')}`))) df[t] = (df[t] || 0) + 1;
  return live.map((m) => ({ m, r: scoreMemory(m, query, df, all.length, { gate }) }))
    .filter((x) => x.r && x.r.score >= minScore)
    .sort((a, b) => b.r.score - a.r.score)
    .slice(0, limit)
    .map((x) => ({ m: x.m, score: x.r.score, why: x.r.why }));
}

const AUTH_LABEL = { explicit: 'user said', written: 'written rule', claimed: 'reported', observed: 'learned from a failure', inferred: 'inferred, unconfirmed' };

export function describeExpiry(e) {
  switch (e.kind) {
    case 'date': return `until ${e.at.slice(0, 10)}`;
    case 'branch_merged': return `until ${e.branch} is merged${e.into ? ` into ${e.into}` : ''}`;
    case 'tag_exists': return `until tag ${e.tag} exists`;
    case 'manual': return `until ${e.text}`;
    case 'file_exists': return `until ${e.path} exists`;
    case 'file_absent': return `until ${e.path} is removed`;
    case 'dependency_added': return `until ${e.name} is added`;
    case 'dependency_removed': return `until ${e.name} is removed`;
  }
  return '';
}

export function renderMemory(m, { why = null } = {}) {
  const decided = decidedOnLabel(m.decidedOn);
  const meta = [m.type.replace(/_/g, ' '), `${AUTH_LABEL[m.source.authority] || m.source.authority}${m.source.by && m.source.by !== 'user' ? ` (${m.source.by})` : ''}${decided ? `, decided ${decided}` : ''}; recorded ${m.createdAt.slice(0, 10)}`];
  if (m.scope.paths.length) meta.push(`in ${m.scope.paths.join(', ')}`);
  if (m.expires.length) meta.push(m.expires.map(describeExpiry).join(' or '));
  if (m.lifecycle.state === 'needs_verification') meta.push(`NEEDS VERIFICATION: ${clip(m.lifecycle.reason, 120)}`);
  if (m.enforcement.level === 'block' || m.enforcement.requested === 'block' || m.enforcement.violations) meta.push(m.enforcement.violations ? `broken ${m.enforcement.violations}x, enforced` : 'enforced');
  return `- [${m.id}] ${m.statement}${m.reason ? ` — why: ${m.reason}` : ''} (${meta.join('; ')})${why ? ` ← ${why}` : ''}`;
}

export function renderList(items, budget) {
  const out = [];
  // Ids of the memories actually rendered: only these count as "shown" for the session.
  // Anything cut by the budget must stay retrievable by later prompts.
  out.ids = [];
  let used = 0;
  for (const it of items) {
    const m = it.m || it;
    const line = renderMemory(m, { why: it.why?.[0] });
    if (used + line.length > budget) { out.push(`- …${items.length - out.ids.length} more, brought up when a request matches them (or ask /engram:recall)`); break; }
    out.push(line); out.ids.push(m.id); used += line.length;
  }
  return out;
}
