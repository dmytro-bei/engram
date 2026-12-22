// `engram check`: hold what is staged (or any diff) against the project's rules, outside Claude.
// A teammate who never opens Claude Code, or a commit made by hand, meets the same rules through
// a pre-commit hook. Read-only: it never changes memory and never counts a violation.
import fs from 'node:fs';
import path from 'node:path';
import { git } from '../core/git.mjs';
import { isEffective } from '../core/schema.mjs';
import { matchesAny, escapeRe, clip } from '../core/util.mjs';
import { runsCommand } from '../core/shell.mjs';
import { canBlock } from './guardian.mjs';
import { checkExpiry } from './validator.mjs';

/** Parse a unified diff into [{path, status, added: [{n, text}]}] (new side only). */
export function parseDiff(text) {
  const files = [];
  let cur = null, n = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) { cur = { path: null, status: 'changed', added: [] }; files.push(cur); continue; }
    if (!cur) continue;
    if (line.startsWith('new file mode')) cur.status = 'added';
    else if (line.startsWith('deleted file mode')) cur.status = 'deleted';
    else if (line.startsWith('rename to ')) cur.path = unquote(line.slice(10));
    else if (line.startsWith('+++ ')) { const p = unquote(line.slice(4)); if (p !== '/dev/null') cur.path = p.replace(/^b\//, ''); }
    else if (line.startsWith('--- ')) { const p = unquote(line.slice(4)); if (p !== '/dev/null' && !cur.path) cur.path = p.replace(/^a\//, ''); }
    else if (line.startsWith('@@')) { const m = /\+(\d+)/.exec(line); n = m ? Number(m[1]) : 0; }
    else if (line.startsWith('+')) { cur.added.push({ n, text: line.slice(1) }); n++; }
    else if (!line.startsWith('-') && !line.startsWith('\\')) n++;
  }
  return files.filter((f) => f.path);
}
const unquote = (p) => { const t = p.trim().replace(/\t.*$/, ''); return t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t; };

// Files whose lines are commands someone will run.
const COMMAND_FILE = /(^|\/)(package\.json|Makefile|GNUmakefile|Dockerfile[^/]*|Procfile|Justfile|justfile|Taskfile\.ya?ml|Rakefile|tox\.ini|noxfile\.py)$|\.(sh|bash|zsh|ps1|bat|cmd|mk)$|^\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)\.gitlab-ci\.yml$|^\.circleci\/config\.yml$|^(bin|scripts)\/[^/.]+$/;

/** The command a line of a command file holds, if it can be read off. */
function commandIn(line) {
  const t = line.trim();
  let m;
  if ((m = /^"[^"]+"\s*:\s*"(.+)"\s*,?$/.exec(t))) return m[1].replace(/\\"/g, '"');   // package.json script
  if ((m = /^(?:-\s+)?(?:run|script|command)\s*:\s*(.+)$/.exec(t))) return m[1].replace(/^["']|["']$/g, '');
  if ((m = /^(?:RUN|CMD|ENTRYPOINT)\s+(.+)$/.exec(t))) return m[1];
  if ((m = /^-\s+(.+)$/.exec(t))) return m[1].replace(/^["']|["']$/g, '');
  if ((m = /^@(.+)$/.exec(t))) return m[1];
  return t;
}

/** One rule against the diff: the places that break it. */
function breaks(m, files) {
  const e = m.enforce;
  const out = [];
  if (e.kind === 'protect_path' && e.mode !== 'read') {
    for (const f of files) if (matchesAny(f.path, e.paths)) out.push(`${f.path}: file is ${f.status}`);
  } else if (e.kind === 'forbid_content') {
    for (const f of files) {
      if (e.paths?.length && !matchesAny(f.path, e.paths)) continue;
      for (const l of f.added) for (const w of e.contains) if (new RegExp(`${/^[A-Za-z0-9_$]/.test(w) ? '(^|[^A-Za-z0-9_$])' : ''}${escapeRe(w)}${/[A-Za-z0-9_]$/.test(w) ? '($|[^A-Za-z0-9_])' : ''}`).test(l.text)) out.push(`${f.path}:${l.n}: ${clip(l.text.trim(), 100)}`);
    }
  } else if (e.kind === 'forbid_command' || e.kind === 'avoid_command') {
    for (const f of files) {
      if (!COMMAND_FILE.test(f.path)) continue;
      for (const l of f.added) {
        const cmd = commandIn(l.text);
        if (!cmd || !e.commands.some((c) => runsCommand(cmd, c))) continue;
        if (e.kind === 'avoid_command' && (e.needs?.length ? e.needs.every((w) => cmd.includes(w)) : cmd.includes(e.instead))) continue;
        out.push(`${f.path}:${l.n}: ${clip(l.text.trim(), 100)}`);
      }
    }
  }
  return out;
}

/**
 * Check a diff against the rules in force. Returns {text, code}: code 1 when a rule the user stated
 * (or one written in the project's instruction files) is broken. Rules that were never confirmed,
 * and lessons, are listed but do not fail the check.
 */
export function checkDiff(doc, root, diffText) {
  const files = parseDiff(diffText);
  if (!files.length) return { text: 'engram: nothing to check (no changes in the diff).', code: 0 };
  const rules = doc.memories.filter((m) => isEffective(m) && m.enforce && !m.expires.some((x) => checkExpiry(root, x).state === 'met'));
  const broken = [], noted = [];
  for (const m of rules) {
    const hits = breaks(m, files);
    if (hits.length) (canBlock(m) ? broken : noted).push({ m, hits });
  }
  const lines = [];
  const show = ({ m, hits }, mark) => {
    lines.push(`${mark} ${m.statement} (id: ${m.id})`);
    if (m.reason) lines.push(`    why: ${m.reason}`);
    const who = m.source.by && m.source.by !== 'user' ? m.source.by : m.source.saidBy ? `${m.source.saidBy} (per git config)` : m.source.authority === 'explicit' ? 'the user' : null;
    if (who) lines.push(`    ${m.source.authority === 'written' && m.source.role !== 'team' ? 'written in' : 'said by'}: ${who}${m.decidedOn?.date ? `, ${m.decidedOn.date}` : `, recorded ${m.createdAt.slice(0, 10)}`}`);
    for (const h of hits.slice(0, 5)) lines.push(`    broken by: ${h}`);
    if (hits.length > 5) lines.push(`    and ${hits.length - 5} more`);
  };
  if (broken.length) {
    lines.push(`engram: ${broken.length} rule${broken.length > 1 ? 's are' : ' is'} broken by these changes.`);
    for (const b of broken) show(b, '✗');
  } else lines.push(`engram: these changes break none of the ${rules.filter(canBlock).length} rule(s) in force (${files.length} file${files.length > 1 ? 's' : ''} checked).`);
  if (noted.length) {
    lines.push('Also recorded, not confirmed as a rule of the project (does not fail the check):');
    for (const b of noted) show(b, '•');
  }
  return { text: lines.join('\n'), code: broken.length ? 1 : 0 };
}

/** The staged changes as a diff, or null outside a git repository. */
export const stagedDiff = (root) => git(root, ['diff', '--cached', '--no-color', '--unified=0', '--find-renames'], 15000);

const HOOK_MARK = '# engram check';

/**
 * Install the check as a pre-commit hook. Never over a hook that is already there: then the line
 * to add is printed instead. `cli` is the absolute path of this plugin's cli.mjs.
 */
export function installGitHook(root, cli) {
  const rel = git(root, ['rev-parse', '--git-path', 'hooks']);
  if (!rel) return { text: 'engram: this is not a git repository, so there is no hook to install.', code: 1 };
  const dir = path.resolve(root, rel);
  const file = path.join(dir, 'pre-commit');
  const posix = cli.replace(/\\/g, '/');
  // The path baked in at install time moves when the plugin updates: fall back to the newest installed copy.
  const script = ['#!/bin/sh', HOOK_MARK,
    '# Holds what is staged against the project rules ENGRAM keeps. Skip once with: git commit --no-verify',
    'command -v node >/dev/null 2>&1 || exit 0',
    `cli="${posix}"`,
    'if [ ! -f "$cli" ]; then for f in "$HOME"/.claude/plugins/cache/*/engram/*/src/cli.mjs; do [ -f "$f" ] && cli="$f"; done; fi',
    '[ -f "$cli" ] || exit 0',
    'node "$cli" check || exit 1', ''].join('\n');
  let cur = null; try { cur = fs.readFileSync(file, 'utf8'); } catch { /* no hook yet */ }
  if (cur != null && cur.includes(HOOK_MARK)) return { text: `engram: the pre-commit check is already installed (${(path.relative(root, file) || file).replace(/\\/g, '/')}).`, code: 0 };
  if (cur != null) return { text: `engram: ${(path.relative(root, file) || file).replace(/\\/g, '/')} already exists and was left untouched. To run the check from it, add this line:\n  node "${posix}" check || exit 1`, code: 1 };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, script, { mode: 0o755 });
  try { fs.chmodSync(file, 0o755); } catch { /* not supported here */ }
  return { text: `engram: installed ${(path.relative(root, file) || file).replace(/\\/g, '/')}. Every commit is now held against the project rules; skip once with git commit --no-verify.`, code: 0 };
}
