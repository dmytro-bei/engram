// Observer: notices durable knowledge in what the user says, and checks that a
// memory claimed to come from the user really is in the user's own words.
import fs from 'node:fs';
import { straight, SENTENCES, says, agrees, countIn, contentWords, leavesOutNo, takesBack, turnsDown, negates, codeRuledOut } from './wording.mjs';
import { normText } from '../core/util.mjs';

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
  const p = straight(prompt);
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
// One-word wrappers of the same kind (a wake-up, a relayed message, a channel event). A person types
// such a word too ("<channel> naming is odd here"), so these count only when closed further on.
const FOREIGN_PLAIN = new Set(['wake', 'relay', 'channel']);
const LISTED = [...FOREIGN, ...FOREIGN_PLAIN].join('|');
// Tags are recognised at the very start of a text and by their name alone, also spelled <\name>:
// what stands between the name and the ">" is written by whoever sent the message (a session picks
// its own display name), so nothing there may decide whether the tag counts.
const TAG_END = '(?=[\\s>/]|$)';
const LISTED_OPEN = new RegExp(`^<\\\\?(${LISTED})${TAG_END}`);
// A block of context: a lowercase name with a hyphen or an underscore in it (<system-reminder>,
// <ide_opened_file>, <local-command-stdout>), or a terminal snippet attached to the message.
const BLOCK_OPEN = new RegExp(`^<\\\\?([a-z][a-z0-9]*(?:[-_][a-z0-9]+)+|terminal)${TAG_END}`);
// "[worker 2] <task-notification>": the harness may put a short label in front of its own tags.
const LABEL = new RegExp(`^\\[[^\\]\\n]{1,80}\\][ \\t]*(?=<\\\\?(?:${LISTED}|system-reminder|system-note)${TAG_END})`);
// Lines the harness puts in front of such a message: its note for an automated event, "[SYSTEM
// NOTIFICATION - NOT USER INPUT]" (in capitals and closed or qualified right after the two words, so
// "[system notification] the toast overlaps" and "[SYSTEM NOTIFICATION BANNER] is misaligned" stay a
// person's sentences)...
const NOTICE = /^\[SYSTEM NOTIFICATION(?:\]|\s*[-\u2013\u2014:])/;
const PEER_LEAD_IN = /^Another Claude session sent a message[^\n]{0,80}\n\s*<\\?[a-z][a-z0-9]*[-_]/i;
// ...and one short line that announces a message ("A peer session sent a message while you were
// working:"). Whatever its wording, it counts only when a listed wrapper is what it announces: on
// the next line, or on the same line and closed further on ("What I see: <task-notification> printed
// as text" is a person's sentence).
const ANNOUNCES = /^[^\n<]{0,160}:[ \t]*(\r?\n\s*)?(?=<)/;
// The harness's own announcements can hold the sender's name, which the sender chose: any length, any
// character. And a wake-up can stand behind an "@name" or "[thread]" on its own line.
const HARNESS_LINE = /^(?:Another Claude session|A peer session|The coordinator|Activity was observed)\b[^\n]{0,2000}\n\s*(?=<)/i;
const WAKE_LINE = /^[@[][^\n<]{0,500}(?=<\\?wake[\s>])/;
// The mark Claude Code leaves in the journal when a turn is interrupted. Nobody typed it.
const INTERRUPTED = /^\[Request interrupted by user(?: for tool use)?\]\s*$/;
// A closing tag holds no "<": a fragment that never closes fails at the next tag, not at the end of
// the text (400 KB of them once took the hook past its timeout).
const closeRe = (name) => new RegExp(`<\\\\?/${name}(?=[\\s>])[^<>]*>`);
/** Where the first closing tag of `name` ends in `s`, or -1. */
function closedAt(name, s) { const m = closeRe(name).exec(s); return m ? m.index + m[0].length : -1; }

/** Does `s` hold a closing tag of one of `names`? One pass, however many names there are. */
function closesOne(names, s) {
  for (const m of s.matchAll(/<\\?\/([a-z][a-z0-9_-]*)(?=[\s>])[^<>]*>/g)) if (names.has(m[1])) return true;
  return false;
}

/** Does `s` open with a wrapper for somebody else's message? `closed`: only one that is closed further on. */
function foreignAt(s, closed = false) {
  const m = LISTED_OPEN.exec(s);
  return !!m && ((!closed && FOREIGN.has(m[1])) || closedAt(m[1], s.slice(m[0].length)) >= 0);
}

/**
 * Splits a text into what the person wrote and what they did not.
 *  1. A text that opens with a wrapper for somebody else's message, or with a line that announces
 *     one, is theirs from its first character to its last. Nothing after a closing tag is kept: the
 *     text inside can contain that tag, and would otherwise pass its own tail off as the person's.
 *  2. Blocks of context in front of the person's words (a reminder, the file open in the editor, a
 *     terminal snippet) are dropped one at a time, each at its FIRST closing tag, and what follows is
 *     looked at again from rule 1: a report behind a reminder is still a report. The words are kept
 *     only if no closing tag of a dropped block shows up in them again. If one does, the text inside
 *     a block held its own closing tag, nothing says where that block really ends, and nothing is kept.
 *  3. A tag that is never closed is something the person typed ("<my-widget> is broken"), and so is
 *     anything else, tags and all: a tag in the middle of a sentence is a word.
 * `foreign` says the text is somebody else's message, as opposed to context the harness adds.
 */
function sift(text) {
  let t = String(text), cut = false;
  const dropped = new Set();
  for (;;) {
    const s = t.replace(/^\s+/, '');
    if (INTERRUPTED.test(s)) return { words: '', foreign: false };
    if (NOTICE.test(s) || PEER_LEAD_IN.test(s)) return { words: '', foreign: true };
    const said = ANNOUNCES.exec(s);
    if (said && foreignAt(s.slice(said[0].length), !said[1])) return { words: '', foreign: true };
    const line = HARNESS_LINE.exec(s) || WAKE_LINE.exec(s);
    if (line && foreignAt(s.slice(line[0].length))) return { words: '', foreign: true };
    const u = s.replace(LABEL, '');
    if (foreignAt(u)) return { words: '', foreign: true };
    const m = BLOCK_OPEN.exec(u);
    const name = m && m[1].length <= 64 ? m[1] : null; // no tag of the harness is longer, and the name goes into a pattern
    const end = name && !/^pasted[-_]/.test(name) ? closedAt(name, u.slice(m[0].length)) : -1;
    if (end < 0) {
      // Nothing more to drop: a block the person pasted (it is part of their message; where pasted
      // text must not count it is cut there), a tag never closed, or plain words.
      const words = cut ? s : t;
      return { words: dropped.size && closesOne(dropped, words) ? '' : words, foreign: false };
    }
    dropped.add(name);
    t = u.slice(m[0].length + end); cut = true;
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

// A slash command the person typed is journaled as three tags with nothing around them, the name first
// (seen on real journals; the message first is accepted too). One that Claude ran itself is marked
// isMeta, and its name has no slash.
const COMMAND_MESSAGE = '(?:<command-message>[^<]*<\\/command-message>\\s*)?';
const COMMAND = new RegExp(`^\\s*${COMMAND_MESSAGE}<command-name>\\/([^<\\s]+)<\\/command-name>\\s*${COMMAND_MESSAGE}(?:<command-args>([\\s\\S]*)<\\/command-args>\\s*)?$`);

/**
 * A journal entry as a message of the person's: { words } (pasted blocks still in them, '' for a
 * message that is only an image; `command` for a slash command), or null when it is not theirs.
 */
function personMessage(e) {
  let c;
  if (e?.type === 'attachment') {
    // A message typed while Claude was working is journaled this way and no other (seen on real
    // journals). Reports and other sessions' messages use the same form: only an origin that says
    // "human" makes it the person's.
    const a = e.attachment;
    const kind = typeof a?.origin === 'string' ? a.origin : a?.origin?.kind;
    if (a?.type !== 'queued_command' || kind !== 'human' || !fromPerson(a) || !fromPerson(e)) return null;
    c = a.prompt;
  } else if (e?.type === 'user' && fromPerson(e)) c = e.message?.content;
  else return null;
  if (typeof c === 'string') {
    const cmd = e.type === 'user' ? COMMAND.exec(c) : null;
    if (cmd) return { words: `/${cmd[1]} ${cmd[2] || ''}`.trim(), command: true };
    const w = sift(c).words;
    return w.trim() ? { words: w } : null;
  }
  if (!Array.isArray(c)) return null;
  // Text blocks only: tool_result blocks (file contents, command output) are NOT the user. Each block
  // is read on its own, since a block boundary is the harness's and no text can forge one. A block that
  // carries somebody else's message makes the whole entry theirs.
  const parts = [];
  let media = false;
  for (const b of c) {
    if (b?.type === 'image' || b?.type === 'document') { media = true; continue; }
    if (b?.type !== 'text' || typeof b.text !== 'string') continue;
    const r = sift(b.text);
    if (r.foreign) return null;
    if (r.words.trim()) parts.push(r.words);
  }
  return parts.length || media ? { words: parts.join('\n') } : null;
}

const PASTE_TAG = /<\\?(\/?)pasted_content(?=[\s>])[^<>]*>/g;
const pasteId = (tag) => /\bid="([^"<>]*)"/.exec(tag)?.[1] ?? '';
/**
 * A text without the blocks the person pasted into it: they put them there, but did not write them.
 * Pasted text can hold lines that look like the end of its own block, of another block, or like the
 * start of a new one. So a block is taken at its word only when its id opens once and closes once in
 * the whole text; then nobody has forged an end for it. Otherwise everything from its opening tag to
 * the last closing tag of any kind counts as pasted, typed words in between included.
 * With no closing tag at all, or no opening one, a tag on a line of its own is a block cut short and
 * the pasted side of it goes; a tag inside a line is a word ("why do I see </pasted_content> here?").
 */
export function withoutPastes(text) {
  const t = String(text || '');
  if (!t.includes('pasted_content')) return t;
  const tags = [...t.matchAll(PASTE_TAG)].map((m) => ({ at: m.index, end: m.index + m[0].length, close: !!m[1], id: pasteId(m[0]) }));
  const last = tags.filter((x) => x.close).pop();
  const alone = (x) => /(?:^|\n)[ \t]*$/.test(t.slice(Math.max(0, x.at - 80), x.at)) && /^[ \t]*(?:\r?\n|$)/.test(t.slice(x.end, x.end + 80));
  if (!last) { const o = tags.find(alone); return o ? t.slice(0, o.at) : t; }
  if (!tags.some((x) => !x.close)) { const c = tags.filter(alone).pop(); return c ? ` ${t.slice(c.end)}` : t; }
  const opens = new Map(), closes = new Map();
  for (const x of tags) { const by = x.close ? closes : opens; by.set(x.id, [...(by.get(x.id) || []).slice(0, 1), x]); }
  let out = '', pos = 0;
  for (const o of tags) {
    if (o.close || o.at < pos) continue;
    out += `${t.slice(pos, o.at)} `;
    const own = closes.get(o.id) || [];
    pos = opens.get(o.id).length === 1 && own.length === 1 && own[0].at > o.at ? own[0].end : Math.max(last.end, o.end);
  }
  // A closing tag that belongs to no block, next to blocks that do exist: what stands in front of it is not certain.
  const rest = tags.filter((x) => x.close && x.at >= pos).pop();
  return rest ? ` ${t.slice(rest.end)}` : out + t.slice(pos);
}

// Claude's tool results fill a journal fast: on real ones the person's latest message lay further back
// than 1.5 MB in one turn out of eleven. It is read back in pieces, and no further than needed.
const PIECE = 1_500_000, FURTHEST = 24_000_000;
/** The lines of a file, last first. */
function* linesBack(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return; }
  try {
    let end = fs.fstatSync(fd).size, read = 0, cut = Buffer.alloc(0);
    while (end > 0 && read < FURTHEST) {
      const len = Math.min(end, PIECE);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, end - len);
      end -= len; read += len;
      let data = cut.length ? Buffer.concat([buf, cut]) : buf;
      cut = Buffer.alloc(0);
      if (end > 0) {
        // The first line of a piece begins in the piece before it.
        const nl = data.indexOf(10);
        if (nl < 0) { cut = data; continue; }
        cut = data.subarray(0, nl); data = data.subarray(nl + 1);
      }
      const lines = data.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) yield lines[i];
    }
  } catch { /* unreadable: what was read so far is all there is */ } finally { try { fs.closeSync(fd); } catch { /* closed */ } }
}

/** Entries of Claude Code's journal that can hold a message, newest first (read-only, never copied). */
function* entries(transcriptPath) {
  if (!transcriptPath) return;
  for (const line of linesBack(transcriptPath)) {
    if (!line.includes('"user"') && !line.includes('"assistant"') && !line.includes('"queued_command"')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e) yield e;
  }
}

/** What the person recently typed, newest first: their own words, without what they pasted. `times` is filled with when. */
export function recentUserTexts(transcriptPath, maxMessages = 12, times = []) {
  const texts = [];
  for (const e of entries(transcriptPath)) {
    if (texts.length >= maxMessages) break;
    const m = personMessage(e);
    const t = m ? withoutPastes(m.words).trim() : '';
    if (t) { texts.push(t); times.push(Date.parse(e.timestamp || '')); }
  }
  return texts;
}

/**
 * The person's latest message: its typed words, and something to tell it from any other message of
 * theirs (`which`). A message that is only a paste or only an image is still their latest message,
 * and has no typed words: '' then, not the words of an older one. null when they have said nothing.
 */
export function latestPerson(transcriptPath) {
  for (const e of entries(transcriptPath)) {
    const m = personMessage(e);
    if (m) return { words: withoutPastes(m.words).trim(), which: `${e.uuid || ''}|${e.timestamp || ''}|${m.words}` };
  }
  return null;
}
/** The typed words of the person's latest message ('' when it has none, or there is no message). */
export const latestPersonWords = (transcriptPath) => latestPerson(transcriptPath)?.words || '';

/** Claude's own text in a journal entry. */
const saidText = (e) => {
  const c = e.message?.content;
  if (typeof c === 'string') return c.startsWith('<') ? '' : c;
  return Array.isArray(c) ? c.filter((b) => b?.type === 'text' && typeof b.text === 'string' && !b.text.startsWith('<')).map((b) => b.text).join('\n') : '';
};

const stands = (text, quote) => { const q = normText(quote), nt = normText(text); return !!q && (nt === q || (q.length >= 8 && nt.includes(q))); };
/**
 * Is `quote` in `text`, nearly word for word? "Edit prices by hand" is no quote of "never edit prices
 * by hand": a part of a sentence that leaves out its "no" is not what was said.
 */
export const holdsQuote = (text, quote) => stands(text, quote) && !leavesOutNo(text, quote);

/**
 * Does the person agree in this message with these words? A sentence of theirs has to begin with
 * them ("no, do not go ahead with that" holds "go ahead" and is no agreement), and must not take the
 * yes back in the same breath ("OK, I'd rather not").
 */
export function agreesIn(text, quote, statement) {
  const words = normText(quote).split(' ').filter(Boolean), t = String(text || '');
  if (!words.length || words.length > 60) return false;
  const re = new RegExp(`^[^\\p{L}\\p{N}]*${words.join('[^\\p{L}\\p{M}\\p{N}]+')}(?![\\p{L}\\p{M}\\p{N}])`, 'iu');
  let from = 0;
  for (const s of t.split(SENTENCES)) {
    if (!s) continue;
    const at = t.indexOf(s, from);
    const here = t.slice(at, at + 4 * String(quote).length + 600).normalize('NFC'), m = re.exec(here);
    if (m && !takesBack(here.slice(m[0].length, m[0].length + 400), statement)) return true;
    from = at + s.length;
  }
  return false;
}

/** A journal entry that starts a turn nobody typed: a report, a summary, another session's message. */
function serviceEntry(e) {
  // What the harness adds in the middle of a turn (the text of a skill Claude opened) starts none.
  if (e?.isMeta && !e.origin) return false;
  if (e?.type === 'attachment') return e.attachment?.type === 'queued_command';
  if (e?.type !== 'user') return false;
  const c = e.message?.content;
  return typeof c === 'string' || (Array.isArray(c) && c.some((b) => b?.type === 'text'));
}

/**
 * What Claude put to the person: the last thing it said before a starting point. The starting point
 * is the end of the journal, or with beforeLastUser the person's latest message (during a turn
 * Claude's own words of that turn do not count), or with beforeQuote the newest message of theirs
 * that agrees in those words: a "yes" answers what was said right before it, not what Claude went on to
 * propose afterwards.
 * A report, a summary or another session's message in between is not a message of the person's, and
 * Claude's reply to one is not what the person answers when it proposes nothing: then the last thing
 * Claude said before that message is looked at, and so on back, never past the person's previous
 * message (a yes cannot reach a proposal they have already answered; a slash command such as /cost
 * that Claude said nothing to answers none). Only the last text of each such stretch counts, never
 * one from the middle of Claude's work.
 */
export function lastAssistantText(transcriptPath, { beforeLastUser = false, beforeQuote = null } = {}) {
  let open = !(beforeLastUser || beforeQuote);
  let nearest = '', last = true;
  for (const e of entries(transcriptPath)) {
    if (e.isSidechain) continue;
    const m = personMessage(e);
    if (m) {
      if (open && m.command && !nearest) { last = true; continue; }
      if (open) break;
      if (!beforeQuote || agreesIn(withoutPastes(m.words), beforeQuote)) { open = true; last = true; }
      continue;
    }
    if (serviceEntry(e)) { last = true; continue; }
    if (e.isMeta || e.type !== 'assistant' || !open || !last) continue;
    const t = saidText(e);
    if (!t.trim()) continue;
    last = false;
    if (proposalIn(t)) return t.slice(-6000);
    nearest ||= t.slice(-6000);
  }
  return nearest;
}

// "yes", "ok do that", "sounds good, go ahead": the user accepts what was put to them.
const AGREE = /^(?:(?:yes|yep|yeah|yup|ok(?:ay)?|sure|agreed?|approved?|correct|right|exactly|perfect|great|fine|lgtm|absolutely|definitely|please do|do (?:it|that|so)|go (?:ahead|for it)|sounds? good|let'?s do (?:it|that|so)|let'?s go with (?:that|it)|that works|works for me|ship it|make it so|good idea)\b[\s,.!-]*)+/i;
export function isAgreement(text) {
  const p = straight(text).trim();
  if (!p || p.split(/\s+/).length > 14 || /\?\s*$/.test(p)) return false;
  return AGREE.test(p) && !/\b(but|except|however|instead|not|don'?t|only)\b/i.test(p);
}

/** A yes and nothing more ("yes, do that"), not a rule that opens with one ("ok, block every edit to config/prices.json")? */
export const bareYes = (text) => isAgreement(text) && contentWords(straight(text).trim().replace(AGREE, '')).length < 2;

/** A yes, and nothing in it that takes it back ("ok, never mind", "yes, just this once")? */
export const accepts = (text, statement = '') => isAgreement(text) && !takesBack(straight(text).trim().replace(AGREE, ''), statement);

const PROPOSES = /\?\s*$|\b(should (?:i|we)|shall (?:i|we)|do you want|would you like|want me to|how about|what if we|i(?:'d| would)? (?:suggest|propose|recommend)|i suggest|we (?:could|should)|my recommendation)\b/i;
const LASTS = /\b(always|never|from now on|going forward|by default|convention|standardi[sz]e|as a rule|for (?:all|every)|every(?:where| time)?|project-wide|across the (?:project|repo|codebase)|in (?:this|the) (?:project|repo|codebase)|instead of|rather than|switch(?:ing)? to|stick (?:to|with)|keep using|adopt|policy|a rule|whenever|in (?:the )?future)\b/i;
/** The lasting rule Claude last proposed (the sentence it was put in), or null. */
export function proposalIn(assistantText) {
  const ss = String(assistantText || '').replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 12 && s.length <= 400);
  const hits = ss.slice(-12).filter((s) => PROPOSES.test(s) && LASTS.test(s));
  return hits.length ? hits[hits.length - 1] : null;
}

/**
 * Is what a call claims supported by the user's own words? Returns { verified, quote }.
 *  - The quote is in a message they typed, nearly word for word: that is the proof, and it is kept.
 *  - A quote was given and is in none: only a slip in quoting is forgiven (nearly all of its words in
 *    one message of theirs, no name or number among the rest, saying the same). A sentence from
 *    somewhere else is not theirs, however much of the rule they once said themselves.
 *  - No quote was given, or one that leaves out the "no" of their sentence: most of the statement's
 *    words are in one message of theirs, saying the same.
 */
export function verifyFromUser(texts, quote, statement, assistantText = '') {
  const said = (words, share) => texts.some((t) => says(t, words, share));
  if (isAgreement(quote)) {
    // "Yes, do that" proves agreement, not what was agreed to: the rule itself must be what
    // Claude put to the user right before (or something the user said).
    if (!texts.some((t) => agreesIn(t, quote, statement))) return { verified: false };
    if (!accepts(quote, statement)) return said(statement, 0.6) ? { verified: true, quote: null } : { verified: false };
    if (assistantText && proposes(assistantText, statement)) return { verified: true, quote, accepted: true };
    // "Ok, leave billing alone until the audit is done" is more than a yes: it says the rule itself.
    const more = contentWords(straight(quote).trim().replace(AGREE, ''));
    if (more.length >= 2 && countIn(more, statement) > 0 && texts.some((t) => holdsQuote(t, quote))) return { verified: true, quote };
    return said(statement, 0.6) ? { verified: true, quote } : { verified: false };
  }
  // "Yes, but only for this branch": a yes that is taken back is no ground for the rule it answered.
  const given = straight(quote).trim(), after = given.replace(AGREE, '');
  if (after !== given && /^[\p{Script=Latin}\P{L}]*$/u.test(after) && ((takesBack(after, statement) && !countIn(contentWords(after), statement)) || turnsDown(after, statement))) return said(statement, 0.6) ? { verified: true, quote: null } : { verified: false };
  if (texts.some((t) => holdsQuote(t, quote))) return { verified: true, quote };
  const elsewhere = !!normText(quote) && !texts.some((t) => stands(t, quote));
  return (elsewhere ? said(quote, 0.8) : said(statement, 0.6)) ? { verified: true, quote: null } : { verified: false };
}

/**
 * Is this rule in what Claude put to the user? Its words are in one sentence of Claude's, which asks for what
 * the rule asks for: not "Understood, I will not pin versions" for "pin versions".
 */
function proposes(assistantText, statement) {
  const want = [...new Set(contentWords(statement))];
  if (!want.length || countIn(want, assistantText) / want.length < 0.5) return false;
  const ss = straight(assistantText).split(SENTENCES).filter((s) => s?.trim()).map((s) => ({ s, n: countIn(want, s) }));
  const most = Math.max(...ss.map((x) => x.n));
  // "Shouldn't we use UTC?", "why not use UTC?": asked that way, it is still a proposal to use it.
  return ss.some((x) => x.n === most && x.n > 0 && agrees(statement, /\?\s*$/.test(x.s) ? x.s.replace(/^\s*(?:(?:so|and|but|then)\s+)?\p{L}+n't\s+(?=(?:we|you|i|it|that|this|the)\b)/iu, '') : x.s));
}

/** Rule-like lines in CLAUDE.md files (human-written instructions). */
// A list item or paragraph is one logical rule even when it wraps over several lines:
// "6. **Commit** locally.\n   **Never run `git push`** — the user pushes." is a single item.
const RULE_KEYWORDS = /\b(never|don'?t|do not|must not|always|only|avoid|leave .* alone|no )\b/i;
const RULE_VERBS = /^(use|prefer|run|keep|put|write|call|place|name|import|commit|format|install|add|set|start|stop|test|lint|build|deploy|create|update|upgrade|pin|store|log|document|ask|review|check|push|merge|release|generate|regenerate|configure|follow|target|require)\b/i;
const isRule = (t) => RULE_KEYWORDS.test(straight(t)) || RULE_VERBS.test(t);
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
export function predicateFromText(text) {
  const t = straight(text);
  // What the line says to use instead is no part of what it forbids: "never run `npm install`, use `npm ci`".
  const ruled = codeRuledOut(t), code = ruled.length || !negates(t) ? ruled : [...t.matchAll(/`([^`]{1,120})`/g)].map((m) => m[1]);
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
