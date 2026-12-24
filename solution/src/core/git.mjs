// Read-only git queries. Every call is local (no fetch, no network), bounded by a
// timeout, and returns null on any error so callers can treat "unknown" honestly.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// A hook has seconds, and one that runs out of time blocks nothing. Inside `within(ms, …)` no call starts once
// the time is up and none runs past it: what could not be asked is null, like any other failure.
let until = Infinity;
export function within(ms, ask) {
  const was = until;
  until = Math.min(was, Date.now() + ms);
  try { return ask(); } finally { until = was; }
}
export const outOfTime = () => Date.now() >= until;
const allowed = (timeout) => { if (outOfTime()) throw new Error('out of time'); return Math.max(1, Math.min(timeout, until - Date.now())); };

export function git(root, args, timeout = 3000) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: allowed(timeout), stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** Exit status of a git query (for commands that answer by status, such as `diff --quiet`). */
export function gitOk(root, args, timeout = 4000) {
  try { execFileSync('git', args, { cwd: root, stdio: 'ignore', timeout: allowed(timeout) }); return true; } catch { return false; }
}

/** The name git would put on a commit here (who is at the keyboard), or null. */
export const userName = (root) => git(root, ['config', 'user.name']) || null;

export function tagExists(root, tag) {
  const out = git(root, ['tag', '-l', tag]);
  return out == null ? null : out.split('\n').some((t) => t.trim() === tag);
}

export const isRepo = (root) => git(root, ['rev-parse', '--is-inside-work-tree']) === 'true';
export const toplevel = (dir) => git(dir, ['rev-parse', '--show-toplevel']);
export const currentBranch = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
export const headSha = (root) => git(root, ['rev-parse', 'HEAD']);
export const rootCommit = (root) => (git(root, ['rev-list', '--max-parents=0', 'HEAD']) || '').split('\n')[0] || null;

export function branchExists(root, branch) {
  return git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]) != null
    || git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]) != null;
}

/** Name of the integration branch: origin/HEAD target, else main/master/trunk/develop if present. */
export function defaultBranch(root) {
  const sym = git(root, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  if (sym) return sym.replace(/^refs\/remotes\/origin\//, '');
  for (const b of ['main', 'master', 'trunk', 'develop']) if (git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]) != null) return b;
  return null;
}

/**
 * Has `branch` been merged into `into` (default: integration branch)?
 * Returns {state: 'met'|'not_met'|'unknown', evidence}.
 *  - met:      branch tip is an ancestor of `into`, or a merge commit on `into` names the branch.
 *  - not_met:  branch exists and is not contained.
 *  - unknown:  neither the branch nor a merge commit naming it can be found locally.
 */
export function branchMerged(root, branch, into) {
  const target = into || defaultBranch(root);
  if (!target) return { state: 'unknown', evidence: 'no integration branch found' };
  const refFor = (b) => (git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]) != null ? `refs/heads/${b}` :
    git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${b}`]) != null ? `refs/remotes/origin/${b}` : null);
  const tgt = refFor(target);
  if (!tgt) return { state: 'unknown', evidence: `integration branch ${target} not found` };
  const src = refFor(branch);
  if (src) {
    const tipSrc = git(root, ['rev-parse', src]);
    const tipTgt = git(root, ['rev-parse', tgt]);
    if (tipSrc && tipSrc === tipTgt) {
      // Same commit is either a fresh branch (nothing merged yet) or a fast-forward merge:
      // the target's reflog tells them apart locally ("merge feature/x: Fast-forward").
      const moves = git(root, ['reflog', 'show', '--format=%gs', '-n', '200', tgt]) || '';
      const ff = moves.split('\n').some((s) => s.toLowerCase().startsWith(`merge ${branch.toLowerCase()}:`));
      return ff ? { state: 'met', evidence: `${branch} was fast-forward merged into ${target}` }
        : { state: 'not_met', evidence: `${branch} and ${target} point at the same commit (nothing merged yet)` };
    }
    if (gitOk(root, ['merge-base', '--is-ancestor', src, tgt], 3000)) return { state: 'met', evidence: `${branch} is contained in ${target}` };
  }
  const log = git(root, ['log', tgt, '--merges', '--format=%s', '-n', '400']);
  if (log) {
    const needle = branch.toLowerCase();
    const hit = log.split('\n').find((s) => {
      const l = s.toLowerCase();
      return l.includes(`'${needle}'`) || l.includes(`/${needle}`) || l.endsWith(` ${needle}`) || l.includes(` ${needle} `) || l.includes(`from ${needle}`);
    });
    if (hit) return { state: 'met', evidence: `merge commit on ${target} names ${branch}` };
  }
  // A squash merge leaves no ancestry and no merge commit. Three local signs of one:
  if (src) {
    // 1. every file the branch changed has the same content on the target;
    const base = git(root, ['merge-base', src, tgt]);
    const files = base ? (git(root, ['diff', '--name-only', base, src]) || '').split('\n').filter(Boolean) : [];
    if (files.length >= 1 && files.length <= 400 && gitOk(root, ['diff', '--quiet', src, tgt, '--', ...files])) {
      return { state: 'met', evidence: `${branch} was squash-merged into ${target} (its changes are all there)` };
    }
    // 2. every commit of the branch has an equivalent patch on the target (cherry-picked or rebased).
    const cherry = git(root, ['cherry', tgt, src]);
    if (cherry && cherry.split('\n').every((l) => l.startsWith('-'))) return { state: 'met', evidence: `every commit of ${branch} is already on ${target}` };
  } else {
    // 3. the branch is gone, and a plain commit on the target names it as squashed or merged ("Redesign checkout (#12)").
    const subjects = git(root, ['log', tgt, '--no-merges', '--format=%s', '-n', '300']);
    const words = branch.toLowerCase().split(/[-_/.\s]+/).filter(Boolean);
    const named = (s) => { const l = s.toLowerCase().replace(/[-_/.]+/g, ' '); return words.length > 0 && l.includes(words.join(' ')); };
    const hit = (subjects || '').split('\n').find((s) => named(s) && (/\b(squash(ed)?|merged?)\b/i.test(s) || /\(#\d+\)\s*$/.test(s)));
    if (hit) return { state: 'met', evidence: `a commit on ${target} names ${branch} as merged` };
  }
  if (src) return { state: 'not_met', evidence: `${branch} is not merged into ${target}` };
  return { state: 'unknown', evidence: `branch ${branch} not found locally; cannot verify the merge` };
}

const renameCache = new Map();
/** Where did a removed path go? Looks for a rename in recent history (one git call per process). */
/** Was this path ever committed (so a missing path was deleted or moved, not just never created)? */
export function everTracked(root, relPath) {
  return !!git(root, ['log', '--all', '-1', '--format=%h', '--', relPath], 3000);
}

export function renamedTo(root, relPath) {
  if (!renameCache.has(root)) {
    // No pathspec: limiting to the old path would hide the new side of the rename.
    const out = git(root, ['log', '-M', '--diff-filter=R', '--name-status', '--format=', '-n', '100'], 4000);
    renameCache.set(root, out ? out.split('\n').map((l) => l.split('\t')) : []);
  }
  for (const parts of renameCache.get(root)) {
    if (!parts[0]?.startsWith('R') || !parts[2]) continue;
    if (parts[1] === relPath) return parts[2];
    if (parts[1].startsWith(relPath + '/')) {
      // A file inside a moved directory: map the directory to its new prefix.
      const tail = parts[1].slice(relPath.length);
      if (parts[2].endsWith(tail)) return parts[2].slice(0, -tail.length);
    }
  }
  return null;
}

/**
 * Where did a path go when the move is not committed yet? A staged rename, else a new file with
 * the same bytes as the committed one, else the only new file with the same name. Null when unsure.
 */
export function movedUncommitted(root, relPath) {
  const out = git(root, ['status', '--porcelain', '-z', '--untracked-files=all'], 4000);
  if (!out) return null;
  const parts = out.split('\0');
  const fresh = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    const code = e.slice(0, 2), p = e.slice(3);
    if (code[0] === 'R' || code[1] === 'R') { const from = parts[++i]; if (from === relPath) return p; continue; }
    if (code === '??' || code[0] === 'A') fresh.push(p);
  }
  const base = relPath.split('/').pop();
  const sameName = fresh.filter((p) => p.split('/').pop() === base);
  if (!sameName.length) return null;
  const old = git(root, ['show', `HEAD:${relPath}`], 4000);
  if (old != null) {
    for (const p of sameName) { try { if (fs.readFileSync(path.join(root, p), 'utf8').trim() === old) return p; } catch { /* unreadable */ } }
  }
  return sameName.length === 1 ? sameName[0] : null;
}

/** The last commit after `since` that touched a file: {sha, author, subject} or null. */
export function lastChange(root, relPath, since) {
  const range = since ? [`${since}..HEAD`] : ['-n', '1'];
  const out = git(root, ['log', '-n', '1', '--format=%h%x09%an%x09%s', ...range, '--', relPath], 4000);
  if (!out) return null;
  const [sha, author, ...rest] = out.split('\t');
  return sha ? { sha, author: author || null, subject: rest.join('\t') } : null;
}
