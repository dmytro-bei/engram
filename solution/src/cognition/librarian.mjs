// Librarian: keeps one canonical record per subject and scope.
// exact duplicate -> merge, near duplicate -> merge, same subject+family+scope -> supersede,
// otherwise create. Every change is recorded in the memory's revision history.
import { buildRecord, isEffective, transition, AUTHORITY_RANK } from '../core/schema.mjs';
import { tokenize, jaccard, normalizeStatement, nowIso, clip } from '../core/util.mjs';

const FAMILY = {
  decision: 'norm', preference: 'norm', convention: 'norm', architecture: 'norm',
  constraint: 'limit', temporary_constraint: 'limit', anti_pattern: 'limit',
  fact: 'fact', lesson: 'how', procedure: 'how', correction: 'how',
};

const bigrams = (t) => t.slice(1).map((w, i) => `${t[i]} ${w}`);

export function similarity(a, b) {
  const ta = tokenize(a, { keepStop: true }), tb = tokenize(b, { keepStop: true });
  const A = new Set(tokenize(a)), B = new Set(tokenize(b));
  const uni = jaccard([...A], [...B]);
  const bi = jaccard(bigrams(ta), bigrams(tb));
  // "port 3000" vs "port 4000": a substituted word is a possible conflict, never a duplicate.
  const onlyA = [...A].filter((x) => !B.has(x)), onlyB = [...B].filter((x) => !A.has(x));
  const substitution = onlyA.length > 0 && onlyB.length > 0;
  return { uni, bi, dup: uni >= 0.6 && bi >= 0.3 && !substitution };
}

// "Install with uv, not plain pip" next to "Install with `pip install ...`": nearly the same words,
// opposite meaning. Found in a live run, where it was merged and kept the old text.
const NEGATION = /\b(never|not|don'?t|do not|no longer|must not|avoid|stop)\b/i;
// "not" only as in "uv, not pip" / "and not pip": "do not edit" names no replaced thing.
const REPLACED = /(?:(?<=[,;(—-]\s{0,3})not|(?<=\b(?:and|but)\s+)not|\binstead of|rather than|over|no longer|replac(?:e|es|ing)|switch(?:ed)? from)\s+(?:(?:plain|bare|raw|just|the|a|an|using|use)\s+)*`?([A-Za-z][\w.+-]{1,30})/i;
/** The words of the replaced thing, or null: "uv, not plain pip" -> "pip". */
export const replacedWord = (s) => REPLACED.exec(String(s || ''))?.[1]?.toLowerCase() || null;
export function opposes(oldS, newS) {
  if (NEGATION.test(oldS) !== NEGATION.test(newS)) return true;
  const w = replacedWord(newS);
  if (!w) return false;
  const old = new Set(tokenize(oldS));
  return tokenize(w).some((t) => old.has(t));
}

function scopesOverlap(a, b) {
  const pa = a.paths || [], pb = b.paths || [];
  if (!pa.length && !pb.length) return true;
  if (!pa.length || !pb.length) return false;
  const base = (p) => p.replace(/\/?\*\*.*$/, '').replace(/\/\*.*$/, '').replace(/\/$/, '');
  return pa.some((x) => pb.some((y) => { const bx = base(x), by = base(y); return bx === by || bx.startsWith(by + '/') || by.startsWith(bx + '/') || x === y; }));
}

function mergeInto(target, rec, note, exact = true) {
  target.usage++;
  target.verifiedAt = nowIso();
  if (!target.reason && rec.reason) target.reason = rec.reason;
  if (!target.decidedOn && rec.decidedOn) target.decidedOn = rec.decidedOn;
  for (const k of ['paths', 'keywords', 'tools']) target.scope[k] = [...new Set([...(target.scope[k] || []), ...(rec.scope[k] || [])])].slice(0, 20);
  if (rec.aliases?.length) target.aliases = [...new Set([...(target.aliases || []), ...rec.aliases])].slice(0, 12);
  if (!target.expires.length && rec.expires.length) target.expires = rec.expires;
  if (exact && !target.enforce && rec.enforce) { target.enforce = rec.enforce; if (target.enforcement.level === 'none') target.enforcement.level = 'advisory'; }
  if (rec.enforcement.requested) target.enforcement.requested = rec.enforcement.requested;
  if (rec.confidence === 'high') target.confidence = 'high';
  target.rev++;
  target.history.push({ rev: target.rev, at: nowIso(), change: 'confirmed', note });
  if (target.history.length > 20) target.history = [target.history[0], ...target.history.slice(-19)];
}

/** Restating a rule because it was broken counts as a violation of that rule. */
function countViolation(m, why) {
  m.enforcement.violations++;
  m.enforcement.lastViolationAt = nowIso();
  m.history.push({ rev: m.rev, at: nowIso(), change: 'violation', note: clip(why, 120) });
}

/** Apply caller-requested supersession onto an existing canonical record. */
function explicitSupersede(doc, candidate, keeper) {
  const ids = (Array.isArray(candidate.supersedes) ? candidate.supersedes : candidate.supersedes ? [candidate.supersedes] : []).map(String);
  const out = [];
  for (const id of ids) {
    const o = doc.memories.find((x) => x.id === id && x.id !== keeper.id && isEffective(x));
    if (!o) continue;
    if (AUTHORITY_RANK[keeper.source.authority] < AUTHORITY_RANK[o.source.authority] && keeper.source.role !== 'user') continue;
    transition(o, 'superseded', `replaced by ${keeper.id}: ${clip(keeper.statement, 120)}`);
    o.supersededBy = keeper.id;
    keeper.supersedes.push(o.id);
    out.push(o.id);
    doc.counters.superseded++;
  }
  return out;
}

/**
 * Add a candidate. Returns {action, record, superseded:[ids], related:[{id,statement}]}.
 * Throws ValidationError for malformed candidates.
 */
export function remember(doc, candidate, opts = {}) {
  const rec = buildRecord(candidate, opts);
  const norm = normalizeStatement(rec.statement);
  const live = doc.memories.filter(isEffective);

  // 1. Exact or near duplicate -> merge. A near duplicate that says the opposite replaces it instead.
  const opposed = new Set();
  for (const m of live) {
    const exact = normalizeStatement(m.statement) === norm;
    const near = !exact && similarity(m.statement, rec.statement).dup && scopesOverlap(m.scope, rec.scope);
    if (near && opposes(m.statement, rec.statement)) { opposed.add(m.id); continue; }
    if (exact || (near && FAMILY[m.type] === FAMILY[rec.type])) {
      mergeInto(m, rec, exact ? 'restated' : 'near-duplicate merged', exact);
      if (AUTHORITY_RANK[rec.source.authority] > AUTHORITY_RANK[m.source.authority]) m.source = rec.source;
      if (candidate.violation) countViolation(m, 'user restated the rule after it was broken');
      doc.counters.merged++;
      const sup = explicitSupersede(doc, candidate, m);
      return { action: exact ? 'confirmed' : 'merged', record: m, superseded: sup, related: [] };
    }
  }

  // 2. Explicit supersession requested by the caller, or same subject/family/scope.
  const explicitIds = new Set((Array.isArray(candidate.supersedes) ? candidate.supersedes : candidate.supersedes ? [candidate.supersedes] : []).map(String));
  const superseded = [];
  for (const m of live) {
    const auto = (m.subject === rec.subject && FAMILY[m.type] === FAMILY[rec.type] && scopesOverlap(m.scope, rec.scope) && m.type !== 'lesson') || opposed.has(m.id);
    if (!explicitIds.has(m.id) && !auto) continue;
    // Unverified, low-authority knowledge never silently replaces a stronger record.
    if (AUTHORITY_RANK[rec.source.authority] < AUTHORITY_RANK[m.source.authority] && rec.source.role !== 'user') continue;
    transition(m, 'superseded', `replaced by ${rec.id}: ${clip(rec.statement, 120)}`);
    m.supersededBy = rec.id;
    rec.supersedes.push(m.id);
    superseded.push(m.id);
    doc.counters.superseded++;
  }
  if (superseded.length) {
    rec.history[0].note = `supersedes ${superseded.join(', ')}`;
    // A replaced rule's violation history does not carry over: the new rule starts clean.
  }

  // 3. Related (not merged) memories so the caller can decide on supersession next time.
  const related = live.filter((m) => !superseded.includes(m.id))
    .map((m) => ({ m, s: jaccard(tokenize(m.statement + ' ' + m.subject), tokenize(rec.statement + ' ' + rec.subject)) }))
    .filter((x) => x.s >= 0.25).sort((a, b) => b.s - a.s).slice(0, 3);
  rec.related = related.map((x) => x.m.id);

  doc.memories.push(rec);
  return { action: superseded.length ? 'superseded' : 'created', record: rec, superseded, related: related.map((x) => ({ id: x.m.id, subject: x.m.subject, statement: x.m.statement })) };
}

/**
 * Called after the remember tool returns, once the hook has checked the user's own words.
 * verified=true  -> authority explicit (eligible for enforcement).
 * verified=false -> authority inferred; any supersession of a stronger record is undone.
 */
export function settleProvenance(doc, id, verified, quote) {
  const m = doc.memories.find((x) => x.id === id);
  if (!m) return null;
  if (verified) {
    m.source.authority = 'explicit';
    m.source.role = 'user';
    m.source.quote = quote ? clip(quote, 160) : null;
    if (m.enforce && m.enforcement.requested === 'block') m.enforcement.level = 'block'; // now the user's words, so it can block
    return m;
  }
  if (m.source.role === 'user' || m.source.authority === 'claimed') {
    m.source.authority = 'inferred';
    m.source.role = 'claude';
    m.enforcement.requested = null;
    for (const oid of m.supersedes) {
      const o = doc.memories.find((x) => x.id === oid);
      if (o && ['explicit', 'written'].includes(o.source.authority)) {
        transition(o, 'active', `restored: ${m.id} could not be traced to the user's words`);
        o.supersededBy = null;
        transition(m, 'candidate', `conflicts with ${o.id}, which the user stated; needs the user's confirmation`);
      }
    }
  }
  return m;
}

/** Hard delete: removes the record and every reference to it. */
export function forget(doc, id) {
  const i = doc.memories.findIndex((m) => m.id === id);
  if (i < 0) return false;
  doc.memories.splice(i, 1);
  for (const m of doc.memories) {
    m.related = m.related.filter((x) => x !== id);
    m.supersedes = m.supersedes.filter((x) => x !== id);
    if (m.supersededBy === id) m.supersededBy = null; // stays superseded: forgetting a rule does not revive the one it replaced
  }
  return true;
}
