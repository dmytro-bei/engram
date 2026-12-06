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

// The user explicitly allows breaking a rule for this one request.
const EXCEPTION_RE = /\b(just this once|only this once|this one time|(as )?a one[- ]?(time|off) exception|make an exception|as an exception|i know (it|the rule|that|this)\b[^.!?\n]{0,80}\b(but|anyway|still)|ignore (the|that|this) rule|override (the|that|this) rule|i (accept|take) (the|that) risk|i('| a)m allowing it|you (have|got) my (ok|permission))\b/i;
const EXCEPTION_CYR = /(лише|тільки|лиш|тiльки)\s+(цього|цей|один)\s+(разу|раз)|(цього|цей)\s+раз\s+(можна|дозволяю)|один\s+раз\s+(можна|можно|дозволяю|разрешаю)|(только|лишь)\s+(в\s+)?(этот|один)\s+раз|в\s+этот\s+раз\s+(можно|разрешаю)|в\s+виняток|як\s+виняток|в\s+порядке\s+исключения|как\s+исключение|зроби\s+виняток|сделай\s+исключение|я\s+(знаю|в\s+курсі|в\s+курсе)[^.!?\n]{0,80}(але|но|все\s+одно|всё\s+равно|все\s+равно)/i;
export const grantsException = (prompt) => EXCEPTION_RE.test(String(prompt || '')) || EXCEPTION_CYR.test(String(prompt || ''));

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

/** Read the user's recent typed messages from Claude Code's own transcript (read-only, never copied). */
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
    if (e.type !== 'user' || e.isMeta || e.isSidechain) continue;
    const c = e.message?.content;
    if (typeof c === 'string') { if (!c.startsWith('<')) texts.push(c); continue; }
    if (Array.isArray(c)) {
      // Only text the user typed. tool_result blocks (file contents, command output) are NOT the user.
      const t = c.filter((b) => b?.type === 'text' && typeof b.text === 'string' && !b.text.startsWith('<')).map((b) => b.text).join('\n');
      if (t) texts.push(t);
    }
  }
  return texts;
}

/**
 * Is `quote` (or failing that, the statement) supported by the user's own words?
 * Requires the quote to appear nearly verbatim in a user message, OR most of the
 * statement's content words to appear in one user message.
 */
export function verifyFromUser(texts, quote, statement) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const q = norm(quote);
  for (const t of texts) {
    const nt = norm(t);
    if (q.length >= 8 && nt.includes(q)) return { verified: true, quote };
  }
  const st = new Set(tokenize(statement));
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
const plain = (t) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/\s+/g, ' ').trim();

export function claudeMdRules(text) {
  const blocks = []; // { line, text, bullet }
  let cur = null, inMarker = false, fence = false;
  const flush = () => { if (cur) blocks.push(cur); cur = null; };
  text.split(/\r?\n/).forEach((line, i) => {
    if (/<!--\s*DO NOT EDIT\s*-->/.test(line)) { flush(); inMarker = !inMarker; return; }
    if (/^\s*(```|~~~)/.test(line)) { flush(); fence = !fence; return; }
    if (fence || inMarker) return;
    if (!line.trim() || /^\s*(#|\||<|>|---)/.test(line)) { flush(); return; }
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) { flush(); cur = { line: i + 1, text: bullet[1], bullet: true }; return; }
    if (cur) { cur.text += ` ${line.trim()}`; return; } // continuation (indented or lazy)
    cur = { line: i + 1, text: line.trim(), bullet: false };
  });
  flush();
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
