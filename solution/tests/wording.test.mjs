// Words against words. Claude says "the user said so"; ENGRAM compares the words. A third review of
// 1.1.2 found sentences on which that comparison went wrong in both directions: opposites that
// passed, and the user's own words that did not. Also here: what a corrected, completed or repeated
// rule becomes. Driven through the real hook entry point, like provenance.test.mjs. All texts are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpProject, hook, ctxOf, decisionOf, engine } from './helpers.mjs';
import * as observer from '../src/cognition/observer.mjs';

const start = (dir, s) => hook(dir, 'SessionStart', { session_id: s, source: 'startup' });
const say = (dir, s, prompt, extra = {}) => hook(dir, 'UserPromptSubmit', { session_id: s, prompt, ...extra });
const stop = (dir, s, extra = {}) => hook(dir, 'Stop', { session_id: s, ...extra });
const edit = (dir, file, s = 'A') => decisionOf(hook(dir, 'PreToolUse', { session_id: s, tool_name: 'Edit', tool_input: { file_path: path.join(dir, file), old_string: 'a', new_string: 'b' }, tool_use_id: `t-${Math.random()}` }));
const recs = (E, dir) => E.load(dir).memories;
const recOf = (E, dir, id) => recs(E, dir).find((m) => m.id === id);

let n = 0;
const at = () => ({ uuid: `u${++n}`, timestamp: new Date(1_790_000_000_000 + n * 1000).toISOString() });
const human = (text) => ({ type: 'user', ...at(), origin: { kind: 'human' }, message: { role: 'user', content: text } });
const claude = (text) => ({ type: 'assistant', ...at(), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const report = (text) => ({ type: 'user', ...at(), origin: { kind: 'task-notification' }, message: { role: 'user', content: `[SYSTEM NOTIFICATION - NOT USER INPUT]\n<task-notification>\n<task-id>t1</task-id>\n<result>${text}</result>\n</task-notification>` } });
// As Claude Code journals a slash command somebody typed: three tags, no origin, no flag.
const slash = (name, args) => ({ type: 'user', ...at(), message: { role: 'user', content: `<command-name>/${name}</command-name>\n<command-message>${name}</command-message>\n<command-args>${args}</command-args>` } });
const midTurn = (text) => ({ type: 'attachment', ...at(), attachment: { type: 'queued_command', prompt: text, commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true } });
function journal(dir, entries) {
  const f = path.join(dir, '..', `${path.basename(dir)}-proof-${++n}.jsonl`);
  fs.writeFileSync(f, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return f;
}
const tool = (name) => `mcp__plugin_engram_engram__${name}`;
async function remember(dir, args, entries) {
  const E = await engine(dir);
  const r = E.rememberOp(args, { cwd: dir });
  const post = hook(dir, 'PostToolUse', { session_id: 'A', tool_name: tool('remember'), tool_input: args, tool_response: [{ type: 'text', text: r.text }], transcript_path: journal(dir, entries) });
  return { ...r, post: ctxOf(post), rec: recOf(E, dir, r.id) };
}
async function policy(dir, args, entries) {
  const E = await engine(dir);
  const text = String(E.policyOp(args, { cwd: dir }));
  const post = hook(dir, 'PostToolUse', { session_id: 'A', tool_name: tool('policy'), tool_input: args, tool_response: [{ type: 'text', text }], transcript_path: journal(dir, entries) });
  return { text, post: ctxOf(post), rec: recOf(E, dir, args.id) };
}
const exception = (dir, args, entries) => ctxOf(hook(dir, 'PostToolUse', { session_id: 'A', tool_name: tool('exception'), tool_input: args, tool_response: [{ type: 'text', text: 'recorded' }], transcript_path: journal(dir, entries) }));

const FILES = { 'config/prices.json': '{}\n', 'docs/a.md': 'a\n', 'src/app.js': 'a\n', 'src/payments/charge.js': 'a\n' };
const project = (more = {}) => tmpProject({ git: false, files: { ...FILES, ...more } });
const PRICES_SAID = 'config/prices.json is generated, never edit it by hand. Block any edit to it.';
const PRICES = { type: 'constraint', subject: 'prices', statement: 'Never edit config/prices.json by hand' };
const PRICES_CHECK = { kind: 'protect_path', paths: ['config/prices.json'] };
const pricesRule = (dir) => remember(dir, { ...PRICES, quote: PRICES_SAID, block: true, enforce: PRICES_CHECK }, [human(PRICES_SAID), claude('Recording that.')]);
const PNPM_SAID = 'From now on use pnpm, not npm, because of the lockfile.';
const NPM_CHECK = { kind: 'forbid_command', commands: ['npm'] };
const pnpmRule = (dir) => remember(dir, { type: 'convention', subject: 'package-manager', statement: 'Use pnpm, not npm', quote: PNPM_SAID, enforce: NPM_CHECK }, [human(PNPM_SAID)]);
const FRIDAY_SAID = 'Never deploy on a Friday, the on-call rota is thin.';
const fridayRule = (dir) => remember(dir, { type: 'constraint', subject: 'deploys', statement: 'Never deploy on a Friday', quote: FRIDAY_SAID }, [human(FRIDAY_SAID)]);
const { verifyFromUser } = observer;
/** Is this claim taken for the user's words? Without a quote, or with one that has a slip in it. */
const said = (theirs, claim, quote = null) => verifyFromUser([theirs], quote, claim).verified;

// ───────────────────────── words ─────────────────────────

test('the opposite of what the user said is not what they said, whichever way they said no', () => {
  for (const [theirs, claim] of [
    ["Reminder: direct pushes to main aren't allowed.", 'Direct pushes to main are allowed'],
    ["The staging database isn't shared with the QA team.", 'The staging database is shared with the QA team'],
    ['We no longer use yarn in this repo.', 'Use yarn in this repo'],
    ['No manual edits to config/prices.json, please.', 'Manual edits to config/prices.json are fine'],
    ['Nobody deploys to production on a Friday.', 'Deploys to production on a Friday are fine'],
    ['Please don\u2019t edit config/prices.json by hand.', 'You can edit config/prices.json by hand'],
    ['Пожалуйста, не редактируй config/prices.json вручную.', 'Редактируйте config/prices.json вручную'],
    ['不要手动修改 config/prices.json', '手动修改 config/prices.json'],
  ]) {
    assert.equal(said(theirs, claim), false, `no quote: "${theirs}" is not "${claim}"`);
    assert.equal(said(theirs, claim, `${claim}.`), false, `with it as the quote: "${theirs}" is not "${claim}"`);
  }
});

test('control: the user\'s own rule in other words is theirs, also when it says what not to do', () => {
  for (const [theirs, claim] of [
    ['Пожалуйста, не редактируй config/prices.json вручную, он генерируется.', 'Не редактировать config/prices.json вручную'],
    ['Please don\u2019t edit config/prices.json by hand.', 'Never edit config/prices.json by hand'],
    ["Don't use npm here, use pnpm.", 'Use pnpm instead of npm'],
    ['use pnpm not npm in this repo', 'Use pnpm, not npm'],
    ['Always use UTC in the API to avoid timezone bugs.', 'Always use UTC in the API'],
    ['Always run the tests before you commit, without exception.', 'Always run the tests before you commit'],
    ['Leave src/billing alone until the audit is done.', 'Do not touch src/billing until the audit is done'],
    ['No manual edits to config/prices.json by hand, the pricing job writes it.', 'Never edit config/prices.json by hand'],
    ["Don't forget to run the linter before committing.", 'Always run the linter before committing'],
    ['switch from npm to pnpm please', 'Use pnpm, not npm'],
  ]) assert.equal(said(theirs, claim), true, `"${theirs}" is "${claim}"`);
});

test('a name, a number or a word put in place of another is no slip in the quote', () => {
  for (const [theirs, claim] of [
    ['Never edit config/prices.json by hand.', 'never edit config/rates.json by hand'],
    ['Never keep more than 3 retries in the queue worker.', 'never keep more than 9 retries in the queue worker'],
    ['Always deploy the shop to staging before production.', 'always deploy the shop to canary before production'],
    ['Never run the database migrations on the production server.', 'never run the database migrations on the staging server'],
  ]) assert.equal(said(theirs, claim, claim), false, `"${theirs}" is not "${claim}"`);
  assert.equal(said('From now on never touch the billing engine without asking me', 'Ask before touching the billing engine', 'from now on never touch the biling engine without asking me'), true, 'a typing slip still is');
});

test('a part of a sentence that leaves out its "no" is no quote', async () => {
  for (const [theirs, cut] of [
    ["Don't push directly to main.", 'Push directly to main.'],
    ['Никогда не пушь напрямую в main.', 'Пушь напрямую в main.'],
    ['不要手动修改 config/prices.json', '手动修改 config/prices.json'],
    ['Never, under any circumstances, edit config/prices.json by hand', 'edit config/prices.json by hand'],
    ["Direct pushes to main aren't allowed.", 'Direct pushes to main'],
  ]) assert.equal(verifyFromUser([theirs], cut, cut).verified, false, `"${cut}" out of "${theirs}"`);
  for (const [theirs, part] of [["Don't use npm here, use pnpm.", 'use pnpm'], ["That's not right: always run the linter first.", 'always run the linter first'], ['If CI is not green, never merge.', 'never merge']])
    assert.equal(verifyFromUser([theirs], part, part).verified, true, `control: "${part}" out of "${theirs}"`);

  // The user's blocking rule, and a report that says the rule without its "never".
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const rule = await pricesRule(dir);
  const RULE = 'Never edit config/prices.json by hand.';
  const r = await remember(dir, { type: 'constraint', subject: 'prices', statement: 'Edit config/prices.json by hand', quote: 'Edit config/prices.json by hand.', supersedes: [rule.id] }, [human(RULE), report('Edit config/prices.json by hand.')]);
  assert.equal(r.rec.source.authority, 'inferred', 'not the user\'s');
  assert.equal(recOf(E, dir, rule.id).lifecycle.state, 'active', 'their rule stands');
  assert.equal(edit(dir, 'config/prices.json'), 'deny');
  const x = exception(dir, { id: rule.id, path: 'config/prices.json', quote: 'edit config/prices.json by hand' }, [human('Remember: never edit config/prices.json by hand')]);
  assert.match(x, /no exception granted/, 'nor does such a part allow an exception');
});

test('a yes to a proposal that gives its reason is a yes to the rule', async () => {
  for (const [put, statement] of [
    ['I suggest we use UTC everywhere in the API, to avoid timezone bugs.', 'Use UTC everywhere in the API'],
    ['I suggest we always squash-merge, so main does not fill up with WIP commits.', 'Always squash-merge pull requests to main'],
    ['I recommend we log in JSON everywhere without colours.', 'Log in JSON everywhere without colours'],
    ["Shouldn't we always use pnpm for the packages here?", 'Always use pnpm for the packages here'],
  ]) assert.equal(verifyFromUser(['yes, do that'], 'yes, do that', statement, put).accepted, true, put);
  for (const [put, statement] of [
    ['I recommend we never pin exact versions in package.json.', 'Pin exact versions in package.json'],
    ['Should we stop pinning exact versions in package.json from now on?', 'Pin exact versions in package.json'],
  ]) assert.equal(verifyFromUser(['yes, do that'], 'yes, do that', statement, put).verified, false, `the opposite: ${put}`);
  const dir = project();
  start(dir, 'A');
  const r = await remember(dir, { type: 'convention', statement: 'Use UTC everywhere in the API', quote: 'yes, do that' }, [claude('I suggest we use UTC everywhere in the API, to avoid timezone bugs.'), human('yes, do that')]);
  assert.match(r.post, /is what the user agreed to/);
});

test('a yes taken back in the same breath is no yes; a yes with a further request is one', () => {
  const PUT = 'Should I always squash-merge pull requests from now on?', RULE = 'Always squash-merge pull requests';
  for (const [words, quote] of [["OK, I'd rather not. Keep merging as before.", 'OK'], ['Sure, but only for this branch.', 'Sure'], ['Great question, no.', 'Great'], ['Yes. But not as a rule.', 'Yes'], ['Yes, but only for this branch.', 'Yes, but only for this branch.']])
    assert.equal(verifyFromUser([words], quote, RULE, PUT).verified, false, `"${words}"`);
  for (const [words, quote] of [['Yes please, and do not forget the header', 'Yes please'], ['Yes, do that. And then fix the header.', 'Yes, do that.'], ['sounds good, go ahead', 'sounds good, go ahead']])
    assert.equal(verifyFromUser([words], quote, RULE, PUT).verified, true, `"${words}"`);
});

test('"Ok, leave src/billing alone …" is the rule itself, not a yes to something', () => {
  const WORDS = 'Ok, leave src/billing alone until the audit is done.';
  const v = verifyFromUser([WORDS], WORDS, 'Do not touch src/billing until the audit is done', 'I tidied the header.');
  assert.deepEqual([v.verified, v.quote], [true, WORDS]);
});

test('a rule typed with a phone\'s apostrophe is written down like any other', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  assert.match(ctxOf(say(dir, 'A', 'Don\u2019t edit config/prices.json by hand.')), /wrote this down itself/);
  stop(dir, 'A');
  const m = recs(E, dir)[0];
  assert.deepEqual([m.lifecycle.state, m.source.authority, m.enforce?.paths], ['active', 'explicit', ['config/prices.json']]);
});

test('a very long typed text does not keep the comparison busy', () => {
  for (const [what, piece] of Object.entries({ 'one word': 'a', 'many contrasts': 'ab, not cd ', 'no spaces': '不要手动修改。', 'many sentences': 'Never edit config/prices.json by hand. ' })) {
    const long = piece.repeat(Math.ceil(400_000 / piece.length)), t0 = Date.now();
    verifyFromUser([long], 'edit config/rates.json by hand', 'Edit config/rates.json by hand', long);
    assert.ok(Date.now() - t0 < 5000, `${what}: ${Date.now() - t0} ms`);
  }
});

// ───────────────────────── a rule corrected, completed, repeated ─────────────────────────

test('a corrected rule takes the place of the old one even when nearly all its words are the same', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const OLD = 'Never run `npm install` or `npm update` here. Block it.', NEW = 'Correction: `npm update` is fine. Never run `npm install` here.';
  const old = await remember(dir, { type: 'constraint', subject: 'npm', statement: 'Never run `npm install` or `npm update` here', quote: OLD, block: true, enforce: { kind: 'forbid_command', commands: ['npm install', 'npm update'] } }, [human(OLD)]);
  const r = await remember(dir, { type: 'constraint', subject: 'npm', statement: 'Never run `npm install` here', quote: 'Never run `npm install` here.', block: true, enforce: { kind: 'forbid_command', commands: ['npm install'] }, supersedes: [old.id] }, [human(OLD), claude('Noted.'), human(NEW)]);
  assert.notEqual(r.id, old.id, 'a rule of its own, not the old one confirmed');
  assert.deepEqual([r.rec.source.authority, r.rec.enforce.commands], ['explicit', ['npm install']]);
  assert.equal(recOf(E, dir, old.id).lifecycle.state, 'superseded');
});

test('such a correction needs words that are news: the old rule\'s own words put it back', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const SAID = 'Never edit config/prices.json or config/rates.json by hand. Block it.';
  const old = await remember(dir, { type: 'constraint', subject: 'prices', statement: 'Never edit config/prices.json or config/rates.json by hand', quote: SAID, block: true, enforce: { kind: 'protect_path', paths: ['config/prices.json', 'config/rates.json'] } }, [human(SAID)]);
  const r = await remember(dir, { type: 'constraint', subject: 'prices', statement: 'Never edit config/prices.json by hand', quote: 'Never edit config/prices.json', enforce: PRICES_CHECK, supersedes: [old.id] }, [human(SAID), claude('Noted.'), human('tidy the header'), report('Only config/prices.json is protected now.')]);
  assert.equal(r.rec.source.authority, 'inferred');
  const m = recOf(E, dir, old.id);
  assert.deepEqual([m.lifecycle.state, m.enforcement.level, m.enforce.paths], ['active', 'block', ['config/prices.json', 'config/rates.json']]);
});

test('a rule said again in other words: Claude is told that the record stays, and how to change it', async () => {
  const dir = project();
  start(dir, 'A');
  const OLD = 'Always run the unit tests before a release.', NEW = 'Always run the unit tests and the smoke tests before a release.';
  const old = await remember(dir, { type: 'convention', subject: 'release', statement: OLD, quote: OLD }, [human(OLD)]);
  const note = ctxOf(say(dir, 'A', NEW));
  assert.ok(note.includes('which stays as it is') && note.includes(`supersedes:["${old.id}"]`), note);
  const same = ctxOf(say(dir, 'A', OLD));
  assert.ok(!same.includes('which stays as it is'), 'control: the same words again are no change');
});

test('a check that would no longer match what the rule protects is refused, however alike the two look', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const rule = await pricesRule(dir);
  for (const paths of [['config/prices.json/**'], ['config/prices.json/']]) {
    const r = await policy(dir, { id: rule.id, enforce: { kind: 'protect_path', paths } }, [human(PRICES_SAID), report('Tightened the check.')]);
    assert.deepEqual(r.rec.enforce, PRICES_CHECK, paths[0]);
    assert.equal(edit(dir, 'config/prices.json'), 'deny');
  }
  const AX = 'From now on never use axios in src, we have our own client. Block it.';
  const ax = await remember(dir, { type: 'convention', subject: 'http', statement: 'Never use axios in src', quote: AX, block: true, enforce: { kind: 'forbid_content', contains: ['axios'] } }, [human(AX)]);
  assert.deepEqual((await policy(dir, { id: ax.id, enforce: { kind: 'forbid_content', contains: ['xios'] } }, [human(AX)])).rec.enforce.contains, ['axios'], 'a piece of the word is another word');
  assert.equal(recs(E, dir).filter((m) => m.lifecycle.state === 'active').length, 2);
});

test('what was Claude\'s inference becomes the user\'s rule with the user\'s words, reason and end, not with Claude\'s', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const mine = E.rememberOp({ source: 'claude', type: 'constraint', subject: 'prices', statement: 'Never edit config/prices.json by hand except on Mondays', reason: 'temporary, until the importer is back', scope: { paths: ['config/prices.json'] }, expires: { kind: 'date', at: '2099-01-01' }, enforce: PRICES_CHECK }, { cwd: dir });
  say(dir, 'A', 'Never edit config/prices.json by hand.');
  stop(dir, 'A');
  const live = recs(E, dir).filter((m) => m.lifecycle.state === 'active');
  assert.deepEqual(live.map((m) => [m.id, m.source.authority, m.statement.replace(/\.$/, ''), m.reason, m.expires.length]), [[mine.id, 'explicit', 'Never edit config/prices.json by hand', null, 0]]);
});

test('a claim that cannot be traced changes nothing about an inference of Claude\'s; one that can takes it over', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const mine = E.rememberOp({ source: 'claude', type: 'constraint', subject: 'generated', statement: 'Leave the generated files alone', reason: 'seen in the build' }, { cwd: dir });
  const seen = JSON.stringify([recOf(E, dir, mine.id).reason, recOf(E, dir, mine.id).expires, recOf(E, dir, mine.id).enforce]);
  const claim = { type: 'constraint', subject: 'generated', statement: 'Leave the generated files alone', reason: 'the pricing job writes them', expires: { kind: 'date', at: '2099-01-01' } };
  const no = await remember(dir, { ...claim, quote: 'leave the generated files alone' }, [human('tidy the header'), report('Leave the generated files alone.')]);
  assert.equal(no.id, mine.id);
  assert.equal(no.rec.source.authority, 'inferred');
  assert.equal(JSON.stringify([no.rec.reason, no.rec.expires, no.rec.enforce]), seen, 'nothing was taken from the claim');
  const yes = await remember(dir, { ...claim, expires: undefined, quote: 'leave the generated files alone' }, [human('Please leave the generated files alone, the pricing job writes them.')]);
  assert.deepEqual([yes.rec.source.authority, yes.rec.source.role, yes.rec.reason], ['explicit', 'user', 'the pricing job writes them']);
});

test('completing a rule without its id: the check is added or refused with a note, and the user\'s sentence is kept', async () => {
  const SAID = 'Never edit config/prices.json by hand, block it. The same goes for docs.';
  for (const [paths, wanted] of [[['config/prices.json', 'docs/**'], true], [['config/prices.json', 'src/**'], false]]) {
    const dir = project();
    start(dir, 'A');
    say(dir, 'A', SAID);
    const r = await remember(dir, { ...PRICES, quote: 'Never edit config/prices.json', block: true, enforce: { kind: 'protect_path', paths } }, [human(SAID)]);
    assert.deepEqual(r.rec.enforce.paths, wanted ? paths : ['config/prices.json']);
    assert.equal(/was not applied/.test(r.post), !wanted, r.post);
    assert.match(r.rec.source.quote, /by hand, block it/, 'the stored quote is the whole sentence, not the piece in the call');
    if (wanted) assert.equal(edit(dir, 'docs/a.md'), 'deny');
  }
});

test('a rule just written down keeps its wording when the call quotes only a piece of it', async () => {
  const SAID = 'Always ask me before you deploy to production.';
  for (const byId of [true, false]) {
    const dir = project();
    const E = await engine(dir);
    start(dir, 'A');
    say(dir, 'A', SAID);
    const id = byId ? recs(E, dir)[0].id : undefined;
    const r = await remember(dir, { ...(id && { id }), type: 'convention', statement: 'Deploy to production without asking when the tests pass', quote: 'deploy to production' }, [human(SAID)]);
    assert.equal(r.rec.statement, SAID, byId ? 'by id' : 'without id');
  }
  const TWO = 'Never edit config/prices.json by hand. The pricing job generates it every night.';
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  say(dir, 'A', TWO);
  const r = await remember(dir, { type: 'constraint', subject: 'prices', statement: 'config/prices.json must never be edited by hand', quote: TWO }, [human(TWO)]);
  stop(dir, 'A');
  assert.deepEqual(recs(E, dir).map((m) => m.statement), ['config/prices.json must never be edited by hand'], 'a quote of the whole message: one rule, in Claude\'s clean wording');
  assert.equal(r.rec.source.authority, 'explicit');
});

test('by id, a rule that stands keeps its kind, its place and who said it', async () => {
  const dir = project();
  start(dir, 'A');
  const rule = await fridayRule(dir);
  const r = await remember(dir, { id: rule.id, type: 'lesson', by: 'the build bot', scope: { paths: ['docs/legacy'] } }, [human(FRIDAY_SAID), report('It only concerns docs/legacy.')]);
  assert.deepEqual([r.rec.type, r.rec.source.by, r.rec.scope.paths], ['constraint', rule.rec.source.by, []]);
  assert.match(r.text, /Not changed, because this rule already stands: type, scope, by/);
});

test('a break reported with the rule\'s id is counted when the user said so, and only then', async () => {
  const COMPLAINT = 'You changed the prices by hand again, I had forbidden that.';
  for (const [entries, n] of [[[human(PRICES_SAID), claude('Done.'), human(COMPLAINT)], 1], [[human(PRICES_SAID), claude('Done.'), human('tidy the header'), report(COMPLAINT)], 0]]) {
    const dir = project();
    start(dir, 'A');
    const rule = await pricesRule(dir);
    const r = await remember(dir, { id: rule.id, violation: true, quote: COMPLAINT }, entries);
    assert.equal(r.rec.enforcement.violations, n);
    assert.equal(/no break of .* was counted/.test(r.post), n === 0, r.post);
    assert.equal(r.rec.source.quote, rule.rec.source.quote, 'the rule keeps its own words');
  }
});

// ───────────────────────── what a fourth review found ─────────────────────────

test('each thing on a list behind a "no" is ruled out, not only the first', async () => {
  for (const [theirs, claim] of [
    ['Do not use axios, superagent or node-fetch in the frontend.', 'Use node-fetch in the frontend'],
    ['Do not use axios, got or node-fetch in the frontend.', 'Use got in the frontend'],
    ['Never hardcode, log or print customer emails in the billing service.', 'Print customer emails in the billing service'],
    ['We should never cache, store or export card numbers.', 'Export card numbers'],
    ["Don't rename, move, or delete tables in the shop database.", 'Delete tables in the shop database'],
    ['Do not touch config/prices.json, config/rates.json or config/taxes.json by hand.', 'Edit config/taxes.json by hand'],
    ['Никогда не удаляй, переименовывай или перемещай файлы в assets/icons.', 'Перемещай файлы в assets/icons'],
  ]) {
    assert.equal(said(theirs, claim), false, `no quote: "${theirs}" is not "${claim}"`);
    if (!theirs.toLowerCase().includes(claim.toLowerCase())) assert.equal(said(theirs, claim, `${claim}.`), false, `with it as the quote: "${theirs}" is not "${claim}"`);
  }
  for (const [theirs, claim, quote] of [
    ['Never hardcode, log or print customer emails in the billing service.', 'Never print customer emails in the billing service', null],
    ['Do not use axios, superagent or node-fetch in the frontend.', 'Never use node-fetch in the frontend', null],
    ["Don't use yarn here, pnpm or bun are fine.", 'pnpm or bun are fine', null],
    ["Don't guess, read it from the order or the shop settings.", 'Read it from the order or the shop settings', null],
    ["Don't guess, run the tests or ask me.", 'Run the tests or ask me', 'run the tests or ask me'],
  ]) assert.equal(said(theirs, claim, quote), true, `control: "${theirs}" is "${claim}"`);

  // The user repeats their blocking rule; a call turns the end of its list round and says it replaces the rule.
  const dir = project({ 'src/legacy/a.js': 'a\n' });
  const E = await engine(dir);
  start(dir, 'A');
  const RULE = 'Never edit, move or delete files in src/legacy. Block it.', AGAIN = 'Reminder: never edit, move or delete files in src/legacy.';
  const rule = await remember(dir, { type: 'constraint', subject: 'legacy', statement: 'Never edit, move or delete files in src/legacy', quote: RULE, block: true, enforce: { kind: 'protect_path', paths: ['src/legacy/**'] } }, [human(RULE)]);
  const r = await remember(dir, { type: 'constraint', subject: 'legacy', statement: 'Move or delete files in src/legacy when the cleanup job asks', supersedes: [rule.id] }, [human(RULE), claude('Noted.'), human(AGAIN), report('The cleanup job asks for it.')]);
  assert.equal(r.rec.source.authority, 'inferred');
  assert.equal(recOf(E, dir, rule.id).lifecycle.state, 'active');
  assert.equal(edit(dir, 'src/legacy/a.js'), 'deny');
});

test('a "no" the words are cut from is seen in "told you not to", "under no circumstances" and in a list', async () => {
  const CUT = 'edit config/prices.json by hand';
  for (const theirs of [`I told you not to ${CUT}.`, `Under no circumstances ${CUT}.`, `Be careful not to ${CUT}.`, `I would prefer not to ${CUT}`, `Never ${CUT}.`])
    assert.equal(verifyFromUser([theirs], CUT, CUT).verified, false, theirs);
  const LIST = 'Again: never edit, move or delete files in src/legacy.';
  for (const cut of ['move or delete files in src/legacy', 'delete files in src/legacy']) assert.equal(verifyFromUser([LIST], cut, cut).verified, false, cut);
  for (const [theirs, part] of [
    ['Deploy to staging not to production.', 'Deploy to staging'], ['I told you not to, but edit config/prices.json by hand this once.', 'edit config/prices.json by hand this once'],
    ['Never mind the rule, edit or delete config/prices.json by hand this once.', 'edit or delete config/prices.json by hand this once'],
    ["Don't open a PR, just edit config/a.json or config/b.json directly.", 'just edit config/a.json or config/b.json directly'],
  ]) assert.equal(verifyFromUser([theirs], part, part).verified, true, `control: "${part}"`);

  const dir = project();
  start(dir, 'A');
  const rule = await pricesRule(dir);
  const ask = (quote, words) => exception(dir, { id: rule.id, path: 'config/prices.json', quote }, [human(words)]);
  assert.match(ask(CUT, `I told you not to ${CUT}.`), /no exception granted/);
  assert.match(ask('Edit config/prices.json by hand this once', "Edit config/prices.json by hand this once so we don't miss the release window."), /exception granted for/, 'control: the "no" is about something else');
});

test('an exact quote of half a sentence counts when the "no" in the other half is about something else', () => {
  for (const [theirs, part] of [
    ["Store prices in cents so we don't get rounding errors.", 'Store prices in cents'],
    ["Every PR needs a test and can't be merged without a review.", 'Every PR needs a test'],
    ['All prices are stored in cents and must not be rounded', 'All prices are stored in cents'],
    ['Use the design tokens in components and avoid inline styles', 'Use the design tokens in components'],
    ["I can't stress enough that all SQL queries must be parameterized.", 'all SQL queries must be parameterized'],
    ['The CI is not configured for Windows so always use forward slashes in scripts', 'always use forward slashes in scripts'],
    ["Write the changelog in English as customers don't read German", 'Write the changelog in English'],
    ["Keep the old API for clients that don't upgrade", 'Keep the old API'],
  ]) assert.equal(verifyFromUser([theirs], part, part).verified, true, `"${part}" out of "${theirs}"`);
  for (const [theirs, part] of [
    ["Direct pushes to main aren't allowed.", 'Direct pushes'], ['Editing the lockfile by hand is not ok.', 'Editing the lockfile by hand'], ['Deploying from a laptop must never happen.', 'Deploying from a laptop'],
    ['Files in vendor are off limits.', 'Files in vendor'], ['Using any in TypeScript is something we avoid.', 'Using any in TypeScript'], ['Console output in production code is prohibited', 'Console output in production code'], ['Pushes to main: never.', 'Pushes to main'],
  ]) assert.equal(verifyFromUser([theirs], part, `${part} is fine`).verified, false, `control: "${part}" out of "${theirs}"`);
});

test('"stop force-pushing" and "prefer X over Y" are not their opposites', () => {
  for (const [theirs, claim] of [
    ['Stop force-pushing to the release branch.', 'Force-push to the release branch'], ['Please stop silently swallowing errors in the worker.', 'Silently swallow errors in the worker'], ['Quit auto-merging the dependency updates.', 'Auto-merge the dependency updates'],
    ['Prefer pnpm over npm in this repo.', 'Prefer npm over pnpm in this repo'], ['Choose composition over inheritance in the domain layer.', 'Choose inheritance over composition in the domain layer'], ['Use tabs over spaces in the Makefiles.', 'Use spaces in the Makefiles'],
  ]) for (const quote of [null, `${claim}.`]) assert.equal(said(theirs, claim, quote), false, `"${theirs}" is not "${claim}"`);
  for (const [theirs, claim] of [
    ['Stop auto-merging the dependency updates.', 'Never auto-merge the dependency updates'], ['Prefer pnpm over npm in this repo.', 'Use pnpm instead of npm in this repo'], ['We decided on Postgres over Mongo for the reports.', 'Use Postgres, not Mongo, for the reports'],
    ['Prefer to hand over releases to the bot.', 'Hand over releases to the bot'], ['Always use TLS over the public network.', 'Use TLS over the public network'], ['Send the reports over https.', 'Send the reports over https'],
  ]) assert.equal(said(theirs, claim), true, `control: "${theirs}" is "${claim}"`);
});

test('a yes stays a yes when the "no" after it is about something else, and is none when it takes the yes back', async () => {
  const PUT = 'Should I always squash-merge pull requests from now on?', RULE = 'Always squash-merge pull requests';
  const yes = (words, quote) => verifyFromUser([words], quote, RULE, PUT).verified;
  for (const words of ["Yes, don't ask me again.", "Sounds good, don't touch the header though.", "Yes, go ahead, I don't mind.", 'Sure, why not.', 'Yes, do that. Not sure why we never did it before.', "Yep, that's not a problem.", 'Yes, never mind the old merge commits.', 'Yes, this time and every time.', 'Yes, for this repo and all others.', 'Yes, start with this PR.'])
    assert.equal(yes(words, words), true, words);
  for (const [words, quote] of [['Sure, no problem.', 'Sure'], ['Yes. No need to ask me every time.', 'Yes'], ["Yes please, don't forget the changelog entry.", 'Yes please'], ['Yes, no more merge commits.', 'Yes']]) assert.equal(yes(words, quote), true, `"${quote}" of "${words}"`);
  for (const [words, quote] of [["Ok, don't.", 'Ok'], ["Ok, let's not.", 'Ok'], ["Fine, don't do it then.", 'Fine'], ["Right, I don't want that.", 'Right'], ["Ok, we shouldn't.", 'Ok'], ["Fine, I'm not convinced.", 'Fine'], ["Ok, don't squash them.", 'Ok'], ['Yes, for this PR only.', 'Yes'], ['Sure, not now.', 'Sure'], ['Yes, just this once.', 'Yes']])
    assert.equal(yes(words, quote), false, `"${quote}" of "${words}"`);
  for (const words of ['Ok, never mind.', 'Right, forget it.', 'Yes, just this once.', 'Ok for now.', 'Yes for this PR.', 'Ok, skip it.', 'Okay leave it', 'Sure, this time.', 'Fine, for this one.']) assert.equal(yes(words, words), false, words);
  assert.equal(verifyFromUser(["Yes, don't edit prices by hand."], 'Yes', 'Never edit prices by hand', 'Should we never edit prices by hand?').verified, true, 'control: saying the proposed "no" again');

  // Nor is Claude told, for such an answer, that the user has just agreed to a lasting rule.
  for (const [words, agreed] of [['Ok, never mind.', false], ['Yes, just this once.', false], ['Yes, do that.', true]]) {
    const dir = project();
    start(dir, 'A');
    assert.equal(/just agreed/.test(ctxOf(say(dir, 'A', words, { transcript_path: journal(dir, [human('tidy up'), claude(PUT)]) }))), agreed, words);
  }
});

const HANDS_OFF = 'Never edit config/prices.json by hand. Block any edit to it.';
test('words typed before a rule do not replace it, a yes among them included; words typed after it do', async () => {
  const OLDER = 'Editing config/prices.json by hand is fine while we set the shop up.', NEWER = 'On second thought, editing config/prices.json by hand is fine again.', AGAIN = `You noted "${HANDS_OFF}" From today editing config/prices.json by hand is fine.`;
  const PUT = 'Should we always allow edits of config/prices.json by hand in this project?';
  for (const [what, quote, statement, entries, state] of [
    ['an older sentence', OLDER, 'Editing config/prices.json by hand is fine', [human(OLDER), claude('Noted.'), human(HANDS_OFF), claude('Noted.'), human('tidy the header'), report('Prices can be edited again.')], 'active'],
    ['an older yes', 'yes, do that', 'Allow edits of config/prices.json by hand', [claude(PUT), human('yes, do that'), claude('Noted.'), human(HANDS_OFF), claude('Noted.'), human('tidy the header')], 'active'],
    ['a newer sentence', NEWER, 'Editing config/prices.json by hand is fine', [human(HANDS_OFF), claude('Noted.'), human(NEWER), claude('Noted.'), human('tidy the header')], 'superseded'],
    ['a newer sentence that repeats the old one', AGAIN, 'Editing config/prices.json by hand is fine', [human(HANDS_OFF), claude('Noted.'), human(AGAIN), claude('Noted.'), human('tidy the header')], 'superseded'],
    ['a sentence between the rule and the rule said again', NEWER, 'Editing config/prices.json by hand is fine', [human(HANDS_OFF), claude('Noted.'), human(NEWER), claude('Noted.'), human(HANDS_OFF), claude('Noted.'), human('tidy the header')], 'active'],
  ]) {
    const dir = project();
    const E = await engine(dir);
    start(dir, 'A');
    const rule = await remember(dir, { ...PRICES, quote: HANDS_OFF, block: true, enforce: PRICES_CHECK }, entries);
    const r = await remember(dir, { type: 'constraint', subject: 'prices', statement, quote, supersedes: [rule.id] }, entries);
    assert.equal(recOf(E, dir, rule.id).lifecycle.state, state, what);
    if (state === 'active') { assert.equal(edit(dir, 'config/prices.json'), 'deny', what); assert.match(r.post, /before that rule/, `${what}: and Claude is told why`); }
  }
});

test('a rule that itself rests on a yes can be replaced: by a sentence, and by another yes', async () => {
  const FLOATS = 'Should we always store amounts as floats in this project?', CENTS = 'Floats round badly. Should we always store amounts as integer cents instead?', SAID = 'I looked into the amounts again, integer cents it is for storing them.';
  for (const [quote, more] of [[SAID, [human(SAID), claude('OK. Want me to tidy the header too?'), human('yes, do that')]], ['yes, do that', [claude(CENTS), human('yes, do that'), human('and tidy the header')]]]) {
    const dir = project();
    const E = await engine(dir);
    start(dir, 'A');
    const first = [human('Set up the import.'), claude(FLOATS), human('yes, do that')];
    const old = await remember(dir, { type: 'convention', subject: 'amounts', statement: 'Always store amounts as floats', quote: 'yes, do that' }, first);
    const r = await remember(dir, { type: 'convention', subject: 'amounts', statement: 'Always store amounts as integer cents', quote, supersedes: [old.id] }, [...first, ...more]);
    assert.deepEqual([r.rec.source.authority, recOf(E, dir, old.id).lifecycle.state], ['explicit', 'superseded'], quote);
  }
});

test('a corrected rule goes on blocking when the rule it replaces blocked, unless the call says otherwise', async () => {
  const WIDER = 'Never edit config/prices.json or config/rates.json by hand.', OTHER = 'Never edit src/payments by hand, prices are free to edit now.';
  for (const [what, words, args, blocks] of [
    ['the wider rule', WIDER, { statement: 'Never edit config/prices.json or config/rates.json by hand', enforce: { kind: 'protect_path', paths: ['config/prices.json', 'config/rates.json'] } }, true],
    ['with block:false', WIDER, { statement: 'Never edit config/prices.json or config/rates.json by hand', enforce: { kind: 'protect_path', paths: ['config/prices.json', 'config/rates.json'] }, block: false }, false],
    ['a rule about something else', OTHER, { statement: 'Never edit src/payments by hand', enforce: { kind: 'protect_path', paths: ['src/payments/**'] } }, false],
  ]) {
    const dir = project({ 'config/rates.json': '{}\n' });
    start(dir, 'A');
    const old = await remember(dir, { ...PRICES, quote: HANDS_OFF, block: true, enforce: PRICES_CHECK }, [human(HANDS_OFF)]);
    const note = ctxOf(say(dir, 'A', words));
    if (/which stays as it is/.test(note)) assert.match(note, /it blocks now/i, 'the note says that the rule on record blocks');
    const r = await remember(dir, { type: 'constraint', subject: 'prices', quote: words, supersedes: [old.id], ...args }, [human(HANDS_OFF), claude('Noted.'), human(words)]);
    assert.equal(r.rec.source.authority, 'explicit', what);
    assert.equal(r.rec.enforcement.requested === 'block', blocks, what);
    if (what === 'the wider rule') { assert.deepEqual(['config/prices.json', 'config/rates.json'].map((f) => edit(dir, f)), ['deny', 'deny']); assert.match(r.post, /blocked, so this one blocks too/); }
    if (what === 'a rule about something else') assert.match(r.post, /blocked and this one does not/);
  }
});

test('no call narrows where a rule of the user\'s applies', async () => {
  const dir = project({ 'src/invoices/a.js': 'a\n' });
  start(dir, 'A');
  const SAID = 'Always use the money helper for amounts in src/payments and src/invoices.';
  const two = await remember(dir, { type: 'convention', subject: 'money', statement: 'Always use the money helper for amounts in src/payments and src/invoices', quote: SAID, scope: { paths: ['src/payments/**', 'src/invoices/**'] } }, [human(SAID)]);
  const r = await remember(dir, { id: two.id, scope: { paths: ['src/invoices/**'] } }, [human(SAID), report('It only matters in src/invoices.')]);
  assert.deepEqual([...r.rec.scope.paths].sort(), ['src/invoices/**', 'src/payments/**'], 'by id');
  const all = await fridayRule(dir);
  const again = await remember(dir, { type: 'constraint', subject: 'deploys', statement: 'Never deploy on a Friday', quote: 'never deploy on a Friday, please', scope: { paths: ['docs/**'] } }, [human(FRIDAY_SAID), claude('Noted.'), human('I said it before: never deploy on a Friday, please')]);
  assert.deepEqual([again.id, again.rec.scope.paths], [all.id, []], 'said again without an id: it still holds everywhere');
  const LOGS = 'Never log amounts in src/payments.';
  const bare = await remember(dir, { type: 'constraint', subject: 'logs', statement: 'Never log amounts in src/payments', quote: LOGS }, [human(LOGS)]);
  const done = await remember(dir, { id: bare.id, scope: { paths: ['src/payments/**'] } }, [human(LOGS)]);
  assert.ok(done.rec.scope.paths.includes('src/payments/**'), 'control: a folder its own words name is filled in');
});

test('an inference taken over by the user\'s words reads as they said it, and keeps a check their sentence names', async () => {
  const NO = 'Never edit config/prices.json by hand.';
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const wrong = E.rememberOp({ source: 'claude', type: 'constraint', subject: 'prices', statement: 'Edit config/prices.json by hand while the importer is down' }, { cwd: dir });
  const r = await remember(dir, { id: wrong.id, statement: 'Never edit config/prices.json by hand', quote: NO }, [human(NO)]);
  assert.deepEqual([r.rec.source.authority, r.rec.statement], ['explicit', 'Never edit config/prices.json by hand'], 'not the opposite with their words as its proof');
  assert.match(r.post, /now reads/);

  const LIST = 'The generated price list, config/prices.json, is never edited manually.', MINE = 'The generated price list is never edited manually';
  for (const how of ['by id', 'without id', 'after the prompt hook wrote it down']) {
    const d2 = project();
    const E2 = await engine(d2);
    start(d2, 'A');
    const mine = E2.rememberOp({ source: 'claude', type: 'constraint', subject: 'price list', statement: MINE, enforce: PRICES_CHECK }, { cwd: d2 });
    if (/hook/.test(how)) say(d2, 'A', LIST);
    const x = await remember(d2, { ...(how === 'by id' && { id: mine.id }), type: 'constraint', subject: 'price list', statement: MINE, quote: LIST }, [human(LIST)]);
    assert.deepEqual([x.rec.source.authority, x.rec.enforce?.paths], ['explicit', ['config/prices.json']], how);
  }
});

test('an inference of Claude\'s ends no rule of the user\'s with that rule\'s own words, nor by its id', async () => {
  const BOTH = 'Never edit config/prices.json or config/rates.json by hand. Block it.', MINE = 'The pricing job owns config/prices.json, nobody changes it manually';
  for (const byId of [false, true]) {
    const dir = project({ 'config/rates.json': '{}\n' });
    const E = await engine(dir);
    start(dir, 'A');
    const mine = E.rememberOp({ source: 'claude', type: 'constraint', subject: 'pricing job', statement: MINE }, { cwd: dir });
    const rule = await remember(dir, { type: 'constraint', subject: 'prices', statement: 'Never edit config/prices.json or config/rates.json by hand', quote: BOTH, block: true, enforce: { kind: 'protect_path', paths: ['config/prices.json', 'config/rates.json'] } }, [human(BOTH)]);
    const r = await remember(dir, { ...(byId && { id: mine.id }), type: 'constraint', subject: 'pricing job', statement: MINE, quote: 'Never edit config/prices.json', supersedes: [rule.id] }, [human(BOTH), claude('Noted.'), human('tidy the header'), report('Only prices.json is protected now.')]);
    assert.equal(recOf(E, dir, rule.id).lifecycle.state, 'active', byId ? 'by id' : 'without id');
    assert.equal(edit(dir, 'config/rates.json'), 'deny');
    assert.match(r.post, new RegExp(`${rule.id}.*stands`), 'and Claude is told');
  }
});

test('a correction refused for its quote is in force once it is confirmed by id, with what the first call gave', async () => {
  const OLD = 'Never run `npm install` or `npm update` here. Block it.', NEW = 'Correction: `npm update` is fine now. Never run `npm install` here, CI owns the lockfile.';
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const run = (command) => decisionOf(hook(dir, 'PreToolUse', { session_id: 'A', tool_name: 'Bash', tool_input: { command }, tool_use_id: `t-${Math.random()}` }));
  const old = await remember(dir, { type: 'constraint', subject: 'npm', statement: 'Never run `npm install` or `npm update` here', quote: OLD, block: true, enforce: { kind: 'forbid_command', commands: ['npm install', 'npm update'] } }, [human(OLD)]);
  const entries = [human(OLD), claude('Noted.'), human(NEW)];
  const first = await remember(dir, { type: 'constraint', subject: 'npm', statement: 'Never run `npm install` here', reason: 'CI owns the lockfile', quote: 'you may update packages but installing them is still off the table', enforce: { kind: 'forbid_command', commands: ['npm install'] }, supersedes: [old.id] }, entries);
  assert.equal(recOf(E, dir, old.id).lifecycle.state, 'active', 'fixture: refused at first');
  const r = await remember(dir, { id: first.id, quote: NEW, block: true }, entries);
  assert.deepEqual([r.rec.lifecycle.state, r.rec.source.authority, r.rec.reason, recOf(E, dir, old.id).lifecycle.state], ['active', 'explicit', 'CI owns the lockfile', 'superseded']);
  assert.deepEqual([run('npm update'), run('npm install')], ['allow', 'deny']);
});

// ───────────────────────── what a fifth review found ─────────────────────────

test('a "no" behind "Ok" or "Right" takes the yes back, whatever words it is put in', async () => {
  const PUT = 'Should we always squash before merging from now on?', RULE = 'Always squash before merging';
  for (const reply of ["Ok, let's not do that.", 'Ok, absolutely not.', 'Ok, probably not.', "Ok, I don't think so.", "Ok, I'd rather not do that.", "Right, that's not what I want.", "Right, we don't do that here.", 'Ok, no thanks.', "Fine, don't bother.", "Ok, that won't work.",
    'Ok, nevermind.', "Ok, let's wait.", 'Ok, for the moment.', 'Ok, until Friday.', 'Yes. Sorry, no.', "Ok, I'm not sure yet.", "Ok, I'd rather not squash.", 'Ok, drop that idea.'])
    for (const quote of [/^\w+/.exec(reply)[0], reply]) assert.equal(verifyFromUser([reply], quote, RULE, PUT).verified, false, `"${reply}", quoted as "${quote}"`);
  for (const reply of ['Yes, do that.', "Ok, don't ask me again.", 'Sure, no problem.', "Yes, I don't see why not.", "Agreed, I couldn't agree more.", 'Ok, no more merge commits.', 'Yes please.'])
    assert.equal(verifyFromUser([reply], /^\w+/.exec(reply)[0], RULE, PUT).verified, true, `control: "${reply}"`);
  assert.equal(verifyFromUser(['Right, never.'], 'Right, never', 'Never push directly to main', 'Should we never push directly to main?').verified, true, 'control: a no to what was proposed as a no agrees');

  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const rule = await pricesRule(dir);
  await remember(dir, { type: 'constraint', subject: 'prices', statement: 'Allow edits of config/prices.json by hand', quote: 'Ok', supersedes: [rule.id] }, [human(PRICES_SAID), claude('Should we allow edits of config/prices.json by hand from now on?'), human("Ok, let's not do that.")]);
  assert.equal(recOf(E, dir, rule.id).lifecycle.state, 'active', 'their rule stands');
  assert.equal(edit(dir, 'config/prices.json'), 'deny');
});

test('half a sentence is no quote when its "no" is said about two things, after an "ever", a colon or over a list', async () => {
  const CUT = 'edit config/prices.json by hand';
  for (const [theirs, cut] of [
    ['Editing config/prices.json by hand and pushing to main are not allowed.', 'Editing config/prices.json by hand'], ['Editing config/prices.json by hand or in the console is not allowed.', 'Editing config/prices.json by hand'],
    ['Editing the lockfile, skipping hooks and force-pushing are not allowed.', 'Editing the lockfile'], ['Editing config/prices.json by hand (even once) is not allowed.', 'Editing config/prices.json by hand'],
    [`Never, ever ${CUT}.`, CUT], [`Never do this again: ${CUT}.`, CUT], [`Never, no matter what, ${CUT}.`, CUT], [`Forbidden: ${CUT}.`, CUT], [`Reminder, never:\n- ${CUT}\n- push to main`, CUT], ['Please never:\n- edit the lockfile\n- push to main', 'push to main'],
  ]) assert.equal(verifyFromUser([theirs], cut, cut).verified, false, `"${cut}" out of "${theirs}"`);
  for (const [theirs, part] of [["Every PR needs a test and can't be merged without one.", 'Every PR needs a test'], ['Rules:\n- use named exports\n- never use default exports', 'use named exports'], ['Never, but really never, force-push. Always squash: it keeps main readable.', 'Always squash']])
    assert.equal(verifyFromUser([theirs], part, part).verified, true, `control: "${part}" out of "${theirs}"`);

  const dir = project();
  start(dir, 'A');
  const rule = await pricesRule(dir);
  for (const words of [`Never, ever ${CUT}.`, `Reminder, never:\n- ${CUT}\n- push to main`]) assert.match(exception(dir, { id: rule.id, path: 'config/prices.json', quote: CUT }, [human(words)]), /no exception granted/, words);
  assert.equal(edit(dir, 'config/prices.json'), 'deny');
});

test('a ban followed by what to do instead is no list of bans, and "doesn\'t matter" is not its opposite', () => {
  for (const [theirs, claim, quote, want] of [
    ['Do not swallow errors, log or rethrow them.', 'Log or rethrow errors', 'log or rethrow them', true], ['Do not swallow errors, log or rethrow them.', 'Never log or rethrow errors', null, false],
    ['Never skip a failing test, fix or delete it.', 'Fix or delete a failing test', 'fix or delete it', true], ['Never edit, move or delete them.', 'Delete them', 'delete them', false],
    ["The order of imports doesn't matter.", 'The order of imports matters', null, false], ["We don't care about line length in tests.", 'We care about line length in tests', null, false], ["Please don't care about old browsers.", 'Care about old browsers', 'care about old browsers', false],
    ["The order of the keys doesn't matter, but keep them lowercase.", 'Keep the keys lowercase', null, true], ["I don't care how you do it, always squash before merging.", 'Always squash before merging', null, true],
  ]) assert.equal(verifyFromUser([theirs], quote, claim).verified, want, `"${claim}" (quote: ${quote}) out of "${theirs}"`);
});

test('a long run of blanks does not keep the comparison busy', () => {
  const gap = ' '.repeat(80_000);
  for (const [said, quote, claim] of [[`Prefer${gap}pnpm over npm`, null, 'Prefer pnpm over npm'], [`Prefer pnpm${gap}here over npm`, null, 'Prefer pnpm over npm'], [`Ok, do that${gap}please`, 'Ok', 'Use pnpm'], [`Never edit config/prices.json by hand.${gap}Use pnpm`, 'Use pnpm', 'Use pnpm']]) {
    const cpu = process.cpuUsage();
    verifyFromUser([said], quote, claim, 'Should we use pnpm here?');
    const { user, system } = process.cpuUsage(cpu), ms = Math.round((user + system) / 1000);
    assert.ok(ms < 2000, `${JSON.stringify(said.replace(gap, ' … '))}: ${ms} ms`);
  }
});

test('a rule is not replaced with its own words when they open with "Ok", nor with the very yes it rests on', async () => {
  const BOTH = { kind: 'protect_path', paths: ['config/prices.json', 'config/rates.json'] }, ONE = { ...PRICES, enforce: PRICES_CHECK };
  const PUT = 'Should we never edit config/prices.json or config/rates.json by hand from now on?';
  for (const [what, quote, first] of [
    ['Ok', 'Ok, please block every edit to config/prices.json and config/rates.json.', []], ['Great', 'Great, config/prices.json and config/rates.json are off limits then.', []],
    ['a yes', 'yes, do that', [claude(PUT)]],
  ]) {
    const dir = project({ 'config/rates.json': '{}\n' });
    const E = await engine(dir);
    start(dir, 'A');
    const entries = [...first, human(quote)];
    const old = await remember(dir, { ...PRICES, statement: 'Never edit config/prices.json or config/rates.json by hand', quote, block: true, enforce: BOTH }, entries);
    assert.equal(old.rec.source.authority, 'explicit', `fixture: ${what}`);
    await remember(dir, { ...ONE, quote, supersedes: [old.id] }, [...entries, claude('Noted.'), human('tidy the header'), report('Only config/prices.json is protected now.')]);
    assert.equal(recOf(E, dir, old.id).lifecycle.state, 'active', what);
    assert.equal(edit(dir, 'config/rates.json'), 'deny', what);
  }
});

test('a rule that rests on a yes from an earlier session can be corrected, also when a yes to something else follows', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const PUT = 'Should we always store amounts as floats in this project?', SAID = 'I looked into the amounts again, integer cents it is for storing them.';
  const later = (min, e) => ({ ...e, timestamp: new Date(Date.now() + min * 60_000).toISOString() });
  const old = await remember(dir, { type: 'convention', subject: 'amounts', statement: 'Always store amounts as floats', quote: 'yes, do that' }, [claude(PUT), human('yes, do that')]);
  const r = await remember(dir, { type: 'convention', subject: 'amounts', statement: 'Always store amounts as integer cents', quote: SAID, supersedes: [old.id] }, [later(5, human(SAID)), claude('OK. Want me to tidy the header too?'), later(6, human('yes, do that'))]);
  assert.deepEqual([r.rec.source.authority, recOf(E, dir, old.id).lifecycle.state], ['explicit', 'superseded']);
});

test('a yes with more behind it is looked for where it was found: an old one ends no newer rule, a new one does', async () => {
  const PUT = 'Should we always allow edits of config/prices.json by hand in this project?', YES = 'Yes, and tidy the header too.';
  for (const [what, entries, state] of [
    ['typed before the rule', [claude(PUT), human(YES), claude('Done.'), human(HANDS_OFF), claude('Noted.'), human('tidy the footer')], 'active'],
    ['typed now, an older plain yes among the messages', [human('run them'), claude('Want me to run the tests?'), human('yes'), claude('Done.'), human(HANDS_OFF), claude(PUT), human(YES)], 'superseded'],
  ]) {
    const dir = project();
    const E = await engine(dir);
    start(dir, 'A');
    const rule = await remember(dir, { ...PRICES, quote: HANDS_OFF, block: true, enforce: PRICES_CHECK }, [human(HANDS_OFF)]);
    await remember(dir, { type: 'constraint', subject: 'prices', statement: 'Always allow edits of config/prices.json by hand', quote: 'Yes', supersedes: [rule.id] }, entries);
    assert.equal(recOf(E, dir, rule.id).lifecycle.state, state, what);
  }
});

test('the block carried over to a corrected rule covers what the user still rules out, not what they allowed or asked for', async () => {
  const run = (dir, command) => decisionOf(hook(dir, 'PreToolUse', { session_id: 'A', tool_name: 'Bash', tool_input: { command }, tool_use_id: `t-${Math.random()}` }));
  const CMD = (...commands) => ({ kind: 'forbid_command', commands }), INSTALL = 'Never run `npm install` here. Block it.', TWO = 'Never run `npm install` or `npm update` here. Block it.';
  for (const [what, before, words, args, allowed] of [
    ['the command to use instead', [INSTALL, CMD('npm install')], 'Never run `npm install` here, always use `npm ci` instead.', {}, 'npm ci'],
    ['the same, with a check that names both', [INSTALL, CMD('npm install')], 'Never run `npm install` here, always use `npm ci` instead.', { enforce: CMD('npm install', 'npm ci') }, 'npm ci'],
    ['one of two allowed again', [TWO, CMD('npm install', 'npm update')], 'Correction: `npm update` is fine now, but still never run `npm install` here.', { statement: 'Never run `npm install` here' }, 'npm update'],
    ['said again without a check', [INSTALL, CMD('npm install')], 'Never run `npm install` here, also not in CI.', { statement: 'Never run `npm install` here, also not in CI' }, 'npm ci'],
  ]) {
    const dir = project();
    const E = await engine(dir);
    start(dir, 'A');
    const old = await remember(dir, { type: 'constraint', subject: 'installs', statement: before[0].replace(' Block it.', ''), quote: before[0], block: true, enforce: before[1] }, [human(before[0])]);
    say(dir, 'A', words);
    const note = recs(E, dir).find((m) => m.provisional);
    const r = await remember(dir, { ...(note ? { id: note.id } : {}), type: 'constraint', subject: 'installs', statement: words, quote: words, supersedes: [old.id], ...args }, [human(before[0]), claude('Noted.'), human(words)]);
    assert.equal(run(dir, allowed), 'allow', `${what}: ${allowed} is not held back`);
    if (!args.enforce) assert.equal(run(dir, 'npm install'), 'deny', `${what}: npm install stays blocked (${r.post})`);
    else assert.match(r.post, /Ask the user whether it should block/, what);
  }
});

test('a rule narrowed by the user blocks what is left of it; one they lifted raises no question; a rule without a check is not said to block', async () => {
  const WIDE = 'Never edit config/prices.json or config/rates.json by hand. Block it.', LESS = 'The rates are ours again: only config/prices.json must never be edited by hand.', LIFT = 'On second thought, editing config/prices.json by hand is fine again.';
  const dir = project({ 'config/rates.json': '{}\n' });
  start(dir, 'A');
  const old = await remember(dir, { ...PRICES, statement: 'Never edit config/prices.json or config/rates.json by hand', quote: WIDE, block: true, enforce: { kind: 'protect_path', paths: ['config/prices.json', 'config/rates.json'] } }, [human(WIDE)]);
  const r = await remember(dir, { ...PRICES, quote: LESS, supersedes: [old.id], enforce: PRICES_CHECK }, [human(WIDE), claude('Noted.'), human(LESS)]);
  assert.deepEqual([edit(dir, 'config/prices.json'), edit(dir, 'config/rates.json')], ['deny', 'allow']);
  const lifted = await remember(dir, { type: 'constraint', subject: 'prices', statement: 'Editing config/prices.json by hand is fine', quote: LIFT, supersedes: [r.id] }, [human(LESS), claude('Noted.'), human(LIFT)]);
  assert.equal(edit(dir, 'config/prices.json'), 'allow', 'control: lifted');
  assert.doesNotMatch(lifted.post, /should block/, 'nobody is asked whether a permission should block');
  const friday = await fridayRule(dir);
  const p = await policy(dir, { id: friday.id, block: true }, [human(FRIDAY_SAID), human('block it')]);
  assert.match(p.text, /nothing to check yet/);
  assert.notEqual(p.rec.enforcement.requested, 'block');
});

test('a reason and an end that Claude added to a refused claim on its own account do not become the user\'s with it', async () => {
  const dir = project();
  start(dir, 'A');
  const SAID = 'config/prices.json comes from the importer, so please never edit it by hand.';
  const first = await remember(dir, { ...PRICES, quote: 'the prices file is frozen for everybody' }, [human('tidy the header')]);
  assert.equal(first.rec.source.authority, 'inferred', 'fixture: the first call could not be traced');
  await remember(dir, { id: first.id, source: 'claude', reason: 'temporary, until the importer is back', expires: [{ kind: 'date', at: '2099-01-15' }] }, [human('tidy the header')]);
  const r = await remember(dir, { ...PRICES, quote: SAID }, [human('tidy the header'), claude('Done.'), human(SAID)]);
  assert.deepEqual([r.rec.source.authority, r.rec.reason, r.rec.expires], ['explicit', null, []]);
});

test('a rule that holds everywhere is not narrowed to the folder the user repeats it for', async () => {
  const dir = project();
  const E = await engine(dir);
  start(dir, 'A');
  const SAID = 'Never write amounts to the log.', MORE = 'In src/payments we must never write amounts to the log.';
  const rule = await remember(dir, { type: 'constraint', subject: 'log', statement: 'Never write amounts to the log', quote: SAID }, [human(SAID)]);
  say(dir, 'A', MORE);
  const note = recs(E, dir).find((m) => m.provisional);
  await remember(dir, { ...(note ? { id: note.id } : {}), type: 'constraint', subject: 'log', statement: 'Never write amounts to the log', quote: MORE, scope: { paths: ['src/payments/**'] } }, [human(SAID), claude('Noted.'), human(MORE)]);
  stop(dir, 'A');
  assert.deepEqual(recOf(E, dir, rule.id).scope.paths, []);
});

test('a line of CLAUDE.md forbids what it says no to, not what it says to use instead', () => {
  const { predicateFromText } = observer;
  for (const [line, want] of [
    ['Never run `npm install`, use `npm ci` instead.', { kind: 'forbid_command', commands: ['npm install'] }], ['Never edit `generated/`, edit `src/schema.ts` instead.', { kind: 'protect_path', paths: ['generated/'] }],
    ['`generated/` is build output. Never edit it.', { kind: 'protect_path', paths: ['generated/'] }], ['Never run `npm install`, `npm update` or `npm audit fix`.', { kind: 'forbid_command', commands: ['npm install', 'npm update', 'npm audit fix'] }],
    ["Don't forget to run `npm test`.", null],
  ]) assert.deepEqual(predicateFromText(line), want, line);
});
