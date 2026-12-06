// Read-only git queries. Every call is local (no fetch, no network), bounded by a
// timeout, and returns null on any error so callers can treat "unknown" honestly.
import { execFileSync } from 'node:child_process';

export function git(root, args, timeout = 3000) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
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
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', src, tgt], { cwd: root, stdio: 'ignore', timeout: 3000 });
      return { state: 'met', evidence: `${branch} is contained in ${target}` };
    } catch { /* fall through to merge-commit search */ }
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
