// Validator: compares stored knowledge with the current project state.
// All checks are local and deterministic. When a condition cannot be verified,
// the result is 'unknown' and the memory is NOT expired — it is flagged instead.
import fs from 'node:fs';
import path from 'node:path';
import { branchMerged, renamedTo, movedUncommitted, isRepo, everTracked, tagExists } from '../core/git.mjs';
import { isSecretPath } from '../security/firewall.mjs';
import { transition, isEffective } from '../core/schema.mjs';
import { readJson, globToRegExp } from '../core/util.mjs';

export function readDeps(root) {
  const deps = new Set();
  const pkg = readJson(path.join(root, 'package.json'), null);
  if (pkg) for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) Object.keys(pkg[k] || {}).forEach((d) => deps.add(d));
  for (const f of ['requirements.txt', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'Gemfile', 'composer.json']) {
    try {
      const t = fs.readFileSync(path.join(root, f), 'utf8').slice(0, 200000);
      for (const m of t.matchAll(/^[\s"']*([A-Za-z0-9_.@/-]{2,80})/gm)) deps.add(m[1].toLowerCase());
    } catch { /* absent */ }
  }
  return deps;
}

function exists(root, rel) {
  if (!/[*?{]/.test(rel)) return fs.existsSync(path.join(root, rel));
  // Glob: walk the static prefix only, bounded.
  const prefix = rel.split('/').filter((p, i, arr) => !/[*?{]/.test(arr.slice(0, i + 1).join('/'))).join('/');
  const rx = globToRegExp(rel);
  let seen = 0;
  const walk = (dir) => {
    if (seen > 3000) return false;
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return false; }
    for (const e of ents) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '.engram') continue;
      seen++;
      const r = dir ? `${dir}/${e.name}` : e.name;
      if (rx.test(r)) return true;
      if (e.isDirectory() && walk(r)) return true;
    }
    return false;
  };
  return walk(prefix);
}

/** Evaluate one expiry condition: {state:'met'|'not_met'|'unknown', evidence} */
export function checkExpiry(root, e, ctx = {}) {
  switch (e.kind) {
    case 'date': return new Date() >= new Date(e.at) ? { state: 'met', evidence: `date ${e.at.slice(0, 10)} has passed` } : { state: 'not_met', evidence: `until ${e.at.slice(0, 10)}` };
    case 'branch_merged': {
      if (!isRepo(root)) return { state: 'unknown', evidence: 'not a git repository' };
      return branchMerged(root, e.branch, e.into);
    }
    case 'tag_exists': {
      const has = isRepo(root) ? tagExists(root, e.tag) : null;
      if (has == null) return { state: 'unknown', evidence: 'tags cannot be read here' };
      return has ? { state: 'met', evidence: `tag ${e.tag} exists` } : { state: 'not_met', evidence: `until tag ${e.tag} exists` };
    }
    case 'manual': return { state: 'not_met', evidence: `until ${e.text} (not checkable by code: retire it when that happens)` };
    case 'file_exists': return exists(root, e.path) ? { state: 'met', evidence: `${e.path} now exists` } : { state: 'not_met', evidence: `until ${e.path} exists` };
    case 'file_absent': return !exists(root, e.path) ? { state: 'met', evidence: `${e.path} was removed` } : { state: 'not_met', evidence: `until ${e.path} is removed` };
    case 'dependency_added': case 'dependency_removed': {
      const deps = ctx.deps || (ctx.deps = readDeps(root));
      const has = deps.has(e.name) || deps.has(e.name.toLowerCase());
      const met = e.kind === 'dependency_added' ? has : !has;
      return met ? { state: 'met', evidence: `dependency ${e.name} ${e.kind === 'dependency_added' ? 'was added' : 'was removed'}` }
        : { state: 'not_met', evidence: `until dependency ${e.name} is ${e.kind === 'dependency_added' ? 'added' : 'removed'}` };
    }
  }
  return { state: 'unknown', evidence: 'unsupported condition' };
}

/** Evaluate one evidence anchor: {ok: bool|null, evidence, hint} */
export function checkEvidence(root, ev, ctx = {}) {
  if (ev.kind === 'dependency') {
    const deps = ctx.deps || (ctx.deps = readDeps(root));
    const has = deps.has(ev.name) || deps.has(ev.name.toLowerCase());
    return has === ev.present ? { ok: true } : { ok: false, evidence: `dependency ${ev.name} is ${has ? 'now present' : 'no longer in the manifests'}` };
  }
  if (isSecretPath(ev.path)) return { ok: null, evidence: 'secret-bearing file: not inspected' };
  if (!exists(root, ev.path)) {
    const to = /[*?{]/.test(ev.path) ? null : whereNow(root, ev.path);
    return { ok: false, evidence: `${ev.path} no longer exists${to ? ` (renamed to ${to})` : ''}`, hint: to };
  }
  if (ev.kind === 'file_contains') {
    try {
      const st = fs.statSync(path.join(root, ev.path));
      if (!st.isFile() || st.size > 2_000_000) return { ok: null, evidence: 'not checkable' };
      const t = fs.readFileSync(path.join(root, ev.path), 'utf8');
      return t.includes(ev.text) ? { ok: true } : { ok: false, evidence: `${ev.path} no longer contains "${ev.text}"` };
    } catch { return { ok: null, evidence: 'unreadable' }; }
  }
  return { ok: true };
}

/** Where a missing path went: a committed rename, else a move that is not committed yet. */
export function whereNow(root, rel) {
  return renamedTo(root, rel) || movedUncommitted(root, rel);
}

/** Scope paths that point at nothing any more are a staleness signal ("the code moved"). */
const scopeBase = (p) => p.replace(/\/\*\*$/, '').replace(/\/$/, '');
export function scopePathExists(root, p) { return exists(root, scopeBase(p)) || exists(root, p); }

/** Scope paths that went away. A path that never existed (gitignored runtime data, a folder
 *  created later) is not "gone": only flag paths that existed when the memory was recorded,
 *  or, for records older than that field, paths git shows were once committed. */
function deadScopePaths(root, m) {
  return (m.scope.paths || []).filter((p) => !scopePathExists(root, p)
    && (Array.isArray(m.scope.existed) ? m.scope.existed.includes(p) : (!/[*?{]/.test(scopeBase(p)) && everTracked(root, scopeBase(p)))));
}

/** End every rule that waits for one of these conditions, each just found met: [{ e, evidence }]. Mutates doc. */
export function expireFor(doc, met) {
  const by = new Map(met.map((x) => [JSON.stringify(x.e), x.evidence])), changes = [];
  for (const m of doc.memories) {
    const why = (isEffective(m) || m.lifecycle.state === 'stale') && (m.expires || []).map((e) => by.get(JSON.stringify(e))).find(Boolean);
    if (why && transition(m, 'expired', why)) { doc.counters.expired++; changes.push({ id: m.id, change: 'expired', why, m }); }
  }
  return changes;
}

/**
 * Reconcile every memory against the project. Mutates doc. Returns a list of
 * {id, change, why} for the session report.
 */
export function reconcile(doc, root) {
  const changes = [];
  const ctx = {};
  for (const m of doc.memories) {
    if (!isEffective(m) && m.lifecycle.state !== 'stale') continue;
    // 1. Expiry: any met condition ends the memory.
    let unknown = null;
    for (const e of m.expires || []) {
      const r = checkExpiry(root, e, ctx);
      if (r.state === 'met') {
        if (transition(m, 'expired', r.evidence)) { doc.counters.expired++; changes.push({ id: m.id, change: 'expired', why: r.evidence, m }); }
        break;
      }
      if (r.state === 'unknown') unknown = r.evidence;
    }
    if (m.lifecycle.state === 'expired') continue;
    // 2. Evidence and scope anchors.
    const problems = [];
    let hint = null;
    for (const ev of m.evidence || []) { const r = checkEvidence(root, ev, ctx); if (r.ok === false) { problems.push(r.evidence); hint = hint || r.hint; } }
    const dead = deadScopePaths(root, m);
    if (dead.length && dead.length === m.scope.paths.length) {
      for (const p of dead) { const base = p.replace(/\/\*\*$/, '').replace(/\/$/, ''); const to = /[*?{]/.test(base) ? null : whereNow(root, base); problems.push(`${p} no longer exists${to ? ` (renamed to ${to})` : ''}`); hint = hint || to; }
    }
    if (problems.length) {
      // A fact is invalidated by evidence; a normative rule is only flagged — code moving
      // must not silently cancel a decision someone made on purpose.
      const normative = ['decision', 'convention', 'constraint', 'temporary_constraint', 'preference'].includes(m.type) && ['explicit', 'written'].includes(m.source.authority);
      const target = normative ? 'needs_verification' : 'stale';
      const why = problems.join('; ') + (hint ? `. Likely new location: ${hint}` : '');
      if (transition(m, target, why)) { doc.counters.staled++; changes.push({ id: m.id, change: target, why, m }); }
    } else if (m.lifecycle.state === 'stale' || (m.lifecycle.state === 'needs_verification' && /no longer|removed|renamed/.test(m.lifecycle.reason))) {
      if (transition(m, 'active', 'evidence holds again')) changes.push({ id: m.id, change: 'active', why: 'evidence holds again', m });
    } else if (unknown && m.lifecycle.state === 'active') {
      m.lifecycle.reason = `expiry unverifiable: ${unknown}`;
    }
  }
  return changes;
}

/** Active forgetting: retire unused low-trust memories. Explicit/written rules are never decayed. */
export function decay(doc) {
  const days = doc.config.retireUnusedInferredDays ?? 30;
  const cutoff = Date.now() - days * 864e5;
  const out = [];
  for (const m of doc.memories) {
    if (!isEffective(m) || ['explicit', 'written'].includes(m.source.authority)) continue;
    const last = new Date(m.lastUsedAt || m.createdAt).getTime();
    if (last < cutoff && m.usage < 2 && m.confidence !== 'high') {
      if (transition(m, 'retired', `unused for ${days}+ days and never confirmed`)) { doc.counters.retired++; out.push({ id: m.id, change: 'retired', m }); }
    }
  }
  return out;
}
