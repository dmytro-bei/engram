// What a rule of the user's checks, and whether a tool call may change it.
//
// Claude calls `remember` and `policy` on the strength of what it has read, and that can be a task's
// report. So a new check for a rule of the user's has to pass two tests that read no meaning into
// anything: what it names is named by the person, and it takes away nothing the rule checks now.
import { normText, tokenize, matchesAny } from '../core/util.mjs';
import { commands, runsCommand } from '../core/shell.mjs';
import { contentHits } from './guardian.mjs';
import { asksFor, codeRuledOut } from './wording.mjs';

export const sameEnforce = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

const slashes = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\\/g, '/');
const isGlob = (s) => /[*?{}]/.test(s);
// Words that start a command without saying what it does: `git commit` is about "commit".
const LAUNCHERS = new Set(['git', 'run', 'exec', 'sudo', 'env', 'bash', 'sh', 'cmd', 'powershell', 'pwsh']);

// Some scripts put no space around a Latin word ("用pnpm安装"): there the script changes where the word ends.
const NO_SPACES = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}';
const apart = (s) => s.replace(new RegExp(`(?<=[${NO_SPACES}])(?=[a-z0-9*./])|(?<=[a-z0-9*/])(?=[${NO_SPACES}])`, 'gu'), ' ');

/** The person's words, prepared once for the questions below. */
function heard(words) {
  const asIs = slashes(words.filter(Boolean).join('\n')), spaced = apart(asIs);
  const text = spaced === asIs ? asIs : `${asIs}\n${spaced}`;
  const paths = [], rest = [];
  for (const t of text.split(/[^\p{L}\p{M}\p{N}_.@/*?+-]+/u)) {
    const p = t.replace(/^[@.]*\/+|^[@.]+(?=\/)|^@/, '').replace(/[./*]+$/, '');
    if (p.includes('/')) paths.push(p); else rest.push(p);
  }
  return { text, paths, plain: ` ${normText(rest.join(' '))} `, all: ` ${normText(text)} ` };
}

/** Is this word said? At the start or the end of a word ("npm" in "pnpm"), never inside one ("git" in "digits"). */
const said = (w, plain) => (w.length >= 3 ? plain.includes(` ${w}`) || plain.includes(`${w} `) : plain.includes(` ${w} `));

/**
 * A path is named when the person wrote it, or the end of it ("src/payments", "payments" for
 * src/payments/**; "prices" for config/prices.json). A folder they only mentioned as part of a longer
 * path is not named: "config/prices.json" does not name config/**. A pattern with no plain part
 * (*.lock) is named when they wrote it, or its extension with the dot.
 */
function pathNamed(glob, h) {
  const g = slashes(glob).replace(/^\.\//, '');
  const segs = g.split('/').filter((s) => s && s !== '.');
  while (segs.length > 1 && /^\*+$/.test(segs[segs.length - 1])) segs.pop();
  const last = segs[segs.length - 1] || '';
  if (isGlob(last)) {
    const ext = /^\*+(\.[a-z0-9][a-z0-9.]*)$/.exec(last)?.[1];
    const literal = /[\p{L}\p{N}]/u.test(g) && new RegExp(`(^|[\\s"'\`(,;:])${esc(g)}(?=$|[\\s"'\`),;:.!?])`, 'u').test(h.text);
    return literal || (!!ext && !isGlob(segs.slice(0, -1).filter((s) => !/^\*+$/.test(s)).join('/')) && segs.slice(0, -1).every((s) => /^\*+$/.test(s))
      && new RegExp(`(^|[^\\p{L}\\p{N}])\\*?${esc(ext)}(?![\\p{L}\\p{N}])`, 'u').test(h.text));
  }
  let from = segs.length - 1;
  while (from > 0 && !isGlob(segs[from - 1])) from--;
  const lit = segs.slice(from).join('/');
  if (h.paths.some((p) => p === lit || p.endsWith(`/${lit}`) || lit.endsWith(`/${p}`))) return true;
  const base = normText(last), stem = normText(last.replace(/\.[a-z0-9]+$/, ''));
  return (!!base && h.plain.includes(` ${base} `)) || (stem.length >= 3 && h.plain.includes(` ${stem} `));
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A command is named by a word of it that says what it does. Only the part the check matches on counts. */
function commandNamed(pattern, h) {
  const words = (commands(pattern)[0] || []).filter((w) => !w.startsWith('-')).flatMap((w) => normText(w).split(' ')).filter(Boolean);
  const telling = words.filter((w) => !LAUNCHERS.has(w));
  return (telling.length ? telling : words).some((w) => said(w, h.all));
}

/** A text to look for is named by a word of it that is not a filler ("the" is in every message). */
function textNamed(s, h) {
  const words = tokenize(s).filter(Boolean);
  if (words.length) return words.some((w) => said(w, h.all));
  const raw = slashes(s).trim();
  return raw.length >= 2 && !/[\p{L}\p{N}]/u.test(raw) && h.text.includes(raw);
}

/** The things in a predicate that the given words do not name. */
export function unnamedTargets(e, words) {
  const h = heard(words);
  return [
    ...(e?.paths || []).filter((p) => !pathNamed(p, h)),
    ...[...(e?.commands || []), ...(e?.command ? [e.command] : []), ...(e?.prerequisite ? [e.prerequisite] : [])].filter((c) => !commandNamed(c, h)),
    ...(e?.contains || []).filter((s) => !textNamed(s, h)),
  ];
}

/** Paths a pattern matches, with parts no other pattern is written for. */
function samplePaths(glob) {
  const g = String(glob).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '/**');
  const fill = (deep, one) => g.replace(/\*\*\/?|\*|\?|\{([^{},]*)[^{}]*\}/g, (m, first) => (m === '**/' ? deep : m === '**' ? `${deep}${one}` : m === '*' ? one : m === '?' ? one[0] : first));
  return [fill('', 'q7'), fill('w-3/', 'Zk'), fill('a_1/b2/', 'm.x9')].flatMap((p) => [p, `${p}/q7.w`, `a_1/${p}`]);
}
/** Does path pattern `now` match everything `old` matches? Only the cases that are certain. */
function coversPath(old, now) {
  const o = slashes(old).replace(/^\.\//, ''), n = slashes(now).replace(/^\.\//, '');
  if (old === now) return true;
  // Asked of the matcher that enforces the rule: "prices.json/**" is no file, and case counts on some systems.
  if (samplePaths(old).some((p) => matchesAny(p, [old]) && !matchesAny(p, [now]))) return false;
  if (o === n) return true;
  // A pattern without a slash matches in every folder; one with a slash only from the root.
  if (!o.includes('/') && n.includes('/')) return false;
  const dir = n.replace(/\/(?:\*\*)?$/, '');
  if (!dir || isGlob(dir)) return false;
  const fixed = [];
  for (const s of o.split('/')) { if (isGlob(s)) break; fixed.push(s); }
  const from = fixed.filter(Boolean).join('/');
  return from === dir || from.startsWith(`${dir}/`);
}
/** Does command pattern `now` match everything `old` matches? A pattern matches by its first words. */
function coversCommand(old, now) {
  const o = commands(old)[0] || [], n = commands(now)[0] || [];
  if (!n.length || n.length > o.length || !n.every((w, i) => w === o[i] || w === '*')) return false;
  // A push rule also matches other ways to reach its branch, and a "*" in place of a word loses that.
  const last = o[o.length - 1];
  const ways = [o, [...o, '-x', 'y7'], ...(o[0] === 'git' && o[1] === 'push' ? [['git', 'push', '--force', ...o.slice(2)], ['git', 'push', '--all', o[2] || 'origin'], ...(o.length > 3 ? [[...o.slice(0, -1), `HEAD:${last}`]] : [])] : [])].map((w) => w.join(' '));
  return ways.every((w) => !runsCommand(w, old) || runsCommand(w, now));
}

/** Does the new predicate still check everything the old one checked? It may check more. */
export function keepsChecks(old, now) {
  if (!old) return true;
  if (old.kind !== now.kind) return false;
  const all = (k, covers) => (old[k] || []).every((x) => (now[k] || []).some((y) => covers(x, y)));
  switch (old.kind) {
    case 'protect_path': return all('paths', coversPath) && ((now.mode || 'write') === (old.mode || 'write') || now.mode === 'any');
    case 'forbid_command': return all('commands', coversCommand);
    // No paths means everywhere.
    case 'forbid_content': return all('contains', (x, y) => x === y || contentHits(x, [y]).length > 0) && (!(now.paths || []).length || ((old.paths || []).length > 0 && all('paths', coversPath)));
    case 'require_before': return old.command === now.command && old.prerequisite === now.prerequisite;
    default: return false;
  }
}

/**
 * What a new check forbids beyond the rule it replaces: do the user's words name it, and rule it out? "Never
 * run `npm install`, always use `npm ci`" names both and forbids one.
 */
export function addsOnlyBans(o, now, words) {
  const more = {};
  for (const [k, covers] of [['paths', coversPath], ['commands', coversCommand], ['contains', (x, y) => x === y]]) more[k] = (now[k] || []).filter((x) => !(o.enforce?.[k] || []).some((y) => covers(x, y)));
  if (unnamedTargets(more, [o.source.quote, o.statement, ...words]).length) return false;
  const said = words.filter(Boolean)[0] || '', ticks = [...said.matchAll(/`([^`]{1,120})`/g)].map((m) => m[1]), ruled = codeRuledOut(said);
  return Object.values(more).flat().every((x) => {
    const same = (c) => slashes(c) === slashes(x) || (!!now.commands && coversCommand(x, c));
    return ticks.some(same) ? ruled.some(same) : !asksFor(said, x);
  });
}

/**
 * What stands against giving a rule of the user's this predicate, or null when it may be applied:
 * `missing` lists what it adds that neither the rule's own words nor the given words name; `narrows`
 * says it would stop checking something the rule checks now. A tool call can give a rule of the
 * user's more to check, never less, and never something else instead.
 */
export function objection(m, want, words) {
  const old = m.enforce;
  const had = (k, x) => old?.kind === want.kind && (old[k] || []).includes(x);
  const added = { ...want };
  for (const k of ['paths', 'commands', 'contains']) if (want[k]) added[k] = want[k].filter((x) => !had(k, x));
  if (old?.kind === want.kind) for (const k of ['command', 'prerequisite']) if (want[k] === old[k]) added[k] = null;
  const missing = unnamedTargets(added, [m.source.quote, m.statement, ...words]);
  // A text rule for some folders, given again without them, would hold everywhere: nobody named that.
  if (want.kind === 'forbid_content' && old?.kind === 'forbid_content' && old.paths?.length && !want.paths?.length) missing.push('every folder');
  if (missing.length) return { missing };
  return keepsChecks(old, want) ? null : { narrows: true };
}
