// Observer: notices durable knowledge in what the user says, and checks that a
// memory claimed to come from the user really is in the user's own words.
import fs from 'node:fs';
import { tokenize } from '../core/util.mjs';

const DECISION_CUES = [
  /\b(always|never|from now on|going forward|in this (project|repo|codebase)|we (use|prefer|don'?t|do not|decided|agreed|always|never)|let'?s (use|go with|stick|keep|not))\b/i,
  /\b(don'?t|do not|must not|mustn'?t|should not|shouldn'?t|avoid|stop) (use|using|touch|touching|edit|editing|change|changing|modify|modifying|run|running|add|adding|commit|import|call)\b/i,
  /\b(leave|keep) [\w./*-]+( [\w./*-]+)? (alone|as is|untouched|frozen)\b/i,
  /\b(until|unless|till) (the |we |it |[\w./-]+ (is|gets) )?(merged?|released?|ships?|done|lands?|redesign|migration|deadline|\d{4}-\d{2}-\d{2})/i,
  /\b(because|the reason (is|being)|since we|so that we)\b.*\b(use|keep|avoid|prefer|need|must|should)\b/i,
  /\b(prefer|instead of|rather than|switch(ed)? (to|from)|replace[sd]? .* with|no longer|not anymore|deprecated)\b/i,
  /\b(remember|note|keep in mind|fyi|heads up)\b.*\b(that|this|we|to)\b/i,
  /\b(convention|policy|decision|we agreed)\b/i,
  /\b(decided|agreed|chose|settled on)\b/i,
  /\b(please|just) remember\b|\bremember (this|these|them|both)\b/i,
];

// "run the tests again" is not a correction; "you did it again" is.
const CORRECTION_CUES = /\b(i (told|said|asked) you|(you|it|that) (did|broke|happened|changed) (it |that |this )?again|again\?!|how many times|i already said|stop doing|you keep|that'?s wrong|not like that|undo that|why did you)\b/i;

// Explicit markers of a lasting rule: worth a Stop-hook reminder when nothing was recorded.
const STRONG_CUES = /\b(always|never|ever|from now on|going forward|from here on|in (this|the) (project|repo|codebase) we|we (decided|agreed|chose)|(i|[A-Z]\w+) and i (decided|agreed|chose)|decided (on|that|to)|agreed (on|that|to)|(our|the) (convention|policy|rule) is|(please|just) remember|remember (this|that|these|them)|until [\w./-]+ (is|gets) (merged|released|done)|leave [\w./*-]+ (alone|untouched|frozen))\b/i;
const ONE_OFF = /\b(?:don'?t|do not) (?:change|edit|modify|touch) (?:any(?:thing)?(?: other| else)?|the other)\b(?: [a-z]+)?(?! (?:in|under|inside|of)\b)|\b(?:don'?t|do not) (?:change|edit|modify|touch) (?:the )?(?:files?|code)\b(?! (?:in|under|inside|of)\b)|\b(?:don'?t|do not) run (?:any |the )?(?:commands?|anything|tests?)\b(?! (?:in|under|inside|on|against)\b)|\b(?:for now|this time|right now|just this once)\b/gi;

/** Classify a user prompt. Pure function over the prompt; nothing is stored. */
export function classifyPrompt(prompt) {
  const p = String(prompt || '');
  if (p.length < 8 || p.startsWith('/')) return { decision: false, correction: false };
  // Questions ("who decided that?") and instructions about this request only ("don't change any files",
  // "answer briefly") do not set a lasting rule. Found in a live run, where they caused a pointless Stop nudge.
  const sentences = p.split(/(?<=[.!?\n])\s+/)
    .filter((s) => !/\?\s*$/.test(s.trim()))
    .map((s) => s.replace(ONE_OFF, ' '));
  const strong = sentences.some((s) => STRONG_CUES.test(s));
  // A list of chores ("1. bump deps 2. don't modify the scripts 3. run tests") is a task, not a policy,
  // unless one of its items says so explicitly.
  const listy = (p.match(/^\s*(?:[-*+]|\d+[.)])\s+/gm) || []).length >= 3;
  const decision = listy ? strong : sentences.some((s) => DECISION_CUES.some((re) => re.test(s)));
  return { decision, strong: decision && strong, correction: CORRECTION_CUES.test(p) };
}

// ───────────────────────── Whose words are they? ─────────────────────────
// Claude Code runs the prompt hook for, and writes to its journal as "user" entries, text that no
// person typed: a background task's report, a subagent's hand-back, a message from another session,
// a reminder the harness adds, the summary it writes when it compacts a conversation. None of that
// is the user, and none of it may be read as the user.
//
// The hook's input does not say who wrote the prompt. It has no origin field (hooks reference, and a
// live run on Claude Code 2.1.356), its prompt_id is the id of the turn the person started, and the
// journal does not hold the message yet when the hook runs. So for the prompt the text has to tell.
// Journal entries do carry an origin and flags, and what those say wins over how a text looks.

/** Wrappers Claude Code is known to put around a message from somebody other than the person. */
const FOREIGN = new Set(['task-notification', 'cross-session-message', 'agent-message', 'side-sessions-event', 'ci-monitor-event']);
// A harness tag at the very start of a text: a lowercase name with a hyphen or an underscore in it
// (<task-notification>, <system-reminder id="…">, <ide_opened_file>), also spelled <\name>.
const OPENS = /^<\\?([a-z][a-z0-9]*(?:[-_][a-z0-9]+)+)(?=[\s>/])[^>]*>/;
// Lines the harness puts in front of such a message.
const LEAD_INS = [/^\[SYSTEM NOTIFICATION\b/i, /^Another Claude session sent a message[^\n]{0,80}\n\s*<\\?[a-z][a-z0-9]*[-_]/i];
const closingTags = (name) => new RegExp(`<\\\\?/${name}(?=[\\s>])[^>]*>`, 'g');

/**
 * Splits a text into what the person wrote and what they did not.
 *  - A text that opens with a wrapper for somebody else's message is theirs from its first character
 *    to its last. Nothing after a closing tag is kept: the text inside can contain that tag, and
 *    would otherwise pass its own tail off as the person's words.
 *  - Reminder blocks in front of the person's words are dropped, up to the LAST closing tag in the
 *    text, for the same reason. What follows is the person's.
 *  - Anything else is the person's, tags and all: a tag in the middle of a sentence is a word.
 * `foreign` says the text is somebody else's message, as opposed to context the harness adds.
 */
function sift(text) {
  let t = String(text), cut = false;
  for (;;) {
    const s = t.replace(/^\s+/, '');
    if (LEAD_INS.some((re) => re.test(s))) return { words: '', foreign: true };
    const name = OPENS.exec(s)?.[1];
    // A block the person pasted is part of their message; where pasted text must not count, it is cut there.
    if (!name || /^pasted[-_]/.test(name)) return { words: cut ? s : t, foreign: false };
    if (name !== 'system-reminder') {
      if (FOREIGN.has(name)) return { words: '', foreign: true };
      // A tag of that shape, closed further on, that the list above does not know: a wrapper Claude
      // Code has added since. Unclosed, it is something the person typed ("<my-widget> is broken").
      return closingTags(name).test(s) ? { words: '', foreign: false } : { words: cut ? s : t, foreign: false };
    }
    let end = -1;
    for (const m of s.matchAll(closingTags(name))) end = m.index + m[0].length;
    if (end < 0) return { words: '', foreign: false };
    t = s.slice(end); cut = true;
  }
}

/** What is known about a message besides its text (a journal entry, the hook's input). A missing field says nothing. */
function fromPerson(meta) {
  if (!meta || typeof meta !== 'object') return true;
  const kind = typeof meta.origin === 'string' ? meta.origin : meta.origin?.kind;
  if (kind != null && kind !== 'human') return false;
  return !(meta.isCompactSummary || meta.isMeta || meta.isSidechain || meta.promptSource === 'system');
}

/**
 * The words the person typed in `text`, or '' when the text is not theirs. The one place that decides
 * it, for the prompt hook and for every read of the journal. `meta` is whatever else is known about
 * the message: a journal entry, or the hook's input.
 */
export function humanWords(text, meta) {
  if (typeof text !== 'string' || !fromPerson(meta)) return '';
  return sift(text).words;
}

/** The person's words in one journal entry ('' for an entry they did not write). */
function wordsOf(e) {
  if (e?.type !== 'user' || !fromPerson(e)) return '';
  const c = e.message?.content;
  if (typeof c === 'string') return sift(c).words;
  if (!Array.isArray(c)) return '';
  // Text blocks only: tool_result blocks (file contents, command output) are NOT the user. Each block
  // is read on its own, since a block boundary is the harness's and no text can forge one. A block that
  // carries somebody else's message makes the whole entry theirs.
  const parts = [];
  for (const b of c) {
    if (b?.type !== 'text' || typeof b.text !== 'string') continue;
    const r = sift(b.text);
    if (r.foreign) return '';
    if (r.words.trim()) parts.push(r.words);
  }
  return parts.join('\n');
}

/** A text without the blocks the person pasted into it: they put them there, but did not write them. */
export const withoutPastes = (text) => String(text || '').replace(/<pasted_content[\s\S]*?<\/pasted_content[^>]*>/g, ' ');

/** What the person recently typed, newest first, from Claude Code's own journal (read-only, never copied). */
export function recentUserTexts(transcriptPath, maxMessages = 12) {
  if (!transcriptPath) return [];
  let raw;
  try {
    const st = fs.statSync(transcriptPath);
    const fd = fs.openSync(transcriptPath, 'r');
    const len = Math.min(st.size, 1_500_000);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    raw = buf.toString('utf8');
  } catch { return []; }
  const texts = [];
  for (const line of raw.split('\n').reverse()) {
    if (texts.length >= maxMessages) break;
    if (!line.includes('"user"')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    const t = withoutPastes(wordsOf(e)).trim();
    if (t) texts.push(t);
  }
  return texts;
}

/** Tail of Claude Code's transcript as parsed entries, newest first (read-only). */
function tailEntries(transcriptPath, bytes = 1_500_000) {
  if (!transcriptPath) return [];
  let raw;
  try {
    const st = fs.statSync(transcriptPath);
    const fd = fs.openSync(transcriptPath, 'r');
    const len = Math.min(st.size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    raw = buf.toString('utf8');
  } catch { return []; }
  const out = [];
  for (const line of raw.split('\n').reverse()) {
    if (out.length >= 400) break;
    if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e && !e.isSidechain && !e.isMeta) out.push(e);
  }
  return out;
}

/** Claude's own text in a journal entry. */
const saidText = (e) => {
  const c = e.message?.content;
  if (typeof c === 'string') return c.startsWith('<') ? '' : c;
  return Array.isArray(c) ? c.filter((b) => b?.type === 'text' && typeof b.text === 'string' && !b.text.startsWith('<')).map((b) => b.text).join('\n') : '';
};

/**
 * What Claude last said to the user. With beforeLastUser, what it said right before the user's
 * latest message (during a turn, Claude's own words of that turn do not count). A report, a
 * reminder or a summary in between is not a message of the user's and does not move that point.
 */
export function lastAssistantText(transcriptPath, { beforeLastUser = false } = {}) {
  let passedUser = !beforeLastUser;
  for (const e of tailEntries(transcriptPath)) {
    if (e.type === 'user') { if (wordsOf(e).trim()) passedUser = true; continue; }
    if (e.type !== 'assistant' || !passedUser) continue;
    const t = saidText(e);
    if (t.trim()) return t.slice(-6000);
  }
  return '';
}

// "yes", "ok do that", "sounds good, go ahead": the user accepts what was put to them.
const AGREE = /^(?:(?:yes|yep|yeah|yup|ok(?:ay)?|sure|agreed?|approved?|correct|right|exactly|perfect|great|fine|lgtm|absolutely|definitely|please do|do (?:it|that|so)|go (?:ahead|for it)|sounds? good|let'?s do (?:it|that|so)|let'?s go with (?:that|it)|that works|works for me|ship it|make it so|good idea)\b[\s,.!-]*)+/i;
export function isAgreement(text) {
  const p = String(text || '').trim();
  if (!p || p.split(/\s+/).length > 14 || /\?\s*$/.test(p)) return false;
  return AGREE.test(p) && !/\b(but|except|however|instead|not|don'?t|only)\b/i.test(p);
}

const PROPOSES = /\?\s*$|\b(should (?:i|we)|shall (?:i|we)|do you want|would you like|want me to|how about|what if we|i(?:'d| would)? (?:suggest|propose|recommend)|i suggest|we (?:could|should)|my recommendation)\b/i;
const LASTS = /\b(always|never|from now on|going forward|by default|convention|standardi[sz]e|as a rule|for (?:all|every)|every(?:where| time)?|project-wide|across the (?:project|repo|codebase)|in (?:this|the) (?:project|repo|codebase)|instead of|rather than|switch(?:ing)? to|stick (?:to|with)|keep using|adopt|policy|a rule|whenever|in (?:the )?future)\b/i;
/** The lasting rule Claude last proposed (the sentence it was put in), or null. */
export function proposalIn(assistantText) {
  const ss = String(assistantText || '').replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 12 && s.length <= 400);
  const hits = ss.slice(-12).filter((s) => PROPOSES.test(s) && LASTS.test(s));
  return hits.length ? hits[hits.length - 1] : null;
}

/**
 * Is `quote` (or failing that, the statement) supported by the user's own words?
 * Requires the quote to appear nearly verbatim in a user message, OR most of the
 * statement's content words to appear in one user message.
 */
export function verifyFromUser(texts, quote, statement, assistantText = '') {
  const norm = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const q = norm(quote);
  const st = new Set(tokenize(statement));
  const share = (text) => { if (st.size < 2) return 0; const tt = new Set(tokenize(text)); let hit = 0; for (const w of st) if (tt.has(w)) hit++; return hit / st.size; };
  for (const t of texts) {
    const nt = norm(t);
    if (!q || !(nt === q || (q.length >= 8 && nt.includes(q)))) continue;
    // "Yes, do that" proves agreement, not what was agreed to: the rule itself must be what
    // Claude put to the user right before (or something the user said).
    if (isAgreement(quote)) {
      if (assistantText && share(assistantText) >= 0.5) return { verified: true, quote, accepted: true };
      if (texts.some((x) => share(x) >= 0.6)) return { verified: true, quote };
      return { verified: false };
    }
    return { verified: true, quote };
  }
  if (st.size >= 2) {
    for (const t of texts) {
      const tt = new Set(tokenize(t));
      let hit = 0; for (const w of st) if (tt.has(w)) hit++;
      if (hit / st.size >= 0.6) return { verified: true, quote: null };
    }
  }
  return { verified: false };
}

/** Rule-like lines in CLAUDE.md files (human-written instructions). */
// A list item or paragraph is one logical rule even when it wraps over several lines:
// "6. **Commit** locally.\n   **Never run `git push`** — the user pushes." is a single item.
const RULE_KEYWORDS = /\b(never|don'?t|do not|must not|always|only|avoid|leave .* alone|no )\b/i;
const RULE_VERBS = /^(use|prefer|run|keep|put|write|call|place|name|import|commit|format|install|add|set|start|stop|test|lint|build|deploy|create|update|upgrade|pin|store|log|document|ask|review|check|push|merge|release|generate|regenerate|configure|follow|target|require)\b/i;
const isRule = (t) => RULE_KEYWORDS.test(t) || RULE_VERBS.test(t);
export const plain = (t) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/\s+/g, ' ').trim();

export const GENERATED_START = '<!-- engram:start -->';
export const GENERATED_END = '<!-- engram:end -->';

/** Logical blocks of an instruction file: a list item or paragraph with its continuation lines.
 *  Each is { line, end, text, bullet } with 1-based first and last line. Code fences, tables,
 *  headings, "DO NOT EDIT" sections and ENGRAM's own generated section hold no blocks. */
export function blocksOf(text) {
  const blocks = [];
  let cur = null, inMarker = false, generated = false, fence = false;
  const flush = () => { if (cur) blocks.push(cur); cur = null; };
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.includes(GENERATED_START)) { flush(); generated = true; return; }
    if (line.includes(GENERATED_END)) { flush(); generated = false; return; }
    if (generated) return;
    if (/<!--\s*DO NOT EDIT\s*-->/.test(line)) { flush(); inMarker = !inMarker; return; }
    if (/^\s*(```|~~~)/.test(line)) { flush(); fence = !fence; return; }
    if (fence || inMarker) return;
    if (!line.trim() || /^\s*(#|\||<|>|---)/.test(line)) { flush(); return; }
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) { flush(); cur = { line: i + 1, end: i + 1, text: bullet[1], bullet: true }; return; }
    if (cur) { cur.text += ` ${line.trim()}`; cur.end = i + 1; return; } // continuation (indented or lazy)
    cur = { line: i + 1, end: i + 1, text: line.trim(), bullet: false };
  });
  flush();
  return blocks;
}

export function claudeMdRules(text) {
  const blocks = blocksOf(text);
  const out = [];
  for (const b of blocks) {
    const t = plain(b.text);
    if (t.length < 8) continue;
    if (!b.bullet && !/^[A-Z`]/.test(t)) continue;
    if (t.length <= 300) { if (isRule(t)) out.push({ line: b.line, text: t }); continue; }
    // A long paragraph: keep the sentences that state a rule.
    for (const s of t.split(/(?<=[.!?])\s+(?=[A-Z`*])/)) if (s.length >= 8 && s.length <= 300 && isRule(s)) out.push({ line: b.line, text: s });
  }
  return out;
}

/** Deterministic predicate for obvious written rules: "Never edit `generated/`", "Don't run `npm publish`". */
export function predicateFromText(t) {
  const code = [...t.matchAll(/`([^`]{1,120})`/g)].map((m) => m[1]);
  if (!code.length) return null;
  const writes = /\b(never|don'?t|do not|must not|no)\b[^.]*\b(edit|modify|change|touch|write|delete|commit to)\b/i.test(t);
  const reads = /\b(never|don'?t|do not|must not|no)\b[^.]*\b(read|open|view|access|look at|cat|query|copy)\b/i.test(t);
  if (writes || reads) {
    const paths = code.filter((c) => /[/.*]/.test(c) && !/\s/.test(c));
    if (paths.length) return { kind: 'protect_path', paths, ...(reads ? { mode: writes ? 'any' : 'read' } : {}) };
  }
  if (/\b(never|don'?t|do not|must not|no)\b[^.]*\b(run|use|call|execute|invoke)\b/i.test(t)) {
    const cmds = code.filter((c) => /^[a-z][\w.-]*( [\w:./@=-]+){0,3}$/.test(c));
    if (cmds.length) return { kind: 'forbid_command', commands: cmds };
  }
  // "Never commit `.env`": staging that path is the checkable step.
  if (/\b(never|don'?t|do not|must not|no)\b[^.]*\b(commit|stage|check in|push)\b/i.test(t)) {
    const paths = code.filter((c) => /^[\w.@/*-]+$/.test(c) && /[./]/.test(c));
    if (paths.length) return { kind: 'forbid_command', commands: paths.map((p) => `git add ${p}`) };
  }
  return null;
}
