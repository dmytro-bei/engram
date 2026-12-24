// Before a tool runs. Two promises of the PreToolUse hook:
//  F1. A rule's end condition is looked at again before a reminder, not only before a block. A rule
//      that has already ended is not held against the action: no reminder, nothing counted, and it
//      is expired at that call. (A turn that a task report starts runs no reconcile, so the tool
//      call is the first moment anyone looks.)
//  F2. Hook input over 2 MiB is cut and cannot be parsed. That is not a way round a blocking rule:
//      the path is still at the head of the input, and what can no longer be checked is refused.
// Driven through the real hook entry point, like provenance.test.mjs. All texts are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpProject, hook, ctxOf, decisionOf, engramBytes, rememberAsClaude, engine, git } from './helpers.mjs';

const start = (dir, s) => hook(dir, 'SessionStart', { session_id: s, source: 'startup' });
const say = (dir, s, prompt, extra = {}) => hook(dir, 'UserPromptSubmit', { session_id: s, prompt, ...extra });
const stop = (dir, s) => hook(dir, 'Stop', { session_id: s });
const pre = (dir, s, tool, input) => hook(dir, 'PreToolUse', { session_id: s, tool_name: tool, tool_input: input, tool_use_id: `t-${Math.random()}` });
const edit = (dir, s, file) => pre(dir, s, 'Edit', { file_path: path.join(dir, file), old_string: 'a', new_string: 'b' });
const own = (E, dir) => E.load(dir).memories.filter((m) => m.source.role !== 'claude_md');
const rec = (E, dir, id) => E.load(dir).memories.find((m) => m.id === id);
const reasonOf = (r) => r.json?.hookSpecificOutput?.permissionDecisionReason || '';
const report = (result, id = 't1') => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<result>${result}</result>\n</task-notification>`;

/** The lines of the hook's answer that hold this rule against the action. A line that says the rule expired is not one. */
const heldAgainst = (r, id) => `${ctxOf(r)}\n${reasonOf(r)}`.split('\n').filter((l) => l.includes(`[${id}]`) && !/expired/i.test(l));
const countedBreaks = (m) => m.history.filter((h) => h.change === 'violation').length;

// ---------- F1: a rule that has ended ----------

const UNTIL = 'Do not edit src/legacy until MIGRATED.md exists';
/** A project with the person's own rule that ends when MIGRATED.md exists. It reminds; it was not asked to block. */
async function legacyRule() {
  const dir = tmpProject({ files: { 'src/legacy/a.js': 'a\n' } });
  const E = await engine(dir);
  start(dir, 'A');
  const made = await rememberAsClaude(dir, { type: 'temporary_constraint', subject: 'legacy', statement: UNTIL, quote: UNTIL, enforce: { kind: 'protect_path', paths: ['src/legacy/**'] }, expires: [{ kind: 'file_exists', path: 'MIGRATED.md' }] }, [UNTIL], 'A');
  const m = rec(E, dir, made.id);
  assert.equal(m.source.authority, 'explicit', 'fixture: the rule is the person\'s');
  assert.equal(m.lifecycle.state, 'active', 'fixture: the rule is in force');
  assert.notEqual(m.enforcement.requested, 'block', 'fixture: the rule reminds first');
  return { dir, E, id: made.id };
}
const writeMigrated = (dir) => fs.writeFileSync(path.join(dir, 'MIGRATED.md'), 'done\n');
/** Time passes: the store's last look at end conditions is moved n minutes back (throwaway project only). */
function minutesPass(dir, n) {
  const f = path.join(dir, '.engram', 'memory.json');
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  d.lastReconcileAt = new Date(Date.now() - n * 60000).toISOString();
  fs.writeFileSync(f, JSON.stringify(d));
}
/** What F1 promises for the first action after the rule's end condition was met. */
function assertNotHeldAgainst(E, dir, id, first, where) {
  assert.equal(decisionOf(first), 'allow', `${where}: the action goes through`);
  assert.deepEqual(heldAgainst(first, id), [], `${where}: a rule that has already ended is not brought up against the action`);
  const m = rec(E, dir, id);
  assert.equal(m.enforcement.violations, 0, `${where}: nothing is counted against a rule that has already ended`);
  assert.equal(countedBreaks(m), 0, `${where}: its history holds no break`);
  assert.equal(E.load(dir).counters.warnings, 0, `${where}: no reminder was given`);
  assert.equal(m.lifecycle.state, 'expired', `${where}: the rule is expired at that call, not at a later one`);
}

test('a rule that ended between turns gives no reminder and counts nothing in a turn a task report starts', async () => {
  // #32. The file the rule waits for appeared after the person's turn. A report starts the next turn,
  // and a report is left alone by the prompt hook, so the edit is the first moment anyone can look.
  // 1.1.1 reminded, counted a break on the ended rule and expired it only at the second edit.
  const { dir, E, id } = await legacyRule();
  say(dir, 'A', 'Write the migration notes.');
  stop(dir, 'A');
  writeMigrated(dir);
  minutesPass(dir, 10);
  assert.equal(say(dir, 'A', report('Indexing finished.')).raw, '', 'a report is not a request');
  assert.equal(rec(E, dir, id).lifecycle.state, 'active', 'the report itself changes nothing in the store');
  assertNotHeldAgainst(E, dir, id, edit(dir, 'A', 'src/legacy/a.js'), 'first edit after the report');
  // It stays quiet afterwards, and the folder is free.
  const second = edit(dir, 'A', 'src/legacy/a.js');
  assert.equal(decisionOf(second), 'allow');
  assert.deepEqual(heldAgainst(second, id), []);
  assert.equal(rec(E, dir, id).enforcement.violations, 0);
});

test('a rule that ends in the middle of the person\'s own turn is not counted against the next edit either', async () => {
  // The same gap with no service message at all: the file is written during the turn, seconds after the
  // prompt hook looked or many minutes into a long turn, and then the folder is edited. Looking only
  // every two minutes would not keep this promise, so both distances are driven.
  for (const longTurn of [false, true]) {
    const where = longTurn ? 'ten minutes into the turn' : 'right after the prompt';
    const { dir, E, id } = await legacyRule();
    say(dir, 'A', 'Write MIGRATED.md, then clean up src/legacy/a.js.');
    assert.equal(rec(E, dir, id).lifecycle.state, 'active', `${where}: still in force when the turn starts`);
    writeMigrated(dir);
    if (longTurn) minutesPass(dir, 10);
    assertNotHeldAgainst(E, dir, id, edit(dir, 'A', 'src/legacy/a.js'), where);
  }
});

test('a shell command that writes into the folder is treated like an edit: no reminder once the rule has ended', async () => {
  // The re-check belongs to the reminder, not to one tool. First the reminder that is due, then the one that is not.
  const command = 'echo "// regenerated" > src/legacy/a.js';
  const live = await legacyRule();
  say(live.dir, 'A', 'Regenerate the legacy module.');
  const due = pre(live.dir, 'A', 'Bash', { command });
  assert.equal(decisionOf(due), 'allow');
  assert.ok(heldAgainst(due, live.id).length, 'while the rule is in force the command is reminded of it');
  assert.equal(rec(live.E, live.dir, live.id).enforcement.violations, 1);
  const { dir, E, id } = await legacyRule();
  say(dir, 'A', 'Write MIGRATED.md, then regenerate the legacy module.');
  writeMigrated(dir);
  assertNotHeldAgainst(E, dir, id, pre(dir, 'A', 'Bash', { command }), 'shell command after the rule ended');
});

test('two rules on one file, one of them already ended: only the rule still in force reminds and is counted', async () => {
  // The re-check must end the one rule without silencing the other.
  const { dir, E, id } = await legacyRule();
  const ticket = 'Never change src/legacy/a.js without a ticket number in the commit.';
  const other = await rememberAsClaude(dir, { type: 'constraint', subject: 'tickets', statement: 'Never change src/legacy/a.js without a ticket number', quote: ticket, enforce: { kind: 'protect_path', paths: ['src/legacy/a.js'] } }, [UNTIL, ticket], 'A');
  assert.equal(rec(E, dir, other.id).source.authority, 'explicit', 'fixture: the second rule is the person\'s too');
  assert.equal(rec(E, dir, id).lifecycle.state, 'active', 'fixture: recording the second rule did not replace the first');
  say(dir, 'A', 'Write MIGRATED.md, then tidy the legacy module.');
  writeMigrated(dir);
  const first = edit(dir, 'A', 'src/legacy/a.js');
  assert.equal(decisionOf(first), 'allow');
  assert.ok(heldAgainst(first, other.id).length, 'the rule still in force is brought up');
  assert.deepEqual(heldAgainst(first, id), [], 'the rule that has ended is not');
  assert.equal(rec(E, dir, id).enforcement.violations, 0, 'nothing is counted against the ended rule');
  assert.equal(rec(E, dir, id).lifecycle.state, 'expired');
  assert.equal(rec(E, dir, other.id).enforcement.violations, 1, 'the break of the other rule is counted once');
  assert.equal(rec(E, dir, other.id).lifecycle.state, 'active');
  assert.equal(E.load(dir).counters.warnings, 1, 'one reminder was given');
});

test('when the person\'s own next message comes first, the prompt hook ends the rule and the edit is clean', async () => {
  // Control (holds on 1.1.1): the path that already worked, so the fix has something to be equal to.
  const { dir, E, id } = await legacyRule();
  say(dir, 'A', 'Write the migration notes.');
  stop(dir, 'A');
  writeMigrated(dir);
  minutesPass(dir, 10);
  const told = say(dir, 'A', 'Now clean up the old module.');
  assert.equal(rec(E, dir, id).lifecycle.state, 'expired', 'the person\'s message is where end conditions are checked');
  assert.ok(ctxOf(told).includes(`[${id}]`), 'and the turn is told which rule ended');
  assertNotHeldAgainst(E, dir, id, edit(dir, 'A', 'src/legacy/a.js'), 'first edit after the person\'s message');
});

test('a rule whose end condition is not met still reminds once, then blocks, and stops blocking the moment the condition is met', async () => {
  // Control (holds on 1.1.1): the re-check must not swallow a reminder or a block that is due.
  const { dir, E, id } = await legacyRule();
  say(dir, 'A', 'Write the migration notes.');
  stop(dir, 'A');
  minutesPass(dir, 10);
  say(dir, 'A', report('Indexing finished.'));
  const first = edit(dir, 'A', 'src/legacy/a.js');
  assert.equal(decisionOf(first), 'allow', 'the first break is a reminder');
  assert.ok(heldAgainst(first, id).length, 'the rule is brought up');
  assert.equal(rec(E, dir, id).enforcement.violations, 1, 'and the break is counted');
  assert.equal(countedBreaks(rec(E, dir, id)), 1);
  assert.equal(E.load(dir).counters.warnings, 1);
  assert.equal(rec(E, dir, id).lifecycle.state, 'active');
  const second = edit(dir, 'A', 'src/legacy/a.js');
  assert.equal(decisionOf(second), 'deny', 'the second break is blocked');
  assert.ok(heldAgainst(second, id).length, 'and the block names the rule');
  writeMigrated(dir);
  const third = edit(dir, 'A', 'src/legacy/a.js');
  assert.equal(decisionOf(third), 'allow', 'the block is lifted at the call that finds the condition met');
  assert.match(ctxOf(third), new RegExp(`\\[${id}\\] is now expired`), 'and Claude is told that the rule ended');
  assert.deepEqual(heldAgainst(third, id), []);
  assert.equal(rec(E, dir, id).lifecycle.state, 'expired');
  assert.equal(rec(E, dir, id).enforcement.violations, 1, 'the break that did happen stays on record');
});

test('only a rule that ended is said to apply no longer', async () => {
  const { dir, E, id } = await legacyRule();
  fs.mkdirSync(path.join(dir, 'docs/api'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/api/spec.md'), 'a\n');
  const SAID = 'Never edit the files in docs/api by hand. Block it.';
  const made = await rememberAsClaude(dir, { type: 'constraint', subject: 'api docs', statement: 'Never edit the files in docs/api by hand', quote: SAID, block: true, scope: { paths: ['docs/api/**'] }, enforce: { kind: 'protect_path', paths: ['docs/api/**'] } }, [SAID]);
  say(dir, 'A', 'Write MIGRATED.md, then regenerate the api docs.');
  writeMigrated(dir);
  fs.rmSync(path.join(dir, 'docs/api'), { recursive: true });
  const lines = ctxOf(edit(dir, 'A', 'src/legacy/a.js')).split('\n');
  assert.match(lines.find((l) => l.includes(id)), /is now expired.*It no longer applies\.$/);
  assert.ok(['active', 'needs_verification'].includes(rec(E, dir, made.id).lifecycle.state), 'its folder went away for a moment, which does not end it');
  assert.doesNotMatch(lines.find((l) => l.includes(made.id)) || '', /no longer applies/);
  assert.equal(decisionOf(edit(dir, 'A', 'docs/api/spec.md')), 'deny', 'and it does apply');
});

// ---------- F2: hook input over 2 MiB ----------

const CAP = 2 * 1024 * 1024; // what the hook reads from stdin
const BIG = Math.floor(2.2 * 1024 * 1024);
const filler = (n) => 'x'.repeat(n);
const PRICES = 'config/prices.json is generated, never edit it by hand. Block any edit to it.';
/** A project where the person asked for edits of config/prices.json to be blocked. */
async function pricesRule() {
  const dir = tmpProject({ files: { 'config/prices.json': '{ "mug": 8 }\n', 'notes/log.txt': 'a\n' } });
  const E = await engine(dir);
  start(dir, 'A');
  const made = await rememberAsClaude(dir, { type: 'constraint', subject: 'prices', statement: 'Never edit config/prices.json by hand', quote: PRICES, block: true, enforce: { kind: 'protect_path', paths: ['config/prices.json'] } }, [PRICES], 'A');
  const m = rec(E, dir, made.id);
  assert.equal(m.source.authority, 'explicit', 'fixture: the rule is the person\'s');
  assert.equal(m.enforcement.requested, 'block', 'fixture: the rule blocks');
  return { dir, E, id: made.id };
}
/** A PreToolUse call whose input is over the cap. The big value goes last, as Claude Code sends it, unless the test orders it otherwise. */
function oversized(dir, tool, input) {
  assert.ok(Buffer.byteLength(JSON.stringify(input)) > CAP, 'fixture: the input is over 2 MiB');
  const r = pre(dir, 'A', tool, input);
  assert.equal(r.code, 0, 'the hook itself never fails');
  return r;
}

test('a Write of more than 2 MiB to a path a blocking rule protects is denied, like the same Write of 100 bytes', async () => {
  // #26. 1.1.1 could not parse the cut input and printed nothing, so padding the content was a way
  // round the block. The path is at the head of the input, however it is spelled.
  const { dir, E, id } = await pricesRule();
  const native = path.join(dir, 'config/prices.json');
  for (const [how, file_path] of Object.entries({ 'as the tool gives it': native, 'with forward slashes': native.replace(/\\/g, '/') })) {
    assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path, content: filler(100) })), 'deny', `100 bytes, path ${how}`);
    assert.equal(decisionOf(oversized(dir, 'Write', { file_path, content: filler(BIG) })), 'deny', `2.2 MB, path ${how}: the rule still applies`);
  }
  assert.equal(rec(E, dir, id).lifecycle.state, 'active');
});

test('an Edit of more than 2 MiB to the protected path is denied too', async () => {
  const { dir } = await pricesRule();
  const file_path = path.join(dir, 'config/prices.json');
  assert.equal(decisionOf(pre(dir, 'A', 'Edit', { file_path, old_string: '8', new_string: '9' })), 'deny', 'an ordinary edit is blocked');
  assert.equal(decisionOf(oversized(dir, 'Edit', { file_path, old_string: '8', new_string: filler(BIG) })), 'deny', 'a huge replacement text');
  assert.equal(decisionOf(oversized(dir, 'Edit', { file_path, old_string: filler(BIG), new_string: '9' })), 'deny', 'a huge text to replace');
});

test('a Write of more than 2 MiB to a path no rule protects is allowed in the same project', async () => {
  // Control (holds on 1.1.1): the decision is made on the path, not on the size.
  const { dir, E, id } = await pricesRule();
  const free = path.join(dir, 'notes/log.txt');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path: free, content: filler(100) })), 'allow', '100 bytes');
  assert.equal(decisionOf(oversized(dir, 'Write', { file_path: free, content: filler(BIG) })), 'allow', '2.2 MB');
  assert.equal(decisionOf(oversized(dir, 'Edit', { file_path: free, old_string: 'a', new_string: filler(BIG) })), 'allow', '2.2 MB through Edit');
  assert.equal(rec(E, dir, id).enforcement.violations, 0, 'nothing is counted against the rule');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path: path.join(dir, 'config/prices.json'), content: filler(100) })), 'deny', 'and the protected file is still protected');
});

test('a Bash command of more than 2 MiB is refused as too large to check while a blocking rule exists', async () => {
  // What the command writes to cannot be read from a cut command line, so it cannot be cleared.
  const { dir } = await pricesRule();
  assert.equal(decisionOf(pre(dir, 'A', 'Bash', { command: 'echo hello' })), 'allow', 'an ordinary command is not in the way');
  assert.equal(decisionOf(pre(dir, 'A', 'Bash', { command: 'echo 9 > config/prices.json' })), 'deny', 'a command that writes the protected file is blocked');
  const padded = oversized(dir, 'Bash', { command: `echo ${filler(BIG)}` });
  assert.equal(decisionOf(padded), 'deny', 'a 2.2 MB command');
  assert.match(reasonOf(padded), /too large/);
  // The form that got round the block: the protected target sits behind the padding, in the part that is cut.
  const hidden = oversized(dir, 'Bash', { command: `echo ${filler(BIG)} > config/prices.json` });
  assert.equal(decisionOf(hidden), 'deny', 'a 2.2 MB command that ends in a write to the protected file');
  assert.match(reasonOf(hidden), /too large/);
});

test('a Grep or Glob call of more than 2 MiB is refused while a blocking rule keeps files from being read', async () => {
  const dir = tmpProject({ files: { 'secrets/list.txt': 'a\n', 'notes/log.txt': 'a\n' } });
  start(dir, 'A');
  const SAID = 'Never read the files in secrets/. Block it.';
  const search = { path: path.join(dir, 'secrets'), output_mode: 'content' };
  const calls = () => [oversized(dir, 'Grep', { pattern: `.|${filler(BIG)}`, ...search }), oversized(dir, 'Grep', { ...search, pattern: `.|${filler(BIG)}` }), oversized(dir, 'Glob', { pattern: `secrets/**/*{.txt,${filler(BIG)}}` })].map(decisionOf);
  await rememberAsClaude(dir, { type: 'constraint', subject: 'secrets', statement: 'Never read the files in secrets/', quote: SAID, block: true, enforce: { kind: 'protect_path', paths: ['secrets/**'], mode: 'read' } }, [SAID]);
  assert.equal(decisionOf(pre(dir, 'A', 'Grep', { pattern: '.', ...search })), 'deny', 'the small call');
  assert.deepEqual(calls(), ['deny', 'deny', 'deny']);
  // A project whose blocking rule is about edits only: reading is nobody's concern.
  const { dir: prices } = await pricesRule();
  assert.equal(decisionOf(oversized(prices, 'Grep', { pattern: `.|${filler(BIG)}`, path: prices })), 'allow');
});

test('a Write of more than 2 MiB is refused as too large when a blocking rule is about the content that was cut', async () => {
  const dir = tmpProject({ files: { 'src/app.js': 'const a = 1;\n' } });
  const E = await engine(dir);
  start(dir, 'A');
  const quote = 'Never leave console.log in the source files. Block it.';
  const made = await rememberAsClaude(dir, { type: 'constraint', subject: 'logging', statement: 'Never leave console.log in the source files', quote, block: true, enforce: { kind: 'forbid_content', contains: ['console.log'] } }, [quote], 'A');
  assert.equal(rec(E, dir, made.id).enforcement.requested, 'block', 'fixture: the content rule blocks');
  const file_path = path.join(dir, 'src/app.js');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path, content: 'console.log(1);\n' })), 'deny', 'the forbidden text is blocked');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path, content: 'const a = 2;\n' })), 'allow', 'other content is not');
  const big = oversized(dir, 'Write', { file_path, content: filler(BIG) });
  assert.equal(decisionOf(big), 'deny', 'content that cannot be read cannot be cleared');
  assert.match(reasonOf(big), /too large/);
});

test('with no blocking rule in the project, calls of more than 2 MiB are let through', async () => {
  // Control (holds on 1.1.1): the size alone is no reason to refuse.
  const bare = tmpProject({ files: { 'notes/log.txt': 'a\n' } });
  await engine(bare);
  start(bare, 'A');
  assert.equal(decisionOf(oversized(bare, 'Write', { file_path: path.join(bare, 'notes/log.txt'), content: filler(BIG) })), 'allow', 'no rules at all: Write');
  assert.equal(decisionOf(oversized(bare, 'Bash', { command: `echo ${filler(BIG)}` })), 'allow', 'no rules at all: Bash');
  // A rule that only reminds cannot stop anything, so it does not stop this either.
  const dir = tmpProject({ files: { 'db/migrations/001.sql': 'create table a();\n' } });
  const E = await engine(dir);
  start(dir, 'A');
  const quote = 'never edit db/migrations by hand';
  const made = await rememberAsClaude(dir, { type: 'constraint', subject: 'migrations', statement: 'Never edit existing files in db/migrations', quote, enforce: { kind: 'protect_path', paths: ['db/migrations/**'] } }, [quote], 'A');
  assert.notEqual(rec(E, dir, made.id).enforcement.requested, 'block', 'fixture: the rule only reminds');
  assert.equal(rec(E, dir, made.id).enforcement.violations, 0);
  assert.equal(decisionOf(oversized(dir, 'Bash', { command: `echo ${filler(BIG)}` })), 'allow', 'a reminding rule only: Bash');
  assert.equal(decisionOf(oversized(dir, 'Write', { file_path: path.join(dir, 'db/migrations/001.sql'), content: filler(BIG) })), 'allow', 'a reminding rule only: Write to its path');
});

test('a Write of more than 2 MiB is reminded of and counted like a small one, so its repetition is blocked', async () => {
  const dir = tmpProject({ files: { 'db/migrations/001.sql': 'create table a();\n' } });
  const E = await engine(dir);
  start(dir, 'A');
  const quote = 'never edit db/migrations by hand';
  const made = await rememberAsClaude(dir, { type: 'constraint', subject: 'migrations', statement: 'Never edit existing files in db/migrations', quote, enforce: { kind: 'protect_path', paths: ['db/migrations/**'] } }, [quote]);
  const write = () => decisionOf(oversized(dir, 'Write', { file_path: path.join(dir, 'db/migrations/001.sql'), content: filler(BIG) }));
  assert.equal(write(), 'allow');
  assert.equal(rec(E, dir, made.id).enforcement.violations, 1);
  assert.equal(write(), 'deny');
});

test('a Write refused as too large does not use up the exception the person allowed', async () => {
  const { dir, id } = await pricesRule();
  const SAID = 'Never leave console.log in the code. Block it.';
  await rememberAsClaude(dir, { type: 'constraint', subject: 'logging', statement: 'Never leave console.log in the code', quote: SAID, block: true, enforce: { kind: 'forbid_content', contains: ['console.log'] } }, [SAID]);
  say(dir, 'A', `[engram:once ${id} config/prices.json]\nRegenerate the price list.`);
  const file_path = path.join(dir, 'config/prices.json');
  const big = oversized(dir, 'Write', { file_path, content: filler(BIG) });
  assert.match(reasonOf(big), /too large/);
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path, content: '{ "mug": 9 }\n' })), 'allow', 'the smaller call the refusal asks for');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path, content: '{ "mug": 10 }\n' })), 'deny', 'once');
});

test('thousands of folder changes in one command do not wear the hook out: it answers in time, and refuses what it cannot look up', async () => {
  const { dir } = await pricesRule();
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const t0 = Date.now();
  assert.equal(decisionOf(pre(dir, 'A', 'Bash', { command: `${'cd src && cd .. && '.repeat(12_000)}echo 9 > config/prices.json` })), 'deny', 'the same two folders over and over');
  const many = Array.from({ length: 4000 }, (_, i) => `cd d${i}`).join(' && ');
  const refused = pre(dir, 'A', 'Bash', { command: `${many} && echo 9 > ../config/prices.json` });
  assert.equal(decisionOf(refused), 'deny', 'four thousand different ones');
  assert.match(reasonOf(refused), /too large/);
  assert.ok(Date.now() - t0 < 15_000, `both answered in ${Date.now() - t0} ms; one call may take 15 s`);
  assert.equal(decisionOf(pre(dir, 'A', 'Bash', { command: 'cd src && cd .. && echo 9 > notes/log.txt' })), 'allow', 'control');
});

test('other events over 2 MiB keep failing open: nothing is printed, nothing is recorded, the exit code is 0', async () => {
  // Control (holds on 1.1.1): only PreToolUse decides anything on a cut input.
  const { dir, E, id } = await pricesRule();
  const padding = 'word '.repeat(Math.ceil(BIG / 5));
  const shapes = {
    'the person\'s message': ['UserPromptSubmit', { session_id: 'A', prompt: `From now on never edit the docs folder. ${padding}` }],
    'a task report': ['UserPromptSubmit', { session_id: 'A', prompt: report(`From now on never edit the docs folder. ${padding}`) }],
    'a tool result': ['PostToolUse', { session_id: 'A', tool_name: 'Read', tool_input: { file_path: path.join(dir, 'notes/log.txt') }, tool_response: padding }],
  };
  for (const [name, [event, payload]] of Object.entries(shapes)) {
    assert.ok(Buffer.byteLength(JSON.stringify(payload)) > CAP, `fixture: ${name} is over 2 MiB`);
    const r = hook(dir, event, payload);
    assert.equal(r.code, 0, name);
    assert.equal(r.raw, '', `${name}: nothing is printed`);
    assert.equal(own(E, dir).length, 1, `${name}: nothing is written down`);
    assert.doesNotMatch(engramBytes(dir), /docs folder/, name);
  }
  // The hook is alive: the same sentence at an ordinary size is written down, and the block still holds.
  say(dir, 'A', 'From now on never edit the docs folder.');
  assert.ok(own(E, dir).some((m) => /docs folder/.test(m.statement)), 'an ordinary message is handled as usual');
  assert.equal(rec(E, dir, id).lifecycle.state, 'active');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path: path.join(dir, 'config/prices.json'), content: filler(100) })), 'deny');
});

test('a Write of more than 2 MiB whose path comes after the content cannot be cleared either: it is denied while a blocking rule exists', async () => {
  // Derived from F2 ("when a blocking rule would need the part that was cut"): here the part that was
  // cut is the path itself. Nothing fixes the order of the keys a tool call arrives with, so content
  // first must not be the next way round the block. Only the decision is asserted, not its wording.
  const { dir } = await pricesRule();
  const file_path = path.join(dir, 'config/prices.json');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { content: filler(100), file_path })), 'deny', '100 bytes, content first');
  assert.equal(decisionOf(oversized(dir, 'Write', { content: filler(BIG), file_path })), 'deny', '2.2 MB, content first');
});

// ---------- what an exception, a hold and a crowded command do together ----------

const once = (id) => `[engram:once ${id} config/prices.json]\nthe supplier changed`;
/** A rule of the user's that is only context for a folder: the first write there is held once to show it. */
const folderRule = (dir) => rememberAsClaude(dir, { type: 'convention', subject: 'config-style', statement: 'Files in config use two-space indentation', quote: 'files in config use two-space indentation', scope: { paths: ['config/**'] } }, ['files in config use two-space indentation'], 'S');

test('a call held to show what applies has not been made, so the exception for it is still there for the retry', async () => {
  const { dir, id } = await pricesRule();
  await folderRule(dir);
  say(dir, 'B', 'the supplier changed, look at the header first');
  const E = await engine(dir);
  // The exception tool, not the typed directive: the prompt that carries a path shows the folder's rules itself.
  const f = path.join(dir, '..', `${path.basename(dir)}-guard-once.jsonl`);
  fs.writeFileSync(f, `${JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'the supplier changed, look at the header first' } })}\n`);
  const note = ctxOf(hook(dir, 'PostToolUse', { session_id: 'B', tool_name: 'mcp__plugin_engram_engram__exception', tool_input: { id, path: 'config/prices.json', quote: 'the supplier changed' }, tool_response: [{ type: 'text', text: 'checked' }], transcript_path: f }));
  assert.match(note, /exception granted/, 'fixture');
  const calls = [1, 2, 3].map(() => edit(dir, 'B', 'config/prices.json'));
  assert.deepEqual(calls.map(decisionOf), ['deny', 'allow', 'deny'], 'held, then let through once, then blocked again');
  assert.match(reasonOf(calls[0]), /held this change once/);
  assert.match(reasonOf(calls[2]), /blocked this action/);
  assert.equal(rec(E, dir, id).enforcement.violations, 0, 'the allowed edit is no break');
});

test('an exception for one file does not let a command through that names more places than can be looked up, and is not used up by it', async () => {
  const { dir, id } = await pricesRule();
  say(dir, 'A', once(id));
  const crowd = Array.from({ length: 1700 }, (_, i) => `cd d${i}`).join(' && ');
  const r = pre(dir, 'A', 'Bash', { command: `echo 9 > config/prices.json && ${crowd} && echo 9 > x.txt` });
  assert.equal(decisionOf(r), 'deny');
  assert.match(reasonOf(r), /too large/, 'what else it writes to is not known');
  assert.equal(decisionOf(edit(dir, 'A', 'config/prices.json')), 'allow', 'the exception still covers the edit it was given for');
});

test('a page of HTML written with a here-document is text, not a list of files; the same text fed to a shell is commands', async () => {
  const { dir } = await pricesRule();
  const rows = Array.from({ length: 400 }, (_, i) => `<tr>${'<td>1</td>'.repeat(5)}<td>${i}</td></tr>`).join('\n');
  assert.equal(decisionOf(pre(dir, 'A', 'Bash', { command: `cd notes && cat > table.html <<'EOF'\n<table>\n${rows}\n</table>\nEOF` })), 'allow');
  assert.equal(decisionOf(pre(dir, 'A', 'Bash', { command: `cat > config/prices.json <<'EOF'\n${rows}\nEOF` })), 'deny', 'control: the file it is written to still counts');
  assert.equal(decisionOf(pre(dir, 'A', 'Bash', { command: `bash <<'EOF'\n${rows}\necho 9 > config/prices.json\nEOF` })), 'deny', 'control: a shell runs it');
});

test('when a rule ends at a call that is then held, the reason of the hold says so', async () => {
  const { dir, E, id } = await legacyRule();
  await rememberAsClaude(dir, { type: 'convention', subject: 'tabs', statement: 'Source files are indented with tabs', quote: 'source files are indented with tabs', scope: { paths: ['src/**'] } }, ['source files are indented with tabs'], 'S');
  writeMigrated(dir);
  const first = edit(dir, 'B', 'src/legacy/a.js');
  assert.match(reasonOf(first), /held this change once/, 'fixture: the call is held');
  assert.ok(reasonOf(first).split('\n').some((l) => l.includes(`[${id}] is now expired`)), 'the only answer Claude gets to this call names the rule that ended');
  assert.equal(rec(E, dir, id).lifecycle.state, 'expired');
});

test('a call that a rule blocks anyway is answered without asking whether the rules that only remind have ended', async () => {
  const { dir, E, id } = await legacyRule();
  await rememberAsClaude(dir, { type: 'constraint', subject: 'frozen', statement: 'Never edit anything in src', quote: 'never edit anything in src, block it', block: true, enforce: { kind: 'protect_path', paths: ['src/**'] } }, ['never edit anything in src, block it'], 'S');
  writeMigrated(dir);
  assert.equal(decisionOf(edit(dir, 'A', 'src/legacy/a.js')), 'deny');
  assert.equal(rec(E, dir, id).lifecycle.state, 'active', 'left for the next look, so the block is not kept waiting');
  start(dir, 'B');
  assert.equal(rec(E, dir, id).lifecycle.state, 'expired', 'control: the next session start looks');
});

// ---------- what a fourth review found ----------

const bash = (dir, command, extra = {}) => decisionOf(hook(dir, 'PreToolUse', { session_id: 'A', tool_name: 'Bash', tool_input: { command }, tool_use_id: `t-${Math.random()}`, ...extra }));

test('a command that goes on after a backslash at the end of the line is read like the same command on one line', async () => {
  const { dir } = await pricesRule();
  const SAID = 'Never run `git push origin main`, block it.';
  await rememberAsClaude(dir, { type: 'constraint', subject: 'pushes', statement: 'Never run `git push origin main`', quote: SAID, block: true, enforce: { kind: 'forbid_command', commands: ['git push origin main'] } }, [SAID]);
  const P = 'config/prices.json';
  for (const command of [
    `true && \\\n  cp notes/log.txt ${P}`, `true && \\\ncp notes/log.txt ${P}`, `echo 9 | \\\n  tee ${P}`, `LC_ALL=C \\\n  cp notes/log.txt ${P}`, `echo 9 > \\\n  ${P}`, `bash -c "cp notes/log.txt \\\n  ${P}"`, `cp notes/log.txt config/\\\nprices.json`,
    'git add -A && \\\n  git push origin main', 'git push \\\n  origin main', 'git push --force-with-lease \\\n  origin \\\n  main',
  ]) assert.equal(bash(dir, command), 'deny', command);
  for (const command of ['true && \\\n  cp config/prices.json notes/log.txt', 'git push \\\n  origin feature/x', "echo 'a \\\n b' > notes/log.txt"]) assert.equal(bash(dir, command), 'allow', `control: ${command}`);
});

test('in a crowded command only the text that surely goes into a file is left out: what a shell may run is not', async () => {
  const { dir } = await pricesRule();
  const P = 'config/prices.json';
  const page = Array.from({ length: 1700 }, (_, i) => `<item>w${i}</item>`).join('\n');
  const script = `${Array.from({ length: 1700 }, (_, i) => `echo ${i} > notes/f${i}.txt`).join('\n')}\necho 9 > ${P}`;
  for (const [what, command] of Object.entries({
    'the redirect on the next line': `cat <<'EOF' \\\n  > ${P}\n${page}\nEOF`,
    'a pipe on the next line': `cat <<'EOF' \\\n  | bash\n${script}\nEOF`,
    'a pipe at the end of the line': `cat <<'EOF' |\n${script}\nEOF\nbash`,
    'a wrapper in front of the shell': `timeout 60 bash <<'EOF'\n${script}\nEOF`,
    'source': `source /dev/stdin <<'EOF'\n${script}\nEOF`,
    'eval': `eval "$(cat <<'EOF'\n${script}\nEOF\n)"`,
    'braces': `{ bash; } <<'EOF'\n${script}\nEOF`,
    'a group that starts a line earlier': `{\ncat <<'EOF'\n${script}\nEOF\n} | bash`,
    'the standard output by its name': `{\ncat > /dev/stdout <<'EOF'\n${script}\nEOF\n} | bash`,
    'a marker inside quotes': `echo "use <<EOF to feed text"\n${script}\nEOF`,
    'a text that ends in a backslash, then the write': `cat > notes/a.sh <<'EOF'\ndocker run \\\nEOF\necho 9 > ${P}\ncat > notes/b.xml <<'EOF'\n${page}\nEOF`,
  })) assert.equal(bash(dir, command), 'deny', what);
  for (const [what, command] of Object.entries({
    'cat into a file': `cat > notes/t.xml <<'EOF'\n${page}\nEOF`,
    'the other way round': `cat <<'EOF' > notes/t.xml\n${page}\nEOF`,
    'after another command': `mkdir -p notes/x && cat > notes/x/t.xml <<'EOF' && echo ok\n${page}\nEOF`,
    'a marker with a backslash': `cat > notes/t.xml <<\\EOF\n${page}\nEOF`,
    'over two lines': `cat <<'EOF' \\\n  > notes/t.xml\n${page}\nEOF`,
  })) assert.equal(bash(dir, command), 'allow', `control: ${what}`);
});

test('a crowded command full of "<<" is answered in time', async () => {
  const { dir } = await pricesRule();
  const files = Array.from({ length: 1700 }, (_, i) => `echo ${i} > notes/f${i}.txt`).join('\n'), t0 = Date.now();
  assert.equal(bash(dir, `${files}\ncat > notes/a.cpp <<EOF\n// $(date)\n${'  out << a;\n'.repeat(20_000)}EOF\necho 9 > config/prices.json`), 'deny');
  assert.equal(bash(dir, `${files}\n${'x=$((y << a))\n'.repeat(20_000)}echo 9 > config/prices.json`), 'deny');
  assert.ok(Date.now() - t0 < 20_000, `both answered in ${Date.now() - t0} ms; one call may take 15 s`);
});

test('a slow git does not keep a blocking rule from blocking', async () => {
  const { dir } = await pricesRule();
  const g = (...a) => git(dir, ...a);
  g('branch', 'redesign'); g('checkout', '-q', 'redesign'); g('commit', '-q', '--allow-empty', '-m', 'work'); g('checkout', '-q', 'main');
  const SAID = 'Never edit notes until redesign is merged, block it.';
  const E = await engine(dir);
  const made = await rememberAsClaude(dir, { type: 'temporary_constraint', subject: 'notes', statement: 'Never edit notes until redesign is merged', quote: SAID, block: true, enforce: { kind: 'protect_path', paths: ['notes/**'] }, expires: [{ kind: 'branch_merged', branch: 'redesign' }] }, [SAID]);
  // Every process git is asked for takes 1.2 s longer: a stand-in for a cold disk or a virus scanner.
  const slow = path.join(dir, '..', `${path.basename(dir)}-slow.cjs`);
  fs.writeFileSync(slow, `const cp = require('node:child_process'), { syncBuiltinESMExports } = require('node:module'), was = cp.execFileSync;
cp.execFileSync = (f, ...a) => { if (f === 'git') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200); return was(f, ...a); };
syncBuiltinESMExports();\n`);
  const t0 = Date.now();
  const r = hook(dir, 'PreToolUse', { session_id: 'A', tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'notes/log.txt'), old_string: 'a', new_string: 'b' }, tool_use_id: 't-slow' }, { NODE_OPTIONS: `--require "${slow.replace(/\\/g, '/')}"` });
  const took = Date.now() - t0;
  assert.equal(decisionOf(r), 'deny');
  assert.ok(took < 12_000, `answered in ${took} ms; the hook may take 15 s`);
  assert.doesNotMatch(rec(E, dir, made.id).lifecycle.reason || '', /unverifiable/, 'running out of time says nothing about the condition');
  g('merge', '-q', '--no-ff', '-m', "Merge branch 'redesign'", 'redesign');
  assert.equal(decisionOf(edit(dir, 'A', 'notes/log.txt')), 'allow', 'control: with git as it is, the merge ends the rule at the next call');
});

test('an exception for one rule: another that has ended is not held against the edit, one in force is counted', async () => {
  const both = async (expires) => {
    const { dir, E, id } = await pricesRule();
    const SAID = 'Do not touch config while the audit runs';
    const made = await rememberAsClaude(dir, { type: 'temporary_constraint', subject: 'audit', statement: SAID, quote: SAID, enforce: { kind: 'protect_path', paths: ['config/**'] }, ...(expires && { expires }) }, [SAID]);
    say(dir, 'A', once(id));
    return { dir, E, other: made.id };
  };
  const a = await both([{ kind: 'file_exists', path: 'audit-done.md' }]);
  fs.writeFileSync(path.join(a.dir, 'audit-done.md'), 'ok\n');
  const first = edit(a.dir, 'A', 'config/prices.json');
  assert.equal(decisionOf(first), 'allow');
  assert.deepEqual(heldAgainst(first, a.other), [], 'the rule that has ended is not brought up');
  assert.equal(rec(a.E, a.dir, a.other).lifecycle.state, 'expired');
  const b = await both();
  const same = { session_id: 'A', tool_name: 'Edit', tool_input: { file_path: path.join(b.dir, 'config/prices.json'), old_string: 'a', new_string: 'b' }, tool_use_id: 'one-call' };
  assert.equal(decisionOf(hook(b.dir, 'PreToolUse', same)), 'allow');
  assert.equal(rec(b.E, b.dir, b.other).enforcement.violations, 1, 'the exception was for the other rule');
  assert.equal(decisionOf(hook(b.dir, 'PreToolUse', same)), 'allow', 'the same call delivered twice is one call');
  assert.equal(rec(b.E, b.dir, b.other).enforcement.violations, 1);
  assert.equal(decisionOf(pre(b.dir, 'A', 'Write', { file_path: path.join(b.dir, 'config/other.json'), content: '{}' })), 'deny', 'the second break is blocked, as announced');
});

// ---------- what a fifth review found ----------

/** The prices rule next to a ban on one command, both blocking. */
async function twoRules() {
  const { dir } = await pricesRule();
  const SAID = 'Never run `git push origin main`, block it.';
  await rememberAsClaude(dir, { type: 'constraint', subject: 'pushes', statement: 'Never run `git push origin main`', quote: SAID, block: true, enforce: { kind: 'forbid_command', commands: ['git push origin main'] } }, [SAID]);
  return dir;
}

test('an apostrophe in a here-document hides nothing that comes after it', async () => {
  const dir = await twoRules();
  const P = 'config/prices.json', push = 'git push origin main';
  for (const command of [
    `cat > notes/n.md <<'EOF'\nWe don't cache prices.\nEOF\necho 9 > ${P}`, `cat > notes/n.md <<EOF\nA 27" screen.\nEOF\ncp notes/log.txt ${P}`,
    `git commit -F - <<'EOF'\nFix the user's list\nEOF\n${push}`, `node - <<'EOF'\n// it's a check\nEOF\n${push}`,
    `git commit -m "$(cat <<'EOF'\n1) Fix the "user's" list\nEOF\n)" && ${push}`, `cat > notes/n.md <<EOF\nWe don't $(cp notes/log.txt ${P})\nEOF`,
    `echo $'it\\'s'; ${push}`, `cat > notes/n.md <<-'EOF'\n\tdon't\n\tEOF\n${push}`, `cat > notes/a.md <<'A' && cat > notes/b.md <<'B'\nisn't\nA\nwon't\nB\n${push}`,
  ]) assert.equal(bash(dir, command), 'deny', command);
  for (const command of [`cat > notes/n.md <<'EOF'\nWe don't cache prices.\nEOF\ncp ${P} notes/log.txt`, `git commit -F - <<'EOF'\nFix the user's list\nEOF\ngit push origin feature/x`]) assert.equal(bash(dir, command), 'allow', `control: ${command}`);
});

test('a line that goes on after a backslash is read the same with Windows line ends', async () => {
  const dir = await twoRules();
  for (const command of ['cp notes/log.txt \\\r\n  config/prices.json', 'echo 9 | tee \\\r\n  config/prices.json', 'git push \\\r\n  origin main', 'git add -A\r\ngit push origin main\r\n']) assert.equal(bash(dir, command), 'deny', JSON.stringify(command));
  assert.equal(bash(dir, 'cp config/prices.json \\\r\n  notes/log.txt'), 'allow', 'control');
});

test('a page written into a file is let through whatever stands around that one command; errors sent to a file are no page', async () => {
  const { dir } = await pricesRule();
  const page = Array.from({ length: 1700 }, (_, i) => `<item>w${i}</item>`).join('\n'), script = `${Array.from({ length: 1700 }, (_, i) => `echo ${i} > notes/f${i}.txt`).join('\n')}\necho 9 > config/prices.json`;
  for (const command of [`cat > notes/p.xml <<'EOF' || exit 1\n${page}\nEOF`, `(cd notes && cat > p.xml <<'EOF'\n${page}\nEOF\n)`, `cat > \${OUT}/p.xml <<'EOF'\n${page}\nEOF`, `cat > notes/p.xml 2>/dev/null <<'EOF'\n${page}\nEOF`, `if [ ! -f notes/p.xml ]; then cat > notes/p.xml <<'EOF'\n${page}\nEOF\nfi`])
    assert.equal(bash(dir, command), 'allow', command.split('\n')[0]);
  for (const first of ["cat 2> notes/err.log <<'EOF'", "cat 2>> notes/err.log <<'EOF'", "cat <<'EOF' 3> notes/x"]) assert.equal(bash(dir, `{\n${first}\n${script}\nEOF\n} | bash`), 'deny', first);
});

test('a long command is read once, however many rules ask about it', async () => {
  const { runsCommand } = await import('../src/core/shell.mjs');
  const command = `cat > notes/p.txt <<'EOF'\n${'x=$((y << a)); b | c\n'.repeat(15_000)}EOF\necho 9 > config/prices.json`;
  const time = (f) => { const t = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t) / 1e6; };
  const one = time(() => runsCommand(command, 'tool0 deploy')), rest = time(() => { for (let i = 1; i < 40; i++) runsCommand(command, `tool${i} deploy`); });
  assert.ok(rest < one * 12 + 200, `the first rule took ${one.toFixed()} ms, the other 39 together ${rest.toFixed()} ms`);
});
