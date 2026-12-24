// Scribe: writes a rule down from the user's own words, in code, before Claude does anything.
//
// The Observer only notices that a message may hold a lasting rule and asks Claude to record it.
// That leaves the capture to model behaviour. The Scribe closes the gap for sentences whose wording
// leaves no doubt ("from now on…", "never edit X", "leave billing alone until … is merged"): the
// prompt hook stores them itself as a provisional record, with the quote, the name git knows, the
// time, and whatever the sentence itself says about why, where and until when. Claude is then asked
// to complete or dismiss that record; nothing depends on Claude remembering to call a tool.
//
// Everything here is pure text handling over the prompt plus read-only looks at the project
// (does this folder exist, is there such a branch). English wording only; other languages go
// through Claude and the remember tool, as before.
//
// The prompt it is given holds the person's words only: the engine drops reports, reminders and other
// sessions' messages first (observer.humanWords), so nothing here has to guess whose a sentence is.
import { withoutPastes } from './observer.mjs';
import { straight, codeRuledOut } from './wording.mjs';

import fs from 'node:fs';
import path from 'node:path';
import { git } from '../core/git.mjs';
import { extractPaths, clip } from '../core/util.mjs';

const LEAD_IN = /^(?:(?:oh|ok(?:ay)?|also|and|so|btw|by the way|please|note|fyi|heads up|one more thing|remember|hey|right|well|actually)\b[,:\s-]*)+/i;

// A sentence about the task in front of us, not about the project.
const TASK_LOCAL = /\b(yet|right now|this (?:one|time|case)|on line \d+|(?:for|in) this (?:task|pr|fix|commit|session|change|branch)|that'?s wrong|fix (?:that|it)\b|can you check|find out why)\b|^just (?:fix|do|use)\b|^i (?:think|guess|suspect)\b/i;
const ONE_OFF = /\b(never mind|same error|undo that|(?:it|that) (?:always|never|still|keeps)|i (?:always forget|can never remember)|just (?:tell|show)|only answer|just this once|for now)\b|\b(?:don'?t|do not) change anything\b(?! (?:in|under|inside)\b)|\bno (?:changes|edits)\b/i;
const LASTING = /\b(from now on|going forward|from here on|in (?:the )?future|as a rule|the rule is|by convention|our convention|we (?:agreed|decided)|for the record|remember that|keep in mind|in this (?:project|repo|repository|codebase)|we(?:'ll| will)? use\b|we(?:'re| are) (?:standardi[sz]ing on|going with|switching to)|let'?s (?:go with|use|stick (?:to|with)|not|avoid)|we no longer|off[- ]limits|hands off|only ever|\bfrozen\b|\bfreeze\b|deprecated|(?:belongs to|owned by)|\bpolicy\b|rule of thumb|ask me before|should always|we don'?t \w+ anymore)\b/i;
const LABEL = /^(?:team )?(?:policy|rule|convention|decision|standard)\s*:/i;
const OPENER = /^(?:never|always|don'?t|do not|avoid|prefer|stick (?:to|with)|keep (?:out|away)|stay out|leave .+ (?:alone|as is|untouched)|stop \w+ing|hold off|no one|nobody|whenever|every time|when you)\b|^use .+(?:,? not |instead of |rather than )/i;
const GENERAL = /\b(?:all|every|each|any) .+ (?:must|should|needs?|requires?)\b|\b(?:must|should) (?:always|never)\b|\b(?:don'?t|leave|hold|freeze) .+ (?:until|till)\b|\bkeep .+ (?:until|till) (?:\d{4}-\d\d-\d\d|.*\b(?:merged|released|tagged|ships?|shipped|lands?|signs? off|sign-?off|launch(?:es|ed)?|deadline)\b)|\b(?:needs?|requires?) (?:sign-?off|approval|review|a ticket|tests)\b/i;
const DESCRIPTIVE = /\b(?:that|which|it|this) (?:always|never)\b|\bso that .* (?:always|never)\b/i;
const HAS_ANCHOR = /\b(until|till|folder|directory|file|files|branch|repo|main|master|prod|production)\b|[\w-]+\/[\w./*-]+|\b[\w-]+\.[a-z]{1,5}\b|`[^`]+`/i;
const HAS_REASON = /\b(because|since|so that|otherwise|due to)\b/i;
const WORK_VERB = /^(?:fix|add|remove|delete|run|update|upgrade|make(?! sure)|show|explain|write|create|implement|refactor|rename|move|check|look|find|try|debug|test|build|deploy|install|open|read|list|print|tell|give|help|change|edit|revert|commit|push|merge|review|summari[sz]e|describe|compare|generate|convert|set up|setup|clean)\b/i;

/** Sentences of a prompt, without pasted blocks. */
export function sentencesOf(prompt) {
  return withoutPastes(straight(prompt))
    .split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim().replace(LEAD_IN, '').trim()).filter(Boolean);
}

/** Does the wording of one sentence leave no doubt that it sets a lasting rule? */
export function isLasting(s, next = '') {
  if (s.length < 12 || /\?\s*$/.test(s)) return false;
  if (TASK_LOCAL.test(s) && !LASTING.test(s) && !/\b(until|till)\b/i.test(s)) return false;
  if (ONE_OFF.test(s)) return false;
  // "That test never passes", "the build always fails": a description of what happens, not a rule.
  if (/\b(?:always|never|still|keeps?) (?:fails?|works?|passes|happens|breaks|crashes|runs|times out|shows?|returns?)\b/i.test(s) && !/\b(must|should|will|shall)\b/i.test(s)) return false;
  if (LASTING.test(s) || LABEL.test(s)) return true;
  if (/\bhere\b/i.test(s) && !/\b(always|never|until|whenever)\b/i.test(s)) return false;
  if (/^(?:make sure|ensure)\b/i.test(s)) return /\b(all|every|each|any|always|never|whenever)\b/i.test(s);
  if (WORK_VERB.test(s) && !/\b(always|never|whenever|every time)\b/i.test(s)) return false;
  // A bare "don't …" with nothing to hold on to is about this task, unless a reason comes with it.
  if (/^(?:don'?t|do not|stop \w+ing)\b/i.test(s) && !HAS_ANCHOR.test(s) && !HAS_REASON.test(s) && !/\b(always|ever|anymore|any more)\b/i.test(s)) {
    return /^(?:because|since|rationale|reason|why)\b/i.test(next);
  }
  if (OPENER.test(s) || GENERAL.test(s)) return true;
  return /\b(always|never)\b/i.test(s) && !DESCRIPTIVE.test(s);
}

// ───────────────────────── what the sentence itself says ─────────────────────────

/** The reason given in the sentence, or in a short sentence right after it. */
export function reasonOf(s, next = '') {
  const r = rawReason(s, next);
  return r ? r.split(/\s+[—–]\s+|;\s+|\s+-\s+/)[0].trim() || null : null;
}
function rawReason(s, next) {
  let m;
  if ((m = /\b(because of|due to)\s+(.{3,200}?)(?:[.!]?$)/i.exec(s))) return clip(`${m[1].toLowerCase()} ${m[2]}`.trim(), 240);
  if ((m = /\b(?:because|since|as)\s+(?!soon\b|long\b|well\b|a rule\b)(.{6,200}?)(?:[.!]?$)/i.exec(s)) && /\b(?:because|since)\b/i.test(s)) return clip(m[1].trim(), 240);
  if ((m = /\b(so that|otherwise)\s+(.{3,200}?)(?:[.!]?$)/i.exec(s))) return clip(`${m[1].toLowerCase()} ${m[2]}`.trim(), 240);
  // "billing is being rewritten — leave it alone" / "leave it alone: it is audited": the stating clause.
  const parts = s.split(/\s+[—–-]\s+|;\s+|:\s+/).map((x) => x.trim()).filter((x) => x.split(/\s+/).length >= 3);
  if (parts.length === 2) {
    const instructs = (x) => OPENER.test(x) || GENERAL.test(x) || /\b(always|never|must|should|don'?t|do not|leave|use|keep)\b/i.test(x);
    const stating = parts.find((x) => !instructs(x));
    if (stating && parts.some(instructs)) return clip(stating.replace(/[.!]+$/, ''), 240);
  }
  const n = String(next || '').trim();
  if (n && n.split(/\s+/).length <= 30 && !/\?\s*$/.test(n)) {
    if ((m = /^(?:rationale|reason|why|background|context)\s*:\s*(.+)$/i.exec(n))) return clip(m[1].replace(/[.!]+$/, ''), 240);
    if ((m = /^(?:because|since)\s+(.+)$/i.exec(n))) return clip(m[1].replace(/[.!]+$/, ''), 240);
    if (/\b(last time|that way|outage|incident|we lost|broke prod|got burned)\b/i.test(n)) return clip(n.replace(/[.!]+$/, ''), 240);
  }
  return null;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'venv', '.venv', '__pycache__', 'vendor', '.engram', '.next', 'coverage']);
const GENERIC = new Set(['src', 'app', 'lib', 'test', 'tests', 'docs', 'bin', 'code', 'main', 'pkg']);

/** Folders of the project by name (three levels down, bounded): name -> [relative paths]. */
export function folderIndex(root) {
  const idx = new Map();
  let seen = 0;
  const walk = (rel, depth) => {
    if (depth > 3 || seen > 2000) return;
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      seen++;
      const sub = rel ? `${rel}/${e.name}` : e.name;
      const k = e.name.toLowerCase();
      idx.set(k, [...(idx.get(k) || []), sub]);
      walk(sub, depth + 1);
    }
  };
  walk('', 1);
  return idx;
}

/**
 * The places a sentence names. Returns {paths: globs, ambiguous: [[candidates]], unnamed: bool}.
 * A written path counts when it exists. A bare word counts only when exactly one folder has that
 * name and the sentence uses it as a place ("touch billing", "the billing folder", "in billing").
 */
export function placesOf(root, s) {
  const paths = new Set();
  const ambiguous = [];
  const asGlob = (rel) => { try { return fs.statSync(path.join(root, rel)).isDirectory() ? `${rel.replace(/\/$/, '')}/**` : rel; } catch { return null; } };
  for (const raw of [...extractPaths(s), ...[...s.matchAll(/`([^`\s]+)`/g)].map((m) => m[1])]) {
    const rel = raw.replace(/^\.\//, '').replace(/\/\*\*?$/, '').replace(/\/$/, '');
    if (!rel || rel.includes('..') || path.isAbsolute(rel)) continue;
    const g = asGlob(rel);
    if (g) paths.add(g);
  }
  if (!paths.size) {
    let idx = null;
    const words = s.replace(/`/g, '').split(/[^A-Za-z0-9_-]+/).filter(Boolean);
    words.forEach((w, i) => {
      const k = w.toLowerCase();
      if (k.length < 3 || GENERIC.has(k)) return;
      const before = (words[i - 1] || '').toLowerCase(), before2 = (words[i - 2] || '').toLowerCase(), after = (words[i + 1] || '').toLowerCase();
      const placed = /^(touch|edit|modify|change|refactor|in|inside|under|within|of|off|from|into|leave|keep|freeze)$/.test(before)
        || (before === 'the' && /^(touch|edit|modify|change|refactor|in|inside|under|within|of|off|from|into|leave|keep|freeze)$/.test(before2))
        || /^(folder|directory|dir|module|package|code|files|tests|alone)$/.test(after) || (after === 'is' && /^(off|frozen)/i.test(words[i + 2] || ''));
      if (!placed) return;
      idx = idx || folderIndex(root);
      const hits = idx.get(k) || [];
      if (hits.length === 1) paths.add(`${hits[0]}/**`);
      else if (hits.length > 1) ambiguous.push(hits.slice(0, 6));
    });
  }
  // A parent is dropped when its child is also named.
  const list = [...paths];
  const out = list.filter((p) => !list.some((q) => q !== p && q.startsWith(p.replace(/\/?\*\*$/, '') + '/')));
  return { paths: out.slice(0, 8), ambiguous };
}

const BAN_CHANGE = /\b(?:never|don'?t|do not|must not|mustn'?t|stop|avoid|no one (?:should|may)|nobody (?:should|may))\s+(?:\w+\s+){0,2}?(?:edit|touch|modify|chang|delet|renam|mov|refactor|writ|alter|rewrit)\w*\b|\bleave\b.{1,60}\b(?:alone|as is|untouched)\b|\boff[- ]limits\b|\bhands off\b|\b(?:stay|keep) out of\b|\bis frozen\b|\bfreeze\b/i;
/** Does the sentence forbid changing something ("leave X alone", "never edit X", "X is frozen")? */
export const bansChange = (s) => BAN_CHANGE.test(String(s || ''));

const PROGRAMS = new Set(['npm', 'yarn', 'pnpm', 'bun', 'npx', 'pip', 'pipenv', 'poetry', 'uv', 'conda', 'jest', 'mocha', 'vitest', 'pytest', 'unittest', 'make', 'grunt', 'gulp', 'webpack', 'tsc', 'eslint', 'prettier', 'black', 'flake8', 'ruff', 'docker-compose', 'gradle', 'mvn', 'bundle', 'rake', 'go', 'cargo']);
/** "use pnpm, not npm" / "pnpm instead of npm": {use, not} when the replaced thing is a known program or is in backticks. */
export function swapOf(s) {
  const m = /\buse\s+`?([\w./@+-]+(?: [\w./@+-]+){0,2}?)`?\s*(?:,\s*|\s+)(?:not|instead of|rather than)\s+(?:(?:plain|bare|raw|the)\s+)*(`?)([\w./@+-]+)\2/i.exec(s)
    || /`?([\w./@+-]+)`?\s+(?:instead of|rather than)\s+(?:(?:plain|bare|raw|the)\s+)*(`?)([\w./@+-]+)\2/i.exec(s);
  if (!m) return null;
  const not = m[3].toLowerCase(), use = m[1].toLowerCase();
  if (not === use || (!m[2] && !PROGRAMS.has(not))) return null;
  return { use, not };
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A calendar date named in `t`, resolved against today (local time), or null. */
function dateIn(t, today = new Date()) {
  let m;
  if ((m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t))) return `${m[1]}-${m[2]}-${m[3]}`;
  const mon = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS.map((x) => `${x}|${x.slice(0, 3)}`).join('|')})|(${MONTHS.map((x) => `${x}|${x.slice(0, 3)}`).join('|')})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?)(?:,?\\s+(\\d{4}))?\\b`, 'i');
  if ((m = mon.exec(t))) {
    const day = Number(m[1] || m[4]); const name = (m[2] || m[3]).toLowerCase().slice(0, 3);
    const month = MONTHS.findIndex((x) => x.startsWith(name));
    let d = new Date(m[5] ? Number(m[5]) : today.getFullYear(), month, day);
    if (!m[5] && d < new Date(today.getFullYear(), today.getMonth(), today.getDate())) d = new Date(today.getFullYear() + 1, month, day);
    return isNaN(d) ? null : iso(d);
  }
  if ((m = new RegExp(`\\b(?:next\\s+)?(${DAYS.join('|')})\\b`, 'i').exec(t))) {
    const want = DAYS.indexOf(m[1].toLowerCase());
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    d.setDate(d.getDate() + (((want - d.getDay() + 7) % 7) || 7));
    return iso(d);
  }
  if (/\btomorrow\b/i.test(t)) { const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1); return iso(d); }
  return null;
}

/** Local branch names (bounded), for "until the redesign is merged". */
function branches(root) {
  const out = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin']);
  return out ? [...new Set(out.split('\n').map((b) => b.replace(/^origin\//, '')).filter((b) => b && b !== 'HEAD'))].slice(0, 300) : [];
}

/**
 * When the rule ends, read from "until …", "for the next N days", "through <date>".
 * Returns an expiry ({kind:'date'|'branch_merged'|'tag_exists'|'manual', …}) or null.
 */
export function endOf(root, s, next = '', today = new Date()) {
  let m;
  const text = `${s} ${/^(?:once|after|when|that (?:ends|lifts))\b/i.test(String(next).trim()) && String(next).split(/\s+/).length <= 18 ? next : ''}`;
  if ((m = /\bfor the next (\d+|few|couple(?: of)?|two|three|four|five|six)\s+(day|week|month|sprint)s?\b/i.exec(text))) {
    const n = { few: 3, couple: 2, 'couple of': 2, two: 2, three: 3, four: 4, five: 5, six: 6 }[m[1].toLowerCase()] || Number(m[1]);
    const days = { day: 1, week: 7, month: 30, sprint: 14 }[m[2].toLowerCase()];
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n * days);
    return { kind: 'date', at: `${iso(d)}T00:00:00` };
  }
  if ((m = /\b(?:through|up to and including)\s+(.{3,40})/i.exec(text))) {
    const d = dateIn(m[1], today);
    if (d) { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + 1); return { kind: 'date', at: `${iso(x)}T00:00:00` }; }
  }
  m = /\b(?:until|till|unless|once|as soon as|after)\s+(.{2,120}?)(?:[.!;](?:\s|$)|\s+[—–-]\s+|,?\s+(?:because|since|so that)\b|$)/i.exec(text);
  if (!m) return null;
  const cond = m[1].trim();
  const d = dateIn(cond, today);
  if (d) return { kind: 'date', at: `${d}T00:00:00` };
  if (/\b(merged?|lands?|landed)\b/i.test(cond)) {
    const all = branches(root);
    const words = cond.replace(/`/g, '').split(/[^A-Za-z0-9._/-]+/).filter((w) => w.length >= 3 && !/^(the|branch|merged?|lands?|landed|into|main|master|been|has|gets?|is|pr)$/i.test(w));
    const exact = words.find((w) => all.includes(w));
    if (exact) return { kind: 'branch_merged', branch: exact };
    const partial = [...new Set(words.flatMap((w) => all.filter((b) => b.toLowerCase().split(/[-_/.]/).includes(w.toLowerCase()))))];
    if (partial.length === 1) return { kind: 'branch_merged', branch: partial[0] };
  }
  if ((m = /\b(v?\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)\b.*\b(tagged|released|is out|ships?|shipped|lands?|is live)\b/i.exec(cond))) return { kind: 'tag_exists', tag: m[1] };
  return { kind: 'manual', text: clip(cond.replace(/[.!]+$/, ''), 160) };
}

const OBJ = '(?:(?:the|our|any)\\s+|(?:any(?:thing| files?)|files?)\\s+(?:in|under|inside)\\s+(?:the\\s+)?)?`?([\\w./*-]+)`?(?:\\s+(?:folder|directory|dir|module|package|code|files?))?';
const OBJ_END = '\\s*(?:$|[.,;:!]|[—–-]\\s|\\b(?:until|till|unless|because|since|without|for now|while|as|so|again|at all|anymore|any more|ever|by hand|manually|directly)\\b)';
const HANDS_OFF = [
  new RegExp(`\\b(?:edit|touch|modify|change|delete|rename|move|refactor|alter|rewrite|write to)\\s+${OBJ}${OBJ_END}`, 'i'),
  new RegExp(`\\bleave\\s+${OBJ}\\s+(?:alone|as is|as it is|untouched)`, 'i'),
  new RegExp(`${OBJ}\\s+(?:is|are|stays?)\\s+(?:off[- ]limits|frozen|read[- ]only)`, 'i'),
  new RegExp(`\\b(?:hands off|stay out of|keep out of|keep away from|freeze)\\s+${OBJ}`, 'i'),
];
const PRONOUN = /^(it|that|this|them|these|those|anything|everything|there|here|code|files?|stuff|things?)$/i;

/**
 * What a hands-off rule ("leave billing alone", "never edit `config/prices.json`") protects.
 * {paths: [glob]} when the words name one place that exists; {ask: true, word, candidates} when the
 * rule is a hands-off rule but the place cannot be told; null when it is not a hands-off rule.
 */
export function handsOffTarget(root, s) {
  const text = String(s || '');
  if (!bansChange(text)) return null;
  let asked = null;
  for (const re of HANDS_OFF) {
    const m = re.exec(text);
    if (!m) continue;
    const token = m[1].replace(/^\.\//, '').replace(/\/\*\*?$/, '').replace(/[/.]+$/, '');
    if (!token || PRONOUN.test(token)) { asked = asked || { ask: true, word: null, candidates: [] }; continue; }
    if (!token.includes('..') && !path.isAbsolute(token)) {
      try { const st = fs.statSync(path.join(root, token)); return { paths: [st.isDirectory() ? `${token}/**` : token] }; } catch { /* not a path as written */ }
    }
    if (/[*?]/.test(m[1]) && !m[1].includes('..')) return { paths: [m[1]] };
    const hits = /^[\w-]+$/.test(token) ? (folderIndex(root).get(token.toLowerCase()) || []) : [];
    if (hits.length === 1) return { paths: [`${hits[0]}/**`] };
    asked = { ask: true, word: token, candidates: hits.slice(0, 6) };
  }
  if (!asked) return null;
  // "billing is being rewritten — leave it alone": the place is named elsewhere in the sentence.
  const named = placesOf(root, text);
  if (named.paths.length === 1) return { paths: named.paths };
  return { ...asked, candidates: asked.candidates.length ? asked.candidates : (named.ambiguous[0] || []) };
}

/** A checkable rule the sentence itself spells out, or null. Never guesses a content rule. */
export function predicateOf(s, paths) {
  if (paths.length) return { kind: 'protect_path', paths };
  const cmds = codeRuledOut(s).filter((c) => /^(?:\.\/)?[a-z][\w.-]*( [\w:./@=-]+){1,4}$/.test(c));
  if (cmds.length && /\b(?:never|don'?t|do not|must not|stop|avoid)\s+(?:\w+\s+){0,2}?(?:run|use|call|execut|invok)\w*\b/i.test(s)) return { kind: 'forbid_command', commands: cmds };
  const swap = swapOf(s);
  if (swap && /^[\w.@+-]+$/.test(swap.not)) return { kind: 'forbid_command', commands: [swap.not] };
  return null;
}

/**
 * Everything the code can read out of one lasting sentence: a candidate for the Librarian.
 * `by` is the name git knows for whoever is at the keyboard.
 */
/**
 * The rule itself, without the words around it: no "btw" or "from now on" in front, and no
 * because-clause when the reason is kept in its own field. The whole sentence stays as the quote.
 */
function statementOf(s, reason) {
  const whole = s.replace(LABEL, '').trim();
  let t = whole.replace(/^(?:(?:btw|by the way|also|oh|and|ok(?:ay)?|so|please|note)[,:]?\s+)+/i, '')
    .replace(/^(?:from now on|from here on|going forward|in (?:the )?future)[,:]?\s+/i, '');
  if (reason) {
    const i = t.toLowerCase().lastIndexOf(reason.toLowerCase());
    const head = i > 0 ? t.slice(0, i).replace(/[\s,;:—–-]*\b(?:because|since|as|so that)\s*$/i, '') : '';
    if (head && head.length < i) t = head;
  }
  t = t.replace(/[\s,;:—–-]+$/, '');
  if (t.length < 8) t = whole;
  return clip(t.replace(/^./, (c) => c.toUpperCase()), 240);
}

export function draft(root, s, next = '', { today = new Date() } = {}) {
  const ho = handsOffTarget(root, s);
  const paths = ho?.paths || placesOf(root, s).paths;
  const end = endOf(root, s, next, today);
  // The next sentence supplies either the end or the reason, never both.
  const usedNext = end && !/\b(?:until|till|unless|once|as soon as|after|through|for the next)\b/i.test(s);
  const reason = reasonOf(s, usedNext ? '' : next);
  const enforce = predicateOf(s, ho?.paths || []);
  const type = end ? 'temporary_constraint'
    : enforce?.kind === 'protect_path' || bansChange(s) || (enforce && /\b(never|don'?t|do not|must not)\b/i.test(s)) ? 'constraint'
      : /\b(always|from now on|going forward|prefer|convention|as a rule|must|should)\b|,? not |instead of|rather than/i.test(s) ? 'convention' : 'decision';
  return {
    candidate: { type, statement: statementOf(s, reason), reason, scope: { paths }, expires: end ? [end] : [], enforce, confidence: 'high' },
    // A hands-off rule whose folder the words do not settle: someone has to say which one.
    askFolder: ho?.ask ? { word: ho.word, candidates: ho.candidates } : null,
  };
}

/** The lasting sentences of a prompt, each with the sentence after it (which may give its reason or end). */
export function lastingIn(prompt) {
  // Pasted blocks go first: a fence line inside one would pair with a fence the person typed, and take
  // the block's own tag with it.
  const p = withoutPastes(straight(prompt)).replace(/```[\s\S]*?```/g, ' ');
  if (p.trim().startsWith('/')) return [];
  // A list of chores ("1. bump deps 2. don't modify the scripts 3. run tests") is a task, not a
  // policy, unless one of its items says so in so many words.
  const listy = (p.match(/^\s*(?:[-*+]|\d+[.)])\s+/gm) || []).length >= 3;
  const ss = sentencesOf(p).map((s) => s.replace(/^(?:[-*+]|\d+[.)])\s+/, ''));
  const out = [];
  ss.forEach((s, i) => {
    if (s.length > 300 || !isLasting(s, ss[i + 1] || '')) return;
    if (listy && !LASTING.test(s) && !LABEL.test(s)) return;
    out.push({ text: s, next: ss[i + 1] || '' });
  });
  return out;
}
