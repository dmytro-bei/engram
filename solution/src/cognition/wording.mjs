// Words against words: does one text say what another says, or its opposite?
//
// ENGRAM never asks a model what a sentence means. Where Claude claims that the user said something,
// what can be compared is which words the two texts share, and on which side of a "no" each of them
// stands: "never edit prices by hand" and "edit prices by hand" share every word and say opposite
// things. Word lists, so it knows the languages listed here and no others; a "no" it does not know
// makes a claim fail or pass on the words alone, and the claim's exact quote is what settles it.
import { normText, tokenize } from '../core/util.mjs';

/** Typographic apostrophes, as phones and word processors put them ("Don’t"), as plain ones. Same length. */
export const straight = (s) => String(s || '').replace(/(?<=\p{L})[\u2018\u2019\u02bc\u00b4](?=\p{L})/gu, "'");

/** Sentences. Some scripts put no space after the full stop. */
export const SENTENCES = /(?<=[.!?])\s+|(?<=[\u3002\uff01\uff1f])\s*|\n+/;
const QUESTION = /[?\uff1f\u061f]\s*$/;

const W = (list, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_'-])(?:${list})(?![\\p{L}\\p{M}\\p{N}_])`, flags);
// Says no to its whole clause.
const NO = W(["\\p{L}+n't", 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wasnt', 'werent', 'wont', 'wouldnt', 'cant', 'cannot', 'couldnt', 'mustnt', 'shouldnt',
  'never', 'not', 'nobody', 'nothing', 'none', 'neither', 'nor', 'no one', 'no longer', 'no more', "no(?=\\s+[\\p{L}`'\"])", 'avoid\\w*', 'refrain\\w*', '(?:stop|quit)(?=\\s+(?:\\w+ly\\s+)?[\\w-]+ing\\b)',
  'forbid\\w*', 'prohibit\\w*', 'disallow\\w*', 'banned', '(?:decided|advised?|recommend\\w*|am|are) against', 'hands off', 'keep (?:out|away|off)', 'stay (?:out|away|off)', 'steer clear', 'off[ -]limits', 'untouched', 'leave\\b.{1,120}\\b(?:alone|be|as is|as it is|as they are)',
  'не', 'ни', 'нет', 'нельзя', 'никогда', 'никак\\p{L}*', 'никто', 'ничего', 'запрещ\\p{L}*', 'хватит', 'перестань\\p{L}*', 'ні', 'ніколи', 'ніхто', 'нічого', 'жодн\\p{L}*', 'заборон\\p{L}*',
  'nicht', 'nie', 'niemals', 'niemand', 'kein\\p{L}*', 'verboten', 'jamais', 'pas', 'nunca', 'jamás', 'nadie', 'não', 'nigdy', 'mai'].join('|'));
// Scripts without spaces around a word.
const NO_GLUED = /不要|不能|不得|不可|不许|不許|不准|不应|不應|不用|不再|不允许|绝不|絕不|从不|從不|勿|别(?=[动改用碰删提编运直把再在])|別(?=[動改用碰刪提編運直把再在])|禁止|ないで|しない|てはいけ|てはなら|べからず|ません|금지|하지\s?마|지\s?말|면 안|ห้าม|อย่า/u;
// Says no only to what comes after it: "log in JSON without colours", "pnpm instead of npm".
const NO_AFTER = W(['without', 'instead of', 'rather than', 'as opposed to', 'except(?: for)?', 'with no', 'без', 'кроме', 'крім', 'вместо', 'замість', 'ohne', 'statt', 'anstatt', 'sin', 'sans', 'en lugar de', 'au lieu de', 'sem', 'bez'].join('|'), 'giu');
// Words that look like a no and are none, and a "no" with something put in between ("never, under any
// circumstances, edit …"), which still says no to what comes after it.
const NO_NO = [
  [/(?<![\p{L}\p{M}])(never|do not|don't|must not|никогда|ни в коем случае|не|ніколи|niemals|jamais|nunca)\s*[,(\u2013\u2014](?!\s*(?:but|so|and|then|just|instead|use)\b)\s*(?:[^,()\u2013\u2014.!?\n]{0,60}[,)\u2013\u2014]\s*|(?=ever(?![\p{L}])))/giu, '$1 '],
  [/\b(?:(?:do not|don't|never) (?:forget|hesitate|fail)|не (?:забу\p{L}*|забыва\p{L}*))(?:\s+to\b)?/giu, ' '],
  [/\bwithout (?:exception|fail|doubt|question)s?\b|\bno (?:matter|problem|worries|doubt|wonder|exceptions?|kidding|rush|idea)\b|\bnot only\b|\bwhy (?:not|don't (?:we|you|i))\b|\bnot sure\b/gi, ' '],
  [/\b(?:nobody|no one|nothing|none) (?:but|except|other than)\b/gi, 'only '],
  [/\b(?:never|do not|does not|don't|doesn't) (?:mind|(?:care|worry|matter)(?=\s+(?:if|whether|how|what|which|who|when|where|why)\b))\b|\b(?:can't|cannot) (?:stress|emphasi[sz]e) (?:this |it )?enough(?: that)?\b/gi, ' '],
];
// A contrast names what is not meant, after what is: "use pnpm, not npm", "а не npm". It says no to that word alone.
const CONTRAST = [
  /\b(?:switch\w*|mov\w+|migrat\w+|chang\w+) from\s+(?=\S+\s+to\b)/giu,
  // "prefer pnpm over npm", but not "hand over the keys" or "send it over https".
  /(?<=\S)(?=\s+over\s)(?<=\b(?:prefer\w*|choos\w*|chose\w*|pick\w*|decided (?:on|for)|(?:go|going|went) with|settled on|favou?r\w*|use|using)\s(?!to\b)[^\s,.;:]{1,60}(?:\s[^\s,.;:]{1,60}){0,2})\s+over\s+(?!(?:the|an?|https?|tls|ssl|ssh|tcp|udp|ip|vpn|port|grpc|web-?sockets?|stdio|mqtt|usb|wi-?fi|time|e-?mail)\b|\d)(?=\S)/giu,
  // "to staging, not to production" is one; "told you not to edit it" and "under no circumstances" are none.
  /(?<=[\p{L}\p{N}`"')\]][,;(\s\u2014-]\s{0,2})(?:and |but |und |y |et |а |та |і )?(?:not(?!\s+to\b)|(?<=\bto\s\S.{0,60}[\s,])(?<!\b(?:remember|try|tried|careful|sure|told|asked|prefer|decided?|agreed?|want|like|need|ought|supposed|best|better|advised|warned|you|us|me|them|everyone|people)[\s,]+)not(?=\s+to\b)|nicht|no(?!\s+(?:circumstances?|way|account|case|event)\b)|pas)\s+(?=[`"'\p{L}])/giu,
  /(?<=[\p{L}\p{N}`"')\]]\s?[,;(\u2014-]\s?)а\s+не\s+|(?<=[\p{L}\p{N}`"')\]],\s?)не\s+(?=[`"'a-z@])/giu,
];
// A clause that says why, when or under what condition: its words are not what is asked for.
// "so always use …" is what is asked for, not why.
const ASIDE = /^(?:(?:in order )?to (?:avoid|prevent|stop|keep)|so(?: that)?(?!\s+(?:please|always|never|only|just|use|run|do|don't|keep|make|put|write|let's|(?:we|you) (?:should|must|need))(?![\p{L}]))|because|cause|since|otherwise|or else|until|till|unless|when(?:ever)?|while|if|after|before|once|as long as|which|who|потому|чтобы|щоб|пока|поки|если|якщо|когда|коли|после|після|перед|до того|так как|bis|weil|damit|wenn|bevor|nachdem|porque|para que|hasta|cuando|si|parce|pour que|quand)(?![\p{L}\p{M}])/iu;
const BREAK = /[,;:()\u2014\u2013\uff0c\uff1b\uff1a\u3001]+|\s-\s|\s(?=(?:(?:in order )?to (?:avoid|prevent)|so|since|otherwise|поэтому|because|until|till|unless|whenever|when|while|if|after|before|but|потому|чтобы|щоб|пока|поки|если|якщо)(?![\p{L}\p{M}]))|\s(?=and (?:then )?(?:use|keep|always|never|do|don't|not|no|run|instead)\b)/giu;
const TELLS = /^(?:(?:and|but|so|then|please|just|а|но|але|и|і|або|und|sondern|sino|y|et)\s+)*(?:use|keep|run|always|instead|prefer|only|do|make|put|write|call|go|edit|store|log|ask|used?|open|read|let|create|check|wait|pick|send|switch|take|get|используй\p{L}*|лучше|всегда|только|завжди|краще|тільки|використовуй\p{L}*|immer|lieber|nur|benutz\p{L}*|verwende\p{L}*|siempre|usa\p{L}*|toujours|utilise\p{L}*)(?![\p{L}\p{M}])/iu;
// Says how things are, not what to do. "Direct pushes are allowed" does say what may be done.
const STATES = /\b(?:is|are|was|were|has|have|had|gets?|comes?|goes|went|got|writes?|generates?|это|есть|был\p{L}*|ist|sind|wird|es|son|est|sont)\b|(?:ется|ются|ться)(?![\p{L}])/iu;
const MAY = /\b(?:allow\w*|permit\w*|ok|okay|fine|welcome|free|good|enough|можно|можна|erlaubt)\b/iu;
const ALLOWS = /\b(?:allow\w*|permit\w*|ok|okay|fine|welcome|free|good|enough|required?|needed|must|should|supposed|expected|можно|нужно|надо|можна|треба|erlaubt|muss|soll)\b/iu;

// Words that carry no subject of their own: a claim may use one for another.
const PLAIN = new Set(tokenize('always never ever please instead rather than only now again really actually simply must may might shall cannot nobody nothing none without avoid stop '
  + 'forbid forbidden allow allowed edit change modify update touch alter write keep put store save run call add make go set be leave alone hand off prefer thing every everywhere time longer more', { keepStop: true }));
const plainWord = (w) => PLAIN.has(w) || w.length < 2;
const bare = (s) => straight(s).replace(/(?<!\p{L})\p{L}{1,12}n't\b/giu, ' ').replace(/(?<=\p{L})'(?:s|re|ve|ll|d|m)\b/giu, ' ');
/** The words of a text that are neither filler nor a "no". */
export const contentWords = (s) => tokenize(bare(s)).filter((w) => !NO.test(w));

const cleaned = (s) => NO_NO.reduce((t, [re, to]) => t.replace(re, to), straight(s)).replace(/^\s*(?:no|nope|нет|ні|nein)\s*[,.!:;\u2014-]+\s*/iu, '');
/** A clause cut in two where its "no" begins to count: [what stands in front, what it says no to]. */
function cutAt(clause) {
  let at = -1, end = -1, sign = '';
  for (const re of [NO_AFTER, ...CONTRAST]) {
    re.lastIndex = 0;
    for (const m of clause.matchAll(re)) {
      if (at >= 0 && m.index >= at) break;
      // "is not", "do not", "please, not on main": no contrast, there is nothing in front to contrast with.
      const front = clause.slice(Math.max(0, m.index - 200), m.index);
      if (re !== NO_AFTER && re !== CONTRAST[0] && (contentWords(front).length < 1 || /(?:^|\s)(?:is|are|was|were|be|been|do|does|did|must|should|shall|can|could|will|would|may|might|has|have|had|am|please|пожалуйста|ласка|bitte|ist|sind|darf|soll|sollte|kann|wird)[,;\s]*$/iu.test(front))) continue;
      if (at < 0 || m.index < at) { at = m.index; end = m.index + m[0].length; sign = m[0]; }
    }
  }
  if (at < 0) return [clause, '', ''];
  // "switch from npm to pnpm": the new thing comes last.
  const to = /^\S+(?=\s+to\b)/.exec(clause.slice(end));
  return to && /\bfrom\s+$/i.test(clause.slice(at, end)) ? [`${clause.slice(0, at)} ${clause.slice(end + to[0].length)}`, to[0], ''] : [clause.slice(0, at), clause.slice(end), sign];
}
/** "Use pnpm instead of npm in this repo": the place belongs to both, so it is not ruled out with the npm. */
function thingAndPlace(sign, text) {
  const thing = /\b(?:instead of|rather than|as opposed to|over|not)\b/i.test(sign) && /^(?!(?:in|on|at|for|from|to|when|if)\b)[^,;:.]{1,80}?\s(?=(?:in|on|at|for|across|within|inside|everywhere|throughout|here|by default)\b)/i.exec(text)?.[0];
  return thing && !saysNo(text.slice(thing.length)) ? [thing, text.slice(thing.length)] : [text, ''];
}
const saysNo = (clause) => NO.test(clause) || NO_GLUED.test(clause);
// "Never do this: edit …", "Forbidden: edit …", and a list of bullets under "Never:": the "no" is about what comes after the colon.
const HEAD = /((?<![\p{L}\p{M}'])(?:never|don't|do not|must not|mustn't|should not|shouldn't|avoid|никогда|нельзя)(?:\s+(?:ever|do|again|this|any|of|these|the|following|things?)(?![\p{L}]))*|(?<=(?:^|[.!?\n])[\s*_-]{0,4})(?:strictly )?(?:forbidden|prohibited|banned|not allowed|off[ -]limits|запрещено))\s*:[ \t]*/giu;
const BANS = /(?:(?<![\p{L}\p{M}'])(?:never|don't|do not|must not|mustn't|should not|shouldn't|avoid|никогда|нельзя)(?:\s+(?:ever|do|again|this|any|of|these|the|following|things?)(?![\p{L}]))*|\b(?:forbidden|prohibited|banned|not allowed|off[ -]limits)|запрещен[оы])\s*:[ \t]*\r?$/iu;
const BULLET = /^[ \t]*(?:[-*+\u2022]|\d{1,3}[.)])[ \t]+/;
function headed(s) {
  if (!s.includes(':')) return s;
  let no = false;
  return s.split('\n').map((l) => {
    const b = BULLET.exec(l)?.[0];
    if (b) return no ? `${b}never ${l.slice(b.length)}` : l;
    if (l.trim()) no = BANS.test(l);
    return !l.includes(':') || /\binstead\b/i.test(l) ? l : l.replace(HEAD, (x, a, at) => (at + x.length < l.length ? `${a} ` : x));
  }).join('\n');
}
// "Editing prices by hand (even once) is not allowed": what stands in between does not part the thing from its verb.
const ASIDES = /(?:(?<!\s)\s{0,3}\([^()\n]{0,60}\)|,\s(?:not )?even\s[^,;:.\n]{0,40},)(?=\s(?:is|are|must|may|can|should|isn't|aren't|mustn't|can't|cannot|shouldn't)(?![\p{L}]))/giu;
// "Editing the lockfile, skipping hooks and force-pushing are not allowed": one "no" about a list of things, so
// they are put into one clause.
const LISTED = /(?<=(?:^|[.!?\n])\s?)((?:[^,;:.!?\n]{1,60},){1,6}[^,;:.!?\n]{1,90}?)(?=(\s(?:is|are|must|may|can|should|shall|isn't|aren't|mustn't|can't|cannot|shouldn't)(?![\p{L}])[^,;:.!?\n]{0,80}))/giu;
const together = (x, list, rest) => (/(?:^|[\s,])(?:and|or)\s[^,]*$/i.test(list) && saysNo(rest) && !list.split(',').some((c) => TELLS.test(c.trim()) || STATES.test(c) || ALLOWS.test(c) || saysNo(c))
  ? list.replace(/,(?=\s*(?:and|or)\s)/gi, '').replace(/,/g, ' and') : x);
// "Pushes to main: never." The "no" that stands alone at the end is said about what is in front of it.
const lone = (s) => headed(s).replace(ASIDES, '').replace(LISTED, together).replace(/(?<=[\p{L}\p{N}`"')])(?:\s*[:\u2014\u2013]|\s-)\s*(?:never|no|nope|no way|forbidden|prohibited|banned|never ever|нет|никогда|нельзя|запрещено|ні|ніколи|заборонено|nein|nie|niemals|verboten)(?=[\s.!]*(?:$|\n))/giu, ' never');

const OR = '(?:or|nor|или|або|чи|oder)';
const ITEM = new RegExp(`^([^\\s,]+)(\\s+(?!(?:an?|the|it|them|me|us|this|that|these|those|your|our|their|my|to|from|in|on|at|for|with|by)\\s)[^\\s,]+)?\\s+${OR}\\s+\\S`, 'iu');
const LAST = new RegExp(`^${OR}\\s+\\S`, 'iu');
const oneWord = (s) => /^[^\s,]+$/.test(String(s || '').trim());
/**
 * "Never edit, move or delete files": the clause goes on with the list its "no" began. One or two bare
 * words stand before the "or" ("ask me or Bob" has a verb of its own), or the clause before it is one word.
 */
// "Do not swallow errors, log or rethrow them": what is to be done with a thing already named is no item of the list.
const pointsBack = (c, prev) => /(?<!\p{L})(?:them|it|those|these|их|его|её|ее|їх|його|її)(?=[\s.!]*$|\s+(?:with|in|on|at|from|to|for|into|as|by|first|before|after|when|if)\b)/iu.test(c) && String(prev || '').split(/\s+/).filter((x) => !/ly$/i.test(x) && contentWords(x).length).length > 1;
const listEnds = (c, prev) => !pointsBack(c, prev) && !MAY.test(c) && !/\binstead\b/i.test(c) && ((LAST.test(c) && oneWord(prev)) || (ITEM.test(c) && !(ITEM.exec(c)[2] && TELLS.test(c))));

/**
 * The parts of a text and how each is meant: `yes` (asked for, allowed), `no` (ruled out), `states`
 * (how things are), `aside` (a reason, a condition), `open` (it follows a "no", and nothing says whether
 * that still counts), `both` (the place of a thing asked for and of the one it is contrasted with).
 */
export function parts(text) {
  const out = [];
  for (const sentence of cleaned(lone(text)).split(SENTENCES)) {
    if (!sentence?.trim()) continue;
    // A contrast stands across a comma, so it is cut before the clauses are.
    const [front, after, sign] = cutAt(sentence);
    let before = null;
    for (const [i, side] of [front, after].entries()) {
      const clauses = side.split(BREAK).map((x) => (x || '').trim());
      const later = clauses.map((x, k) => clauses.slice(k + 1, k + 6).find((y) => y) || '');
      let at = 0, prev = '';
      for (const c of clauses) {
        const next = later[at++];
        if (!c) continue;
        // What follows "instead of" is ruled out up to the next clause.
        if (i === 1 && at === 1) {
          const [thing, place] = thingAndPlace(sign, c);
          out.push({ text: thing, how: 'no' });
          if (place) out.push({ text: place, how: 'both' });
          before = 'no';
          continue;
        }
        const states = STATES.test(c) && !ALLOWS.test(c);
        const how = ASIDE.test(c) ? 'aside' : saysNo(c) || (before === 'no' && (listEnds(c, prev) || (oneWord(c) && !!next && listEnds(next, c)))) ? 'no'
          : states ? 'states' : before === 'no' && !TELLS.test(c) && !MAY.test(c) ? 'open' : 'yes';
        prev = c;
        out.push({ text: c, how });
        // "Don't worry about IE, target …": nothing after it is ruled out by that.
        if (how !== 'aside') before = how === 'open' ? 'no' : INDIFFERENT.test(c) ? null : how;
      }
    }
  }
  return out;
}
/**
 * The pieces in backticks that a text says no to: `npm install` out of "never run `npm install`, always use
 * `npm ci`". Each stands as one word while the parts are cut, so that a ":" in a command ends no clause.
 */
export function codeRuledOut(text) {
  const all = [];
  const t = straight(text).replace(/`([^`]{1,120})`/g, (_, c) => `cmdx${all.push(c) - 1}x`)
    // "Never push without running the tests": what comes after a second "no" is wanted.
    .replace(/(\b(?:never|don't|do not|must not|stop|avoid)\b[^.!?\n]*?)\b(?:without|instead of|rather than|except(?: for)?)\b[^,;.!?\n]*/gi, '$1');
  const ps = parts(t), out = new Set();
  const held = (p) => [...p.text.matchAll(/cmdx(\d+)x/g)].map((m) => +m[1]);
  ps.forEach((p, i) => {
    const own = held(p);
    // A list goes on after the "no" with nothing but the next piece.
    const list = p.how === 'open' && /^(?:(?:and|or|nor)\s+)?cmdx\d+x(?:\s+(?:and|or|nor)\s+cmdx\d+x)*[.!]*$/i.test(p.text);
    if (p.how !== 'no' && !list && !(p.how === 'aside' && saysNo(p.text))) return;
    if (own.length) { for (const k of own) out.add(k); return; }
    // "`npm install` breaks the lockfile, never run it": it points back.
    if (!/\b(?:it|them|this|that|these|those)\b/i.test(p.text)) return;
    for (let k = i - 1; k >= 0; k--) if (held(ps[k]).length) { for (const x of held(ps[k])) out.add(x); break; }
  });
  return all.filter((_, i) => out.has(i));
}
/** Does a text say no to something? "Use pnpm, not npm" does not: it says what to use. */
export const negates = (s) => parts(s).some((p, i, all) => p.how === 'no' && !(i > 0 && !saysNo(p.text) && all[i - 1].how !== 'no'));

const BIT = { yes: 1, no: 2, aside: 4, states: 8, open: 16, both: 32 };
// "The order of the keys doesn't matter, but keep them lowercase": it neither asks for the keys nor rules them out.
const INDIFFERENT = /\b(?:do not|does not|don't|doesn't) (?:care|worry|matter)\b/i;
/** Every word of a text with the sides it stands on. */
function stance(text) {
  const by = new Map();
  for (const p of parts(text)) for (const w of contentWords(p.text)) by.set(w, (by.get(w) || 0) | BIT[INDIFFERENT.test(p.text) ? 'aside' : p.how]);
  return by;
}
const root = (w) => w.replace(/e$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1');
/** The same word in another form ("deploy", "deployment"). */
const near = (a, b) => {
  if (a === b) return true;
  if (/\d/.test(a + b) || a[0] !== b[0]) return false;
  // tokenize() makes "merging" into "merg" and "pinning" into "pinn".
  const x = root(a), y = root(b);
  if (x === y && x.length >= 3 && (x.length >= 4 || !/e$/.test(a + b))) return true;
  if (Math.min(a.length, b.length) < 5) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i >= 5 && Math.max(a.length, b.length) - i <= 4;
};
const like = (w, words) => (words.has(w) ? w : [...words.keys()].find((x) => near(w, x)));

/**
 * Does the claim go against what was said: is something it asks for ruled out there, or most of what
 * it rules out asked for there? `proof`: is at least one of its words said there on the same side.
 */
function weigh(claim, said) {
  const C = stance(claim), S = stance(said);
  let against = false, proof = false, no = 0, turned = 0, sided = 0;
  for (const [w, c0] of C) {
    const c = c0 === 8 ? 1 : c0;
    if (c !== 1 && c !== 2) continue;
    const hit = like(w, S);
    if (hit === undefined) continue;
    const s = S.get(hit);
    sided++;
    // What only follows a "no" is no proof that it is asked for.
    if (c === 1) { if ((s & ~48) === 2) against = true; if (s & 9) proof = true; } else { no++; if (s === 1) turned++; if (s & 18) proof = true; }
  }
  return { against: against || (turned > 0 && turned * 2 >= no), proof: proof || !sided };
}
/** Do these two texts, which share words, agree on what is asked for and what is ruled out? */
export const agrees = (claim, said) => { const w = weigh(claim, said); return w.proof && !w.against; };
/** Is this thing (a command, a path) asked for or allowed in these words, rather than ruled out? */
export const asksFor = (said, thing) => weigh(`Never use ${thing}`, said).against;
/** How many of these words are in the text, in one form or another? */
export const countIn = (words, text) => { const T = new Map(contentWords(text).map((w) => [w, 1])); return words.filter((w) => like(w, T) !== undefined).length; };

/** Is one word of the claim another one in the text, in the same place ("deploy to canary" for "deploy to staging")? */
function swapped(claim, sentence, have) {
  const c = contentWords(claim), s = contentWords(sentence), C = new Set(c);
  return c.some((w, i) => !plainWord(w) && like(w, have) === undefined && s.some((x, k) => !plainWord(x) && like(x, C) === undefined
    && (i > 0 || k === 0) && (i === 0) === (k === 0) && (i === c.length - 1) === (k === s.length - 1) && (i > 0 || i < c.length - 1)
    && (i === 0 || near(c[i - 1], s[k - 1]) || (plainWord(c[i - 1]) && plainWord(s[k - 1]))) && (i === c.length - 1 || near(c[i + 1], s[k + 1]))));
}
// A number, a path, a file, a version: what a rule is about, never a slip of the pen.
const NAMES = /(?:(?<![\p{L}\p{N}_@.*-])[\p{L}\p{N}_@.*-]*[/\\][\p{L}\p{N}_@./\\*-]+|(?<![\p{L}\p{N}_-])[\p{L}\p{N}_-]+(?:[._@][\p{L}\p{N}_-]+)+|\d[\p{N}.,:-]*)/gu;
/** Is a name in the claim that the text does not hold? A path counts as said when its last part is. */
function strangeName(claim, text) {
  const all = ` ${normText(text)} `;
  for (const m of straight(claim).matchAll(NAMES)) {
    const segs = m[0].split(/[/\\]+/).filter((x) => /[\p{L}\p{N}]/u.test(x));
    const last = segs[segs.length - 1] || '';
    const whole = normText(last), stem = normText(last.replace(/\.[a-z0-9]{1,5}$/i, ''));
    if (whole && !all.includes(` ${whole} `) && !(stem.length >= 3 && all.includes(` ${stem} `))) return true;
  }
  return false;
}

/** A long word with one letter missing, added or changed, put right from the text ("biling" where they typed "billing"). */
function mended(claim, text) {
  const theirs = [...new Set(normText(text).split(' '))].filter((w) => w.length >= 6 && !/\d/.test(w)), known = new Set(theirs);
  return straight(claim).replace(/[\p{L}\p{M}]{6,}/gu, (w) => {
    const a = w.toLowerCase();
    if (known.has(a)) return w;
    const one = theirs.filter((b) => {
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      const x = a.slice(i), y = b.slice(i);
      return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
    });
    return one.length === 1 ? one[0] : w;
  });
}

/**
 * Do the person's words say this, in other words? Enough of its words (`share`) are there, no name, number or
 * word in it stands where they said another, and the two agree on yes and no. A question says nothing.
 */
export function says(text, claimed, share) {
  if (String(claimed || '').length > 4000) return false; // no rule, and too long to look for slips in
  text = String(text || '').slice(0, 300_000); // nobody types more, and a hook has seconds
  const saying = mended(claimed, text);
  const want = [...new Set(contentWords(saying))];
  if (want.length < 2) return want.length === 1 && !!normText(saying) && normText(text) === normText(saying);
  const ss = headed(straight(text)).split(SENTENCES).filter((s) => s?.trim() && !QUESTION.test(s))
    .map((s) => { const T = new Map(contentWords(s).map((w) => [w, 1])); return { s, T, hits: want.filter((w) => like(w, T) !== undefined) }; });
  const have = new Map(ss.flatMap((x) => [...x.T]));
  if (new Set(ss.flatMap((x) => x.hits)).size / want.length < share || strangeName(saying, ss.map((x) => x.s).join('\n'))) return false;
  const most = Math.max(...ss.map((x) => x.hits.length));
  return ss.some((x, i) => {
    if (x.hits.length < most || swapped(saying, x.s, have)) return false;
    const own = weigh(saying, x.s);
    if (own.against) return false;
    if (own.proof && x.hits.length === want.length) return true;
    // "It is generated. Never edit it by hand.": a neighbouring sentence about the same thing counts too.
    const around = weigh(saying, [ss[i - 1], x, ss[i + 1]].filter((y) => y?.hits.length).map((y) => y.s).join('\n'));
    return around.proof && !around.against;
  });
}

/** The part of a sentence next to a quote, up to where the clause ends. */
const lastPart = (s) => s.split(BREAK).pop() || '';
const firstPart = (s) => s.split(BREAK)[0] || '';
// "Direct pushes | to main aren't allowed": the "no" behind a quote is said about it. Not "| so we don't …",
// "| and must not …", "| for clients that don't …".
const ABOUT = /^[\s"'`):\u2014\u2013-]*(?:(?!(?:and|or|but|so|as|since|that|which|who|whose|where|when|while|if|because|than|we|you|i|they|he|she|it|nobody|и|а|но|что|который|і|але)(?![\p{L}]))[^\s,;:]+\s+){0,6}?(?:(?:is|are|was|were|be|must|may|might|can|could|should|shall|will|would|do|does|has|have|\p{L}+n't|cannot|never|no longer|not|forbidden|prohibited|banned|off[ -]limits|не|нельзя|никогда|ніколи|запрещ\p{L}*|заборон\p{L}*|nicht|nie|verboten|ist|sind|darf|dürfen|soll)(?![\p{L}]))/iu;
/** Does a quote stand on a list whose "no" is in front of it: "delete files" out of "never edit, move or delete files"? */
function behindList(before, own) {
  const cut = before.replace(new RegExp(`(?<![^\\s,])[^\\s,]+,?\\s+${OR}\\s+$`, 'iu'), '');
  if ((cut === before && !new RegExp(`^[^\\p{L}\\p{N}]*[^\\s,]+,?\\s+${OR}\\s`, 'iu').test(own)) || !/,\s*$/.test(cut)) return false;
  if (pointsBack(own, lastPart(cut.replace(/,\s*$/, '')))) return false;
  const front = cut.split(',').map((x) => x.trim()).filter(Boolean).reverse().find((x) => !oneWord(x)) || '';
  return negates(front) && !/\b(?:is|are|was|were|am)(?:\s+not|n't)\b|'(?:s|re|m)\s+not\b/i.test(front);
}
const NO_VERB = "(?!(?:is|are|was|were|be|must|may|might|can|could|should|shall|will|would|do|does|has|have|cannot|never|no|not|avoid)(?![\\p{L}])|\\p{L}+n't)";
const SHARED = new RegExp(`^[\\s"'\`)]*(?:and|or)\\s+${NO_VERB}(?:[^,;:.()]{1,80}?\\s(?:and|or)\\s+${NO_VERB}){0,5}`, 'iu');
/**
 * What follows a quote, up to a "no" the quote shares with it: "Editing prices by hand | and pushing to main
 * are not allowed", "| , skipping hooks and pushing …". Only where the quote's
 * clause has no verb of its own: "Every PR needs a test | and drafts are not merged" says two things.
 */
function shared(own, after) {
  const c = lastPart(own);
  if (TELLS.test(c) || STATES.test(c) || ALLOWS.test(c) || /\b(?:once|this time|today|now)\b/i.test(own)) return after;
  return after.replace(SHARED, ' ');
}
/**
 * Where a quote stands in a text only because the "no" of its sentence was left out: "edit prices by
 * hand" out of "never edit prices by hand". Checked at every place it stands; one honest place is enough.
 */
export function leavesOutNo(text, quote) {
  const t = lone(straight(text)).normalize('NFC'), words = normText(quote).split(' ').filter(Boolean);
  if (!words.length || words.length > 60 || !saysNo(t)) return false;
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{M}\\p{N}]+'), 'giu');
  let found = false;
  for (const m of t.matchAll(re)) {
    const end = m.index + m[0].length;
    let before = t.slice(Math.max(0, m.index - 400), m.index).split(SENTENCES).pop() || '';
    const rest = t.slice(end, end + 400).split(SENTENCES)[0] || '';
    if (QUESTION.test(rest)) continue; // "Commit to main? No, never commit to main."
    found = true;
    // "Never, under any circumstances, edit …": an insertion does not end what the "no" says no to.
    before = before.replace(...NO_NO[0]).replace(/,[^,]{0,60},\s*$/, (x) => (/^,\s*(?:under|in|at|for|on|ever|not|please|by|even|no matter|whatever|unless|without|regardless)\b/i.test(x) ? ' ' : x));
    const own = m[0], after = shared(own, rest), head = `${lastPart(before)}${firstPart(own)}`, tail = `${lastPart(own)}${/^[^\p{L}\p{N}]*$/u.test(after) ? '' : firstPart(after.replace(/^[\s"'`):\u2014\u2013-]+/, ' '))}`;
    const cutOff = !negates(firstPart(own)) && (negates(head) || behindList(before, own));
    if (!cutOff && !(ABOUT.test(after) && negates(tail) && !negates(lastPart(own)))) return false;
  }
  return found;
}

// What can follow a yes and take it back. Each of these is a whole clause: "don't", not "don't forget the header".
const LIMITED = /^(?:and\s+)?(?:just (?=not\b))?(?:not|only|except|just)\s+(?:now|yet|here|as a rule|always|every(?:where)?|all|for|this|in|on|when|if|once|until|today)\b|\bonly$/i;
const REFUSED = /^(?:(?:but|and|then|please|actually|well|hmm|wait|sorry|i think|i mean|i meant|i said|maybe)[,\s]+)*(?:no|no,? wait|nope|nah|нет|не|nein|nicht|(?:(?:i|we)(?:'d| would) )?rather not|let's not|(?:don't|do not)(?: (?:do|use|make|apply) (?:it|that|this|so|them))?(?: (?:then|please|now|yet))?|(?:we|i|you) (?:shouldn't|won't|can't|don't)(?: (?:do|want|like|need) (?:it|that|this|to)(?: (?:rule|one|convention))?)?|i(?:'m| am) (?:against (?:it|that|this)|not (?:convinced|happy|ok|okay|a fan)(?: yet| (?:of|about|with) (?:it|that|this))?)|(?:i(?:'m| am) )?not (?:so )?sure(?: yet| we should| (?:of|about) (?:it|that|this))?)$/i;
const ONCE = /^(?:(?:do it |but )?(?:just |only )?(?:(?:for )?(?:this (?:one )?time|one time)|this (?:once|week)|for (?:now|today|the moment|the time being|this (?:one )?(?:pr|branch|task|one|commit|release|feature|week|sprint))|(?:on|in) this (?:pr|branch|task|one|case)|once|temporarily|until \w+(?: \w+)?))(?: only)?$/i;
const DROPPED = /^(?:(?:then|well|please|let's)\s+)?(?:never ?mind|nvm|don't bother|better not|forget|skip|leave|drop|cancel|stop|wait)(?: (?:it|that|this|about (?:it|that|this))(?: idea| rule)?)?(?: alone| as (?:it )?is| for now)?$/i;
// The rules are this project's anyway.
const HERE = /^(?:but\s+)?(?:only|just)\s+(?:in|for|on)\s+this\s+(?:repo|repository|project|codebase)$/i;

// A "no" whose clause names nothing of its own: "let's not do that", "absolutely not", "I don't think so".
const HOLLOW = new Set(tokenize('agree agreed do doing going think like want need needed necessary prefer rather work make sense good great idea way worth time sure convinced really absolutely definitely certainly probably maybe perhaps course thanks thank happening now yet then please actually sorry hmm said mean meant us fan', { keepStop: true }));
const hollowNo = (c, statement) => {
  if (!saysNo(cleaned(c)) || /\b(?:why|because|if|when|could(?:n't| not))\b/i.test(c)) return false;
  const w = contentWords(c);
  // "Right, never.", said to "Should we never edit it by hand?", agrees.
  return w.every((x) => HOLLOW.has(x)) && (w.length > 0 || !statement || !negates(statement));
};

/** "Ok, don't squash them", said to "Should we always squash?": no yes, though none of the phrases above. */
export function turnsDown(rest, statement) {
  return straight(rest).split(/[,;:.!\n\u2014\u2013]+/).some((c) => {
    if (!/^\s*(?:(?:please|we|i|let's|i'd rather|i would rather|i'd prefer|i would prefer)\s+)*(?:don't|do not|never|not)\b/i.test(c) || /\b(?:without|unless|except)\b/i.test(c)) return false;
    const w = contentWords(c.replace(/\b(?:rather|prefer|it|them|that|this|those|these|any)\b/gi, ' '));
    return w.length > 0 && countIn(w, statement) === w.length && weigh(statement, c).against;
  });
}

/**
 * A yes taken back in the same breath: "OK, I'd rather not", "sure, but only here", "ok, never mind", "yes, just
 * this once". `rest` is what follows the yes, `statement` the rule it would be a yes to. A "no" about
 * something else takes nothing back: "yes, don't ask me again".
 */
export function takesBack(rest, statement = '') {
  const [here, next = ''] = straight(rest).split(SENTENCES);
  const tidy = (s) => s.replace(/(?<![.!\s])[.!\s]+$/, '').trim();
  const cl = here.split(/[,;:\u2014\u2013]+|\s-\s|\s(?=but\b|except\b|however\b|only\b)/i).map(tidy).filter((s) => /[\p{L}\p{N}]/u.test(s));
  const back = (c) => !HERE.test(c) && (hollowNo(c, statement) || LIMITED.test(c) || REFUSED.test(c) || ONCE.test(c) || DROPPED.test(c));
  if (cl.some(back) || (!cl.length && back(tidy(next))) || (statement && turnsDown(rest, statement))) return true;
  const but = cl.find((c) => /^(?:but|however|except|although|though)\b/i.test(c)) || (!cl.length && /^(?:but|however|except|actually|although)\b/i.test(next.trim()) ? tidy(next) : '');
  // "But don't rewrite old commits" asks for one thing more; "but don't do it on Fridays" is about the rule.
  const more = !!statement && /^but\s+(?:please\s+)?(?:don't|do not)\b/i.test(but) && !/\b(?:it|them|that|this|so|always|yet|now|here)\b/i.test(but) && !countIn(contentWords(but), statement);
  return !!but && !more && !HERE.test(but) && (/^(?:no|not|only|except)\b/i.test(but) || /\b(?:only|just|rather|prefer|for now|this (?:once|time))\b/i.test(but) || negates(but.replace(/^\s*but\b/i, '')) || /\bnot\b|\bno\b/i.test(but));
}
