// Librarian: keeps one canonical record per subject and scope.
// exact duplicate -> merge, near duplicate -> merge, same subject+family+scope -> supersede,
// otherwise create. Every change is recorded in the memory's revision history.
import { buildRecord, isEffective, transition, AUTHORITY_RANK } from '../core/schema.mjs';
import { unnamedTargets, sameEnforce } from './predicates.mjs';
import { negates, straight } from './wording.mjs';
import { tokenize, jaccard, normalizeStatement, nowIso, clip, escapeRe } from '../core/util.mjs';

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
// With the forms that list does not hold: "aren't allowed", "no manual edits", "nobody".
const saysNo = (s) => NEGATION.test(straight(s)) || negates(s);
export function opposes(oldS, newS) {
  if (saysNo(oldS) !== saysNo(newS)) return true;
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

/** What a restatement adds to the record it lands on. `quote`: the words the record rested on before it. */
function fill(target, rec, exact, quote = target.source.quote) {
  // A rule of theirs without a folder holds everywhere: one is filled in only when the rule's own words name it.
  if (AUTHORITY_RANK[target.source.authority] >= AUTHORITY_RANK.written && !target.scope.paths.length && unnamedTargets({ paths: rec.scope.paths }, [quote, target.statement]).length) rec.scope.paths = [];
  if (!target.reason && rec.reason) target.reason = rec.reason;
  if (!target.decidedOn && rec.decidedOn) target.decidedOn = rec.decidedOn;
  for (const k of ['paths', 'keywords', 'tools']) target.scope[k] = [...new Set([...(target.scope[k] || []), ...(rec.scope[k] || [])])].slice(0, 20);
  if (rec.aliases?.length) target.aliases = [...new Set([...(target.aliases || []), ...rec.aliases])].slice(0, 12);
  if (!target.expires.length && rec.expires.length) target.expires = rec.expires;
  if (exact && !target.enforce && rec.enforce) { target.enforce = rec.enforce; if (target.enforcement.level === 'none') target.enforcement.level = 'advisory'; }
  if (rec.enforcement.requested) target.enforcement.requested = rec.enforcement.requested;
  if (rec.confidence === 'high') target.confidence = 'high';
}

/**
 * What was held back when a restatement landed on a stronger record, added once its quote was found
 * in a message the person typed: the reason, the date, where it applies, search words, an end
 * condition. Not the predicate and not a block request: what a rule of the user's checks has a check
 * of its own (predicates.mjs).
 */
export function fillFromClaim(target, candidate, quote = target.source.quote) {
  let rec;
  try { rec = buildRecord({ ...candidate, type: candidate.type || target.type, statement: target.statement }, { authority: 'explicit', role: 'user' }); } catch { return; }
  rec.enforce = null; rec.enforcement.requested = null;
  fill(target, rec, false, quote);
}

/**
 * `hold`: the restatement is a claim nobody has checked yet, and the record it lands on is stronger
 * (the user's own rule, a written one). Then nothing is taken from it here, least of all what decides
 * what the rule enforces or when it ends: the hook that checks the claim adds it (fillFromClaim).
 */
function mergeInto(target, rec, note, exact = true, hold = false) {
  target.usage++;
  if (hold) {
    // Said again by a call nobody has checked: one entry however often it is repeated, so that such
    // calls cannot push what did happen to the rule out of its history.
    const last = target.history[target.history.length - 1];
    if (last?.change === 'confirmed') { last.at = nowIso(); return; }
  } else fill(target, rec, exact);
  target.verifiedAt = nowIso();
  target.rev++;
  target.history.push({ rev: target.rev, at: nowIso(), change: 'confirmed', note });
  if (target.history.length > 20) target.history = [target.history[0], ...target.history.slice(-19)];
}

/**
 * The user says what until now was only Claude's inference: the record becomes theirs, and it says what
 * they said. What Claude had put there (an exception in the wording, a reason, an end, a folder) does
 * not become theirs with it; a check or a block request only when their words name it. `words`: what they
 * said, where the record's own quote is not set yet.
 */
function takeOver(m, rec, words = []) {
  if (m.source.role === 'claude' && m.type !== 'lesson') {
    if (m.reason && m.reason !== rec.reason) m.history.push({ rev: m.rev, at: nowIso(), change: 'revised', note: clip(`a reason of Claude's own, not the user's: ${m.reason}`, 200) });
    for (const k of ['statement', 'type', 'subject', 'reason', 'decidedOn', 'expires', 'scope']) m[k] = rec[k];
    if (rec.enforce) m.enforce = rec.enforce;
    else if (m.enforce && unnamedTargets(m.enforce, [rec.source.quote, rec.statement, ...words]).length) { m.enforce = null; m.enforcement.level = 'none'; }
    m.enforcement.requested = rec.enforcement.requested || null;
  }
  m.source = rec.source;
}

/**
 * A restatement that landed on an inference of Claude's was found in the user's words: the record
 * becomes theirs. Until then it stays exactly what it was. What an earlier claim gave, one that could
 * not be traced then (settleProvenance), need not be given again.
 */
export function adoptClaim(m, candidate, words = []) {
  const before = m.source.unproven ? { reason: m.reason, decidedOn: m.decidedOn, expires: m.expires, scope: m.scope, enforce: m.enforce } : {};
  const given = Object.fromEntries(Object.entries(candidate).filter(([, x]) => x != null && x !== ''));
  let rec;
  try { rec = buildRecord({ ...before, type: m.type, subject: m.subject, statement: m.statement, ...given }, { authority: 'explicit', role: 'user' }); } catch { return; }
  if (AUTHORITY_RANK.explicit > AUTHORITY_RANK[m.source.authority]) takeOver(m, rec, words);
}

/** Restating a rule because it was broken counts as a violation of that rule. */
export function countViolation(m, why) {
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
  const explicitIds = new Set((Array.isArray(candidate.supersedes) ? candidate.supersedes : candidate.supersedes ? [candidate.supersedes] : []).map(String));
  for (const m of live) {
    const exact = normalizeStatement(m.statement) === norm;
    const near = !exact && similarity(m.statement, rec.statement).dup && scopesOverlap(m.scope, rec.scope);
    if (near && opposes(m.statement, rec.statement)) { opposed.add(m.id); continue; }
    // A corrected rule is usually worded like the one it replaces: where the caller says that it
    // replaces it, it is not the same rule said again.
    if (explicitIds.has(m.id) && (near || (exact && rec.enforce && !sameEnforce(m.enforce, rec.enforce)))) continue;
    if (exact || (near && FAMILY[m.type] === FAMILY[rec.type])) {
      // A claim that has not been checked yet takes nothing from a stronger record, and counts
      // nothing against it: only the user saying so breaks a rule (the hook counts it once the
      // quote is found in a message of theirs).
      // Nor does it change what Claude inferred (adoptClaim does, once the claim is checked).
      const hold = AUTHORITY_RANK[rec.source.authority] < AUTHORITY_RANK[m.source.authority] || (rec.source.authority === 'claimed' && m.source.role === 'claude');
      mergeInto(m, rec, exact ? 'restated' : 'near-duplicate merged', exact, hold);
      if (!hold && AUTHORITY_RANK[rec.source.authority] > AUTHORITY_RANK[m.source.authority]) takeOver(m, rec, opts.words);
      if (candidate.violation && rec.source.authority === 'explicit') countViolation(m, 'user restated the rule after it was broken');
      doc.counters.merged++;
      // Nor does an unchecked claim end another rule in this one's name.
      const sup = hold ? [] : explicitSupersede(doc, candidate, m);
      return { action: exact ? 'confirmed' : 'merged', record: m, superseded: sup, related: [] };
    }
  }

  // 2. Explicit supersession requested by the caller, or same subject/family/scope.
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
 * verified=true  -> authority explicit (eligible for enforcement). A record set aside for a rule it was to
 *                   replace, because its first call could not be traced, now replaces it.
 * verified=false -> a record this call claimed for the user becomes an inference; any supersession
 *                   of a stronger record is undone. A record that already stood as the user's is
 *                   never taken from them by a call that cannot be traced: the hook does not come
 *                   here for one, and nothing here would demote it either.
 */
export function settleProvenance(doc, id, verified, quote) {
  const m = doc.memories.find((x) => x.id === id);
  if (!m) return null;
  if (verified) {
    // Verified by its statement alone (no quote found), a record keeps the quote it already had.
    const had = m.source.authority === 'explicit' ? m.source.quote : null;
    m.source.authority = 'explicit';
    m.source.role = 'user';
    m.source.quote = quote ? clip(quote, 160) : had;
    delete m.source.unproven;
    if (m.lifecycle.state === 'candidate' && !m.provisional && m.supersedes.length && transition(m, 'active', 'confirmed in the user\'s words')) {
      for (const o of doc.memories.filter((x) => m.supersedes.includes(x.id) && isEffective(x))) supersede(doc, o, m);
    }
    if (m.enforce && m.enforcement.requested === 'block') m.enforcement.level = 'block'; // now the user's words, so it can block
    return m;
  }
  if (m.source.authority === 'claimed') {
    m.source.authority = 'inferred';
    m.source.role = 'claude';
    m.source.quote = null;
    m.source.unproven = true;
    m.enforcement.requested = null;
    for (const oid of m.supersedes) {
      const o = doc.memories.find((x) => x.id === oid);
      if (o && ['explicit', 'written'].includes(o.source.authority)) {
        transition(o, 'active', `restored: ${m.id} could not be traced to the user's words`);
        o.supersededBy = null;
        if (o.enforce && o.enforcement.requested === 'block') o.enforcement.level = 'block';
        transition(m, 'candidate', `conflicts with ${o.id}, which the user stated; needs the user's confirmation`);
      }
    }
  }
  return m;
}

/** Are two rules of one kind (a type may change within it: a decision into a convention)? */
export const sameFamily = (a, b) => FAMILY[a] === FAMILY[b];

/** One record replaces another. */
export function supersede(doc, old, keeper) {
  if (old.id === keeper.id || !transition(old, 'superseded', `replaced by ${keeper.id}: ${clip(keeper.statement, 120)}`)) return false;
  old.supersededBy = keeper.id;
  if (!keeper.supersedes.includes(old.id)) keeper.supersedes.push(old.id);
  doc.counters.superseded++;
  return true;
}

/**
 * A provisional record (written down by the hook, not yet in force) becomes a rule: folded into
 * a record that already says the same, or activated, replacing a near-duplicate that says the opposite.
 */
export function activate(doc, rec, note = 'kept') {
  const live = doc.memories.filter((m) => isEffective(m) && m.id !== rec.id);
  const norm = normalizeStatement(rec.statement);
  for (const m of live) {
    const exact = normalizeStatement(m.statement) === norm;
    const near = !exact && similarity(m.statement, rec.statement).dup && scopesOverlap(m.scope, rec.scope);
    if (exact || (near && !opposes(m.statement, rec.statement) && FAMILY[m.type] === FAMILY[rec.type])) {
      mergeInto(m, rec, 'restated', exact);
      if (AUTHORITY_RANK[rec.source.authority] > AUTHORITY_RANK[m.source.authority] && m.source.role !== 'claude_md') takeOver(m, rec);
      doc.memories.splice(doc.memories.indexOf(rec), 1);
      doc.counters.merged++;
      return { action: 'merged', record: m, superseded: [] };
    }
  }
  const superseded = [];
  for (const m of live) {
    if (!(similarity(m.statement, rec.statement).dup && scopesOverlap(m.scope, rec.scope) && opposes(m.statement, rec.statement))) continue;
    if (AUTHORITY_RANK[rec.source.authority] < AUTHORITY_RANK[m.source.authority]) continue;
    if (supersede(doc, m, rec)) superseded.push(m.id);
  }
  delete rec.provisional;
  transition(rec, 'active', note);
  return { action: 'activated', record: rec, superseded };
}

/** Does a rule tell the reader to use `word` (in backticks, or after use/run/with/via), without rejecting it? */
export function tellsToUse(statement, word) {
  const w = escapeRe(word);
  const s = String(statement || '');
  if (new RegExp(`\\b(?:not|never|no longer|instead of|rather than|don'?t use|do not use|stop using|avoid)\\s+(?:(?:plain|bare|raw|the|using)\\s+)*\`?${w}(?![\\w-])`, 'i').test(s)) return false;
  return new RegExp(`\`(?:[^\`]*\\s)?${w}(?![\\w-])[^\`]*\``, 'i').test(s)
    || new RegExp(`\\b(?:use|using|run|running|with|via|through)\\s+(?:the\\s+)?${w}(?![\\w-])`, 'i').test(s);
}

/**
 * Rules in force that the new one contradicts without replacing them. Two kinds, both checkable
 * from the records alone: one bans a command the other tells the reader to run, or the two say
 * nearly the same thing with exactly one of them negated.
 */
export function contradictions(doc, rec) {
  const out = [];
  if (!isEffective(rec) || rec.type === 'lesson') return out;
  const bans = (x) => (x.enforce?.kind === 'forbid_command' ? x.enforce.commands : []);
  const A = new Set(tokenize(rec.statement));
  for (const m of doc.memories) {
    if (m.id === rec.id || !isEffective(m) || m.type === 'lesson' || !scopesOverlap(m.scope, rec.scope)) continue;
    if ((rec.standsWith || []).includes(m.id) || (m.standsWith || []).includes(rec.id)) continue;
    const cmd = bans(rec).find((c) => tellsToUse(m.statement, c)) || bans(m).find((c) => tellsToUse(rec.statement, c));
    if (cmd) { out.push({ m, why: `one forbids \`${cmd}\`, the other says to use it` }); continue; }
    if (saysNo(m.statement) === saysNo(rec.statement)) continue;
    const B = new Set(tokenize(m.statement));
    const shared = [...A].filter((w) => B.has(w)).length;
    if (shared >= 3 && shared / Math.min(A.size, B.size) >= 0.75) out.push({ m, why: 'they say the opposite about the same thing' });
  }
  return out.slice(0, 3);
}

/** The rule in force a complaint ("I told you not to touch billing again") is most likely about, or null. */
export function ruleMeant(doc, text) {
  const T = new Set(tokenize(text));
  const raw = String(text || '').toLowerCase();
  let best = null, second = 0;
  for (const m of doc.memories) {
    if (!isEffective(m) || m.type === 'lesson') continue;
    const words = new Set(tokenize(`${m.statement} ${(m.aliases || []).join(' ')}`));
    let score = [...words].filter((w) => T.has(w)).length;
    for (const p of [...m.scope.paths, ...(m.enforce?.paths || [])]) { const base = p.replace(/\/?\*.*$/, '').toLowerCase(); if (base.length > 2 && raw.includes(base)) score += 2; }
    for (const c of m.enforce?.commands || []) if (raw.includes(c.toLowerCase())) score += 2;
    if (score > (best?.score || 0)) { second = best?.score || 0; best = { m, score }; } else if (score > second) second = score;
  }
  return best && best.score >= 2 && best.score > second ? best.m : null;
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
