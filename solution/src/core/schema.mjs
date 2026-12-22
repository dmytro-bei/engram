// Memory record schema (v1): narrow, allowlisted fields with length limits.
// Unknown fields are dropped, so a candidate can never smuggle extra data (or extra
// authority) into the store.
import { newId, nowIso, slug, clip } from './util.mjs';

export const TYPES = ['decision', 'preference', 'convention', 'constraint', 'temporary_constraint', 'fact', 'architecture',
  'lesson', 'procedure', 'anti_pattern', 'correction'];
// Common words for the same types (a model or an import may use them).
export const TYPE_ALIASES = {
  rule: 'constraint', requirement: 'constraint', restriction: 'constraint', prohibition: 'constraint', guardrail: 'constraint',
  policy: 'convention', guideline: 'convention', standard: 'convention', style: 'convention', practice: 'convention',
  temporary_rule: 'temporary_constraint', freeze: 'temporary_constraint',
  feedback: 'preference', taste: 'preference',
  note: 'fact', info: 'fact', knowledge: 'fact', reference: 'fact', project: 'fact', context: 'fact', user: 'fact',
  design: 'architecture', adr: 'decision', choice: 'decision',
  incident: 'lesson', postmortem: 'lesson', learning: 'lesson',
  runbook: 'procedure', howto: 'procedure', how_to: 'procedure', recipe: 'procedure', workflow: 'procedure',
  trap: 'anti_pattern', pitfall: 'anti_pattern', gotcha: 'anti_pattern', antipattern: 'anti_pattern',
};
export const LIFECYCLE = ['candidate', 'active', 'needs_verification', 'stale', 'superseded', 'expired', 'retired'];
export const EFFECTIVE = new Set(['active', 'needs_verification']);
export const ENFORCEMENT = ['none', 'advisory', 'warning', 'block'];
// Authority, strongest first. Only explicit/written may ever reach blocking.
export const AUTHORITY = ['explicit', 'written', 'claimed', 'observed', 'inferred'];
export const AUTHORITY_RANK = Object.fromEntries(AUTHORITY.map((a, i) => [a, AUTHORITY.length - i]));
export const EXPIRY_KINDS = ['date', 'branch_merged', 'tag_exists', 'file_exists', 'file_absent', 'dependency_added', 'dependency_removed', 'manual'];
export const EVIDENCE_KINDS = ['file_exists', 'file_contains', 'dependency'];
export const ENFORCE_KINDS = ['protect_path', 'forbid_command', 'forbid_content', 'require_before', 'avoid_command'];

const str = (v, max, min = 0) => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim();
  if (s.length < min) return null;
  return clip(s, max);
};
const strList = (v, maxItems, maxLen) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [])
  .map((x) => str(x, maxLen, 1)).filter(Boolean).slice(0, maxItems);

export class ValidationError extends Error {}

/**
 * When the decision was made, as the user stated it. A strict YYYY-MM-DD (optionally with a
 * time) becomes an ISO date; anything else ("Q3 planning", "Mon 30 Nov") is kept as short text.
 * No fuzzy date parsing: a wrong year is worse than plain text. Distinct from createdAt,
 * which is when ENGRAM recorded it.
 */
export function cleanDecidedOn(v) {
  const s = str(v, 60, 2);
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+Z?)?$/.exec(s);
  if (m) {
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    if (!isNaN(d) && d.toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}`) return { date: `${m[1]}-${m[2]}-${m[3]}`, text: null };
    return null;
  }
  return { date: null, text: s };
}

export const decidedOnLabel = (d) => (d ? d.date || d.text : null);

function cleanExpiry(e) {
  if (!e || !EXPIRY_KINDS.includes(e.kind)) return null;
  switch (e.kind) {
    case 'date': {
      const d = new Date(e.at || e.date || '');
      return isNaN(d) ? null : { kind: 'date', at: d.toISOString() };
    }
    case 'branch_merged': {
      const branch = str(e.branch, 120, 1);
      return branch && /^[A-Za-z0-9._/-]+$/.test(branch) ? { kind: 'branch_merged', branch, into: (str(e.into, 120) || '').match(/^[A-Za-z0-9._/-]*$/) ? str(e.into, 120) || null : null } : null;
    }
    case 'tag_exists': {
      const tag = str(e.tag ?? e.name, 120, 1);
      return tag && /^[A-Za-z0-9._/@+-]+$/.test(tag) ? { kind: 'tag_exists', tag } : null;
    }
    // An end the code cannot check ("until the client signs off"): kept in the user's words and pointed out, never auto-expired.
    case 'manual': {
      const text = str(e.text, 160, 3);
      return text ? { kind: 'manual', text } : null;
    }
    case 'file_exists': case 'file_absent': {
      const p = str(e.path, 200, 1);
      return p && !p.includes('..') ? { kind: e.kind, path: p.replace(/^\.\//, '') } : null;
    }
    default: {
      const name = str(e.name, 100, 1);
      return name && /^[@A-Za-z0-9._/-]+$/.test(name) ? { kind: e.kind, name } : null;
    }
  }
}

function cleanEvidence(e) {
  if (!e || !EVIDENCE_KINDS.includes(e.kind)) return null;
  const p = str(e.path, 200);
  if (e.kind === 'dependency') { const name = str(e.name, 100, 1); return name ? { kind: 'dependency', name, present: e.present !== false } : null; }
  if (!p || p.includes('..')) return null;
  if (e.kind === 'file_contains') { const text = str(e.text, 120, 2); return text ? { kind: 'file_contains', path: p, text } : null; }
  return { kind: 'file_exists', path: p };
}

export function cleanEnforce(e) {
  if (!e || !ENFORCE_KINDS.includes(e.kind)) return null;
  switch (e.kind) {
    case 'protect_path': {
      const paths = strList(e.paths, 20, 200).filter((p) => !p.includes('..'));
      const mode = ['read', 'any'].includes(e.mode) ? e.mode : undefined; // default: write
      return paths.length ? { kind: e.kind, paths, ...(mode ? { mode } : {}) } : null;
    }
    case 'forbid_command': { const commands = strList(e.commands, 20, 120); return commands.length ? { kind: e.kind, commands } : null; }
    case 'forbid_content': {
      const contains = strList(e.contains, 10, 80); const paths = strList(e.paths, 20, 200);
      return contains.length ? { kind: e.kind, contains, paths } : null;
    }
    case 'require_before': {
      const command = str(e.command, 120, 2), prerequisite = str(e.prerequisite, 120, 2);
      return command && prerequisite ? { kind: e.kind, command, prerequisite } : null;
    }
    // A way of running something that is known to fail here, and the way that works (from a lesson).
    case 'avoid_command': {
      const commands = strList(e.commands, 8, 160); const instead = str(e.instead, 200, 2);
      return commands.length && instead ? { kind: e.kind, commands, instead, needs: strList(e.needs, 8, 80) } : null;
    }
  }
  return null;
}

/** Build a validated record from an untrusted candidate. Throws ValidationError. */
export function buildRecord(c, { authority = 'claimed', role = 'claude', sessionId = null } = {}) {
  const t = String(c.type || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  const type = TYPES.includes(t) ? t : TYPE_ALIASES[t] || null;
  if (!type) throw new ValidationError(`type must be one of: ${TYPES.join(', ')}`);
  const statement = str(c.statement, 400, 6);
  if (!statement) throw new ValidationError('statement is required (6-400 chars)');
  const scope = {
    paths: strList(c.scope?.paths ?? c.paths, 20, 200).map((p) => p.replace(/^\.\//, '')).filter((p) => !p.includes('..')),
    keywords: strList(c.scope?.keywords ?? c.keywords, 12, 40).map((k) => k.toLowerCase()),
    tools: strList(c.scope?.tools, 8, 40),
  };
  const expires = (Array.isArray(c.expires) ? c.expires : c.expires ? [c.expires] : []).map(cleanExpiry).filter(Boolean).slice(0, 5);
  const evidence = (Array.isArray(c.evidence) ? c.evidence : c.evidence ? [c.evidence] : []).map(cleanEvidence).filter(Boolean).slice(0, 5);
  const enforce = cleanEnforce(c.enforce);
  const at = nowIso();
  const rec = {
    id: newId(type === 'lesson' ? 'les' : 'mem'),
    schema: 1,
    type,
    subject: slug(c.subject || statement.split(/\s+/).slice(0, 4).join(' ')),
    statement,
    reason: str(c.reason, 400) || null,
    // Extra search words, e.g. in the user's language when the statement is English.
    aliases: strList(c.aliases, 12, 40).map((k) => k.toLowerCase()),
    source: { role, authority: AUTHORITY.includes(authority) ? authority : 'inferred', by: str(c.by, 60) || (role === 'user' ? 'user' : null), quote: null, sessionId },
    decidedOn: cleanDecidedOn(c.decidedOn ?? c.when),
    createdAt: at,
    verifiedAt: at,
    lastUsedAt: null,
    usage: 0,
    scope,
    evidence,
    expires,
    confidence: ['high', 'medium', 'low'].includes(c.confidence) ? c.confidence : 'medium',
    lifecycle: { state: 'active', reason: 'created', at },
    enforce,
    enforcement: { level: enforce ? 'advisory' : 'none', violations: 0, lastViolationAt: null, requested: c.block === true ? 'block' : null },
    trigger: c.trigger?.command ? { command: str(c.trigger.command, 120, 2) } : null,
    rev: 1,
    history: [{ rev: 1, at, change: 'created', statement }],
    supersedes: [],
    supersededBy: null,
    related: [],
  };
  return rec;
}

export const isEffective = (m) => EFFECTIVE.has(m.lifecycle.state);

export function transition(m, state, reason) {
  if (!LIFECYCLE.includes(state)) throw new ValidationError(`bad lifecycle state ${state}`);
  if (m.lifecycle.state === state) return false;
  const at = nowIso();
  m.lifecycle = { state, reason: clip(reason, 200), at };
  // Leaving the effective set removes any blocking effect immediately.
  if (!EFFECTIVE.has(state) && m.enforcement.level !== 'none') m.enforcement.level = m.enforce ? 'advisory' : 'none';
  m.rev++;
  m.history.push({ rev: m.rev, at, change: state, note: clip(reason, 200) });
  if (m.history.length > 20) m.history = [m.history[0], ...m.history.slice(-19)];
  return true;
}
