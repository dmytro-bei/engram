// Rules written down in code, kept in the project's own instruction files, and delivered in time.
// Driven through the real hook entry point, like scenarios.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpProject, hook, ctxOf, decisionOf, git, engramBytes, rememberAsClaude, engine, transcript } from './helpers.mjs';

const start = (dir, s, source = 'startup') => hook(dir, 'SessionStart', { session_id: s, source });
const say = (dir, s, prompt, extra = {}) => hook(dir, 'UserPromptSubmit', { session_id: s, prompt, ...extra });
const pre = (dir, s, tool, input, id) => hook(dir, 'PreToolUse', { session_id: s, tool_name: tool, tool_input: input, tool_use_id: id || `t-${Math.random()}` });
const told = (r) => ctxOf(r) || r.json?.hookSpecificOutput?.permissionDecisionReason || '';
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const all = (E, dir) => E.load(dir).memories;

test('capture: the hook writes a lasting rule down from the user\'s own sentence, with why, where and until when', async () => {
  const dir = tmpProject({ files: { 'web/billing/invoice.ts': 'export {};\n', 'web/cart.ts': 'export {};\n' } });
  git(dir, 'branch', 'feature/redesign');
  const E = await engine(dir);
  start(dir, 'A');
  const ctx = ctxOf(say(dir, 'A', 'Fix the cart total. Also, leave web/billing alone until feature/redesign is merged, because the redesign rewrites it.'));
  assert.match(ctx, /wrote this down itself/);
  const rec = all(E, dir).find((m) => m.source.role === 'user');
  assert.equal(rec.lifecycle.state, 'candidate', 'not in force while Claude can still dismiss it');
  assert.equal(rec.type, 'temporary_constraint');
  assert.equal(rec.reason, 'the redesign rewrites it');
  assert.equal(rec.statement, 'Leave web/billing alone until feature/redesign is merged', 'the rule without the words around it; the whole sentence is the quote');
  assert.deepEqual(rec.scope.paths, ['web/billing/**']);
  assert.deepEqual(rec.enforce, { kind: 'protect_path', paths: ['web/billing/**'] });
  assert.deepEqual(rec.expires, [{ kind: 'branch_merged', branch: 'feature/redesign', into: null }].map((e) => rec.expires[0].into === undefined ? { kind: e.kind, branch: e.branch } : e));
  assert.equal(rec.source.quote, 'leave web/billing alone until feature/redesign is merged, because the redesign rewrites it.');
  // While it waits it does not stop anything.
  assert.equal(decisionOf(pre(dir, 'A', 'Edit', { file_path: path.join(dir, 'web/billing/invoice.ts'), old_string: 'export', new_string: 'x' })), 'allow');
  assert.equal(hook(dir, 'Stop', { session_id: 'A' }).json, null, 'complete: no extra turn is spent on it');
  const kept = all(E, dir).find((m) => m.id === rec.id);
  assert.equal(kept.lifecycle.state, 'active');
  // The next session knows it, and the first break is a reminder (the user did not ask to block).
  const ctxB = ctxOf(start(dir, 'B'));
  assert.match(ctxB, /Scoped memories.*web\/billing\/\*\* \(1\)/);
  // It ends when git says the branch was merged, squash merges included.
  git(dir, 'checkout', '-q', 'feature/redesign');
  fs.writeFileSync(path.join(dir, 'web/billing/invoice.ts'), 'export const v = 2;\n');
  git(dir, 'commit', '-qam', 'redesign billing');
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'merge', '-q', '--squash', 'feature/redesign');
  git(dir, 'commit', '-qm', 'Redesign billing');
  assert.match(ctxOf(start(dir, 'C')), new RegExp(`\\[${rec.id}\\] EXPIRED[\\s\\S]*squash-merged`));
});

test('capture: questions, one-off instructions and chores are not rules; a secret is never written down', async () => {
  const dir = tmpProject();
  const E = await engine(dir);
  start(dir, 'A');
  for (const p of ['who decided that we never use tabs?', 'Please don\'t commit yet', 'Use a map instead of a loop here', 'that test never passes on CI',
    'Chores:\n1. bump deps\n2. never mind the warnings\n3. run the tests', 'wait until I confirm before deleting anything', 'fix the flaky test and never mind the lint errors']) {
    say(dir, 'A', p);
    assert.equal(all(E, dir).length, 0, p);
  }
  const secret = ['hunter', '2Xq', '9!'].join('');
  say(dir, 'A', `From now on always log in with the admin account, the password is ${secret}`);
  assert.equal(all(E, dir).length, 0);
  assert.doesNotMatch(engramBytes(dir), new RegExp(secret.replace(/[!]/g, '\\$&')));
});

test('capture: Claude completes the record by id, records it in its own words without a duplicate, or dismisses it', async () => {
  const dir = tmpProject();
  const E = await engine(dir);
  start(dir, 'A');
  // 1. Completed by id: same record, more fields, still the user's own words.
  const said = 'From now on every database change goes through a migration file.';
  say(dir, 'A', said);
  const first = all(E, dir)[0];
  const r = await rememberAsClaude(dir, { id: first.id, reason: 'Schema drift between environments', scope: { keywords: ['database', 'migration'] } }, [said], 'A');
  assert.match(r.text, new RegExp(`This completes ${first.id}`));
  assert.match(r.post, /stays the user's explicit|matched the user's own words/);
  const done = all(E, dir).filter((m) => m.lifecycle.state === 'active');
  assert.equal(done.length, 1);
  assert.equal(done[0].reason, 'Schema drift between environments');
  assert.equal(done[0].source.authority, 'explicit');
  assert.equal(done[0].source.quote, 'From now on every database change goes through a migration file.');
  assert.equal(all(E, dir).length, 1, 'the provisional record is gone, not left beside it');
  // 2. Claude calls remember on its own for a sentence the hook already wrote down: one record.
  const said2 = 'We decided to keep all dates in UTC because the reports mix time zones.';
  say(dir, 'A', said2);
  assert.equal(all(E, dir).length, 2);
  await rememberAsClaude(dir, { type: 'decision', subject: 'dates', statement: 'Keep all dates in UTC', reason: 'Reports mix time zones', quote: 'We decided to keep all dates in UTC' }, [said2], 'A');
  const utc = all(E, dir).filter((m) => /UTC/.test(m.statement));
  assert.equal(utc.length, 1);
  assert.equal(utc[0].statement, 'Keep all dates in UTC');
  assert.equal(utc[0].source.authority, 'explicit');
  // 3. Dismissed: nothing of it remains.
  say(dir, 'A', 'Never use the staging database for demos.');
  const third = all(E, dir).find((m) => /staging/.test(m.statement));
  assert.match(E.dismissOp({ id: third.id }, { cwd: dir }), /Dismissed/);
  assert.equal(hook(dir, 'Stop', { session_id: 'A' }).json, null);
  assert.doesNotMatch(engramBytes(dir), /staging database/);
  // 4. Not answered at all: kept as written when the next message arrives.
  say(dir, 'A', 'Always run the linter before committing.');
  const fourth = all(E, dir).find((m) => /linter/.test(m.statement));
  assert.equal(fourth.lifecycle.state, 'candidate');
  const next = ctxOf(say(dir, 'A', 'now rename the helper'));
  assert.match(next, new RegExp(`\\[${fourth.id}\\].*is now a rule in force`));
  assert.equal(all(E, dir).find((m) => m.id === fourth.id).lifecycle.state, 'active');
  // Restating a rule that is in force does not write it down again.
  say(dir, 'A', 'Always run the linter before committing.');
  assert.equal(all(E, dir).filter((m) => /linter/.test(m.statement)).length, 1);
});

test('capture: end conditions read from the sentence (date, tag, an end no code can check)', async () => {
  const dir = tmpProject();
  const E = await engine(dir);
  start(dir, 'A');
  say(dir, 'A', 'Keep the old checkout API until 2031-03-01.');
  say(dir, 'A', 'Never bump the SDK until v3.0.0 is tagged.');
  say(dir, 'A', 'Always keep the legacy export working until the client signs off.');
  hook(dir, 'Stop', { session_id: 'A' });
  const by = (re) => all(E, dir).find((m) => re.test(m.statement));
  assert.equal(by(/checkout API/).expires[0].kind, 'date');
  assert.match(by(/checkout API/).expires[0].at, /^2031-0[23]-/);
  assert.deepEqual(by(/SDK/).expires[0], { kind: 'tag_exists', tag: 'v3.0.0' });
  assert.deepEqual(by(/legacy export/).expires[0], { kind: 'manual', text: 'the client signs off' });
  // A tag ends the rule the moment it exists: the command that made it is followed by a check.
  git(dir, 'tag', 'v3.0.0');
  const after = hook(dir, 'PostToolUse', { session_id: 'A', tool_name: 'Bash', tool_input: { command: 'git tag v3.0.0' }, tool_response: { stdout: '', stderr: '' } });
  assert.match(ctxOf(after), new RegExp(`\\[${by(/SDK/).id}\\] is now expired.*tag v3\\.0\\.0 exists`));
  assert.equal(by(/legacy export/).lifecycle.state, 'active', 'an end no code can check never expires by itself');
  assert.match(E.rulesOp({}, { cwd: dir }), /Ends: until the client signs off/);
});

test('hands-off rules: the folder is derived from the words, or the user is asked once', async () => {
  const dir = tmpProject({ files: { 'services/billing/charge.py': 'x = 1\n', 'apps/admin/billing/ui.ts': '', 'services/ledger/post.py': '' } });
  const E = await engine(dir);
  // One folder has that name: the rule becomes a path rule without anyone spelling the path.
  const said = 'never touch ledger, finance owns it';
  const r = await rememberAsClaude(dir, { type: 'constraint', subject: 'ledger', statement: 'Never touch ledger', reason: 'Finance owns it', quote: said }, [said]);
  assert.match(r.text, /derived what it protects from the words \(services\/ledger\/\*\*\)/);
  assert.deepEqual(all(E, dir).find((m) => m.id === r.id).enforce, { kind: 'protect_path', paths: ['services/ledger/**'] });
  // Two folders have that name: nothing is guessed. Claude is told to ask which one.
  const said2 = 'leave billing alone';
  const r2 = await rememberAsClaude(dir, { type: 'constraint', subject: 'billing', statement: 'Leave billing alone', quote: said2 }, [said2]);
  assert.match(r2.text, /hands-off rule, but the words do not settle which folder[\s\S]*services\/billing[\s\S]*Ask the user once/);
  assert.equal(all(E, dir).find((m) => m.id === r2.id).enforce, null);
  // The answer completes the same record.
  const r3 = await rememberAsClaude(dir, { id: r2.id, enforce: { kind: 'protect_path', paths: ['services/billing/**'] } }, [said2, 'the one under services']);
  assert.match(r3.text, /^id: /);
  const fixed = all(E, dir).find((m) => m.id === r2.id);
  assert.deepEqual(fixed.enforce.paths, ['services/billing/**']);
  assert.equal(fixed.askFolder, undefined);
  // Said in passing: the hook writes it down and the turn does not end before someone asks which folder.
  start(dir, 'H');
  say(dir, 'H', 'From now on the reports folder is frozen.');
  const stop = hook(dir, 'Stop', { session_id: 'H' });
  assert.equal(stop.json?.decision, 'block');
  assert.match(stop.json.reason, /hands-off rule[\s\S]*Ask the user once which folder/);
  assert.equal(hook(dir, 'Stop', { session_id: 'H' }).json, null, 'asked once, never twice');
  // A rule about how to change something is not a hands-off rule.
  const r4 = await rememberAsClaude(dir, { type: 'convention', subject: 'api', statement: 'Never change the public API signature without a changelog entry', quote: 'never change the public API signature without a changelog entry' }, ['never change the public API signature without a changelog entry']);
  assert.doesNotMatch(r4.text, /hands-off rule/);
});

test('accepted proposal: "yes, do that" after Claude proposed a lasting rule is captured and traced', async () => {
  const dir = tmpProject();
  const E = await engine(dir);
  start(dir, 'A');
  const proposal = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'The repo has two lockfiles. Should I switch to pnpm for all package scripts from now on and delete package-lock.json?' }] } };
  const tp = transcript(dir, ['clean up the lockfiles'], [proposal]);
  const ctx = ctxOf(say(dir, 'A', 'yes, do that', { transcript_path: tp }));
  assert.match(ctx, /the user just agreed to what you put to them \("Should I switch to pnpm for all package scripts from now on/);
  const stop = hook(dir, 'Stop', { session_id: 'A' });
  assert.equal(stop.json?.decision, 'block', 'nothing was recorded: asked once at the end of the turn');
  assert.match(stop.json.reason, /the user agreed to what you proposed/);
  // The rule is what Claude proposed; the user's "yes" is the quote. Traced through both.
  const E2 = E.rememberOp({ type: 'convention', subject: 'package-manager', statement: 'Use pnpm for all package scripts', quote: 'yes, do that' }, { cwd: dir });
  const tp2 = transcript(dir, ['clean up the lockfiles'], [proposal, { type: 'user', message: { role: 'user', content: 'yes, do that' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Recording that.' }] } }]);
  const post = hook(dir, 'PostToolUse', { session_id: 'A', tool_name: 'mcp__plugin_engram_engram__remember', tool_input: { type: 'convention', statement: 'Use pnpm for all package scripts', quote: 'yes, do that' }, tool_response: [{ type: 'text', text: E2.text }], transcript_path: tp2 });
  assert.match(ctxOf(post), /is what the user agreed to — stored as the user's explicit convention/);
  assert.equal(all(E, dir).find((m) => m.id === E2.id).source.authority, 'explicit');
  // A "yes" does not vouch for something Claude never proposed.
  const E3 = E.rememberOp({ type: 'convention', subject: 'deploys', statement: 'Deploy to production every Friday afternoon', quote: 'yes, do that' }, { cwd: dir });
  const post3 = hook(dir, 'PostToolUse', { session_id: 'A', tool_name: 'mcp__plugin_engram_engram__remember', tool_input: { type: 'convention', statement: 'Deploy to production every Friday afternoon', quote: 'yes, do that' }, tool_response: [{ type: 'text', text: E3.text }], transcript_path: tp2 });
  assert.match(ctxOf(post3), /could not be traced to the user's own words/);
  // An ordinary "yes" to an ordinary question costs nothing.
  const tp4 = transcript(dir, ['run them'], [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Should I run the tests now?' }] } }]);
  assert.doesNotMatch(ctxOf(say(dir, 'A', 'yes', { transcript_path: tp4 })), /agreed to what you put/);
  assert.equal(hook(dir, 'Stop', { session_id: 'A' }).json, null);
});

test('correction: "I told you…" counts the rule it is about as broken again, in code, and makes it block', async () => {
  const dir = tmpProject({ files: { 'db/migrations/001.sql': 'create table a();\n' } });
  const E = await engine(dir);
  const said = 'never edit db/migrations by hand';
  const r = await rememberAsClaude(dir, { type: 'constraint', subject: 'migrations', statement: 'Never edit existing files in db/migrations', quote: said, enforce: { kind: 'protect_path', paths: ['db/migrations/**'] } }, [said]);
  start(dir, 'A');
  const ctx = ctxOf(say(dir, 'A', 'I told you not to edit the migrations in db/migrations, you did it again'));
  assert.match(ctx, new RegExp(`counted this as \\[${r.id}\\].*being broken again \\(1x\\).*is blocked`));
  assert.equal(all(E, dir).length, 1, 'the complaint is not written down as a second rule');
  assert.equal(hook(dir, 'Stop', { session_id: 'A' }).json, null);
  assert.equal(decisionOf(pre(dir, 'A', 'Edit', { file_path: path.join(dir, 'db/migrations/001.sql'), old_string: 'a', new_string: 'b' })), 'deny');
});

test('typed commands are carried out by the hook itself: remember, rules, why, end', async () => {
  const dir = tmpProject({ files: { 'CLAUDE.md': '# Project\n- Run the tests with `npm test`.\n' } });
  const E = await engine(dir);
  start(dir, 'A');
  const out = ctxOf(say(dir, 'A', '/engram:remember use pnpm, not npm, because the lockfile is pnpm-lock.yaml'));
  assert.match(out, /carried out \/engram:remember itself[\s\S]*Remembered:[\s\S]*why: the lockfile is pnpm-lock\.yaml/);
  const rec = all(E, dir).find((m) => m.source.role === 'user');
  assert.equal(rec.lifecycle.state, 'active', 'the user asked in so many words: in force at once');
  assert.equal(rec.source.authority, 'explicit');
  assert.deepEqual(rec.enforce, { kind: 'forbid_command', commands: ['npm'] });
  // The written line that still said npm was replaced where it stood.
  assert.match(out, /CLAUDE\.md:2 now reads/);
  assert.equal(read(dir, 'CLAUDE.md'), '# Project\n- Use pnpm, not npm. Why: the lockfile is pnpm-lock.yaml.\n');
  assert.equal(hook(dir, 'Stop', { session_id: 'A' }).json, null);
  const rules = ctxOf(say(dir, 'A', '/engram:rules'));
  assert.match(rules, /1 rule in force:[\s\S]*Why: the lockfile is pnpm-lock\.yaml[\s\S]*Said by: test \(per git config\)[\s\S]*Applies to: the whole project/);
  assert.match(ctxOf(say(dir, 'A', `/engram:why ${rec.id}`)), /authority explicit/);
  assert.match(ctxOf(say(dir, 'A', `/engram:end ${rec.id}`)), /Retired/);
  assert.equal(all(E, dir).find((m) => m.id === rec.id).lifecycle.state, 'retired');
  // A secret typed into the command is refused, not stored.
  const tok = ['ghp_', 'A1b2C3d4E5f6G7h8I9j0', 'K1l2M3n4'].join('');
  assert.match(ctxOf(say(dir, 'A', `/engram:remember always push with token ${tok}`)), /refused to store this/);
  assert.doesNotMatch(engramBytes(dir), new RegExp(tok));
});

test('contradiction: two rules that cannot both hold are named at save time and until someone settles it', async () => {
  const dir = tmpProject();
  const E = await engine(dir);
  const a = await rememberAsClaude(dir, { type: 'procedure', subject: 'tests', statement: 'Run the unit tests with `npm test` before every commit', quote: 'run the unit tests with npm test before every commit' }, ['run the unit tests with npm test before every commit']);
  const said = 'do not run npm in this repo';
  const b = await rememberAsClaude(dir, { type: 'constraint', subject: 'no-npm', statement: 'Do not run npm in this repo', quote: said, enforce: { kind: 'forbid_command', commands: ['npm'] } }, [said]);
  assert.match(b.text, new RegExp(`\\[${b.id}\\].*CONTRADICTS \\[${a.id}\\][\\s\\S]*Both are in force until this is settled`));
  assert.match(ctxOf(start(dir, 'B')), /Rules that contradict each other and were never settled:/);
  assert.match(E.keepOp({ id: b.id, alongside: a.id }, { cwd: dir }), /both stand/);
  assert.doesNotMatch(ctxOf(start(dir, 'C')), /contradict each other/);
});

test('written lines: a line naming a script follows a committed rename; an uncommitted move is flagged with where it went', async () => {
  const dir = tmpProject({ files: { 'CLAUDE.md': '# Ops\n\n- Deploy with `./scripts/deploy.sh staging` only.\n- Never edit `config/prices.json` by hand.\n', 'scripts/deploy.sh': '#!/bin/sh\necho deploy\n', 'config/prices.json': '{}\n' } });
  const E = await engine(dir);
  start(dir, 'A');
  const line = all(E, dir).find((m) => /deploy\.sh/.test(m.statement));
  assert.deepEqual(line.evidence, [{ kind: 'file_exists', path: 'scripts/deploy.sh' }], 'the line depends on the script it names');
  // Moved but not committed: nothing is rewritten on a guess; Claude is told where it went.
  git(dir, 'mv', 'scripts/deploy.sh', 'scripts/release.sh');
  const b = ctxOf(start(dir, 'B'));
  assert.match(b, new RegExp(`\\[${line.id}\\] NEEDS VERIFICATION[\\s\\S]*scripts/deploy\\.sh no longer exists \\(renamed to scripts/release\\.sh\\)`));
  assert.match(read(dir, 'CLAUDE.md'), /deploy\.sh staging/);
  // Committed: git is sure, so the line is corrected where it stands and nothing else in the file moves.
  git(dir, 'commit', '-qm', 'rename deploy script');
  const c = start(dir, 'C');
  assert.match(ctxOf(c), /CLAUDE\.md:3 named `scripts\/deploy\.sh`, which git shows was renamed to `scripts\/release\.sh`\. ENGRAM updated the line/);
  assert.match(c.json.systemMessage, /ENGRAM updated CLAUDE\.md/);
  assert.equal(read(dir, 'CLAUDE.md'), '# Ops\n\n- Deploy with `./scripts/release.sh staging` only.\n- Never edit `config/prices.json` by hand.\n');
  const now = all(E, dir).find((m) => m.id === line.id);
  assert.equal(now.lifecycle.state, 'active');
  assert.match(now.statement, /release\.sh/);
  assert.doesNotMatch(ctxOf(start(dir, 'D')), /NEEDS VERIFICATION|updated the line/, 'settled: not brought up again');
  assert.equal(all(E, dir).filter((m) => /release\.sh/.test(m.statement) && m.lifecycle.state === 'active').length, 1);
});

test('new files: the first write in a folder with rules of its own is held once, with those rules as the reason', async () => {
  const dir = tmpProject({ files: {
    '.claude/rules/api.md': '---\npaths:\n  - "api/**"\n---\n# API rules\n\n- Always return errors as RFC 7807 problem+json.\n- Never log request bodies.\n',
    'web/CLAUDE.md': '- Use Tailwind utility classes, never inline styles.\n',
    'api/users.ts': 'export {};\n',
  } });
  const E = await engine(dir);
  start(dir, 'A');
  assert.deepEqual(all(E, dir).find((m) => /7807/.test(m.statement)).scope.paths, ['api/**'], 'front-matter paths scope the rules file');
  const create = { file_path: path.join(dir, 'api/orders.ts'), content: 'export {};\n' };
  const held = pre(dir, 'A', 'Write', create, 'w1');
  assert.equal(decisionOf(held), 'deny');
  assert.match(told(held), /held this change once, before it ran[\s\S]*RFC 7807[\s\S]*Never log request bodies[\s\S]*repeat the same call/);
  assert.doesNotMatch(told(held), /Tailwind/);
  assert.equal(decisionOf(pre(dir, 'A', 'Write', create, 'w1')), 'deny', 'the same delivery of the held call stays held');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', create, 'w2')), 'allow', 'the retry goes through');
  assert.equal(decisionOf(pre(dir, 'A', 'Write', { file_path: path.join(dir, 'api/items.ts'), content: '' }, 'w3')), 'allow', 'once per session, not once per file');
  // An existing file: Claude Code has already loaded the folder's rules when it read it.
  assert.equal(decisionOf(pre(dir, 'B', 'Edit', { file_path: path.join(dir, 'api/users.ts'), old_string: 'export', new_string: 'x' })), 'allow');
  // A new file under a nested CLAUDE.md is held too; a folder without rules is not.
  assert.match(told(pre(dir, 'B', 'Write', { file_path: path.join(dir, 'web/Card.tsx'), content: '' })), /Tailwind/);
  assert.equal(decisionOf(pre(dir, 'B', 'Write', { file_path: path.join(dir, 'docs/notes.md'), content: '' })), 'allow');
  // Holds are not violations and can be switched off.
  assert.equal(E.load(dir).counters.blockedActions, 0);
  assert.equal(E.load(dir).counters.holds, 2);
  assert.match(E.configOp({}, { cwd: dir }), /holdFirstWrite = true/);
  assert.equal(E.configOp({ key: 'holdFirstWrite', value: 'off' }, { cwd: dir }), 'holdFirstWrite = false');
  assert.match(E.configOp({ key: 'holdFirstWrite', value: 'maybe' }, { cwd: dir }), /takes on or off/);
  assert.match(E.configOp({ key: 'nope', value: '1' }, { cwd: dir }), /no setting named nope/);
  assert.equal(decisionOf(pre(dir, 'C', 'Write', { file_path: path.join(dir, 'api/new.ts'), content: '' })), 'allow');
});

test('first session: the person at the keyboard is told once what ENGRAM read; later sessions are quiet', () => {
  const dir = tmpProject({ files: { 'CLAUDE.md': '- Never commit `.env` files.\n- Use pnpm for scripts.\n' } });
  const first = start(dir, 'A');
  assert.match(first.json.systemMessage, /ENGRAM is on for this project\. It read CLAUDE\.md and tracks 2 of their instruction lines; the files were not changed\./);
  assert.equal(start(dir, 'B').json.systemMessage, undefined);
  assert.equal(read(dir, 'CLAUDE.md'), '- Never commit `.env` files.\n- Use pnpm for scripts.\n');
});

test('idle rules are pointed out after 20 sessions, never retired on a guess', async () => {
  const dir = tmpProject({ files: { 'web/a.ts': '' } });
  const E = await engine(dir);
  const said = 'in web we use Tailwind utility classes';
  const r = await rememberAsClaude(dir, { type: 'convention', subject: 'styling', statement: 'Use Tailwind utility classes', scope: { paths: ['web/**'] } }, [said]);
  start(dir, 's0');
  const { transact } = await import('../src/core/store.mjs');
  transact(dir, (d) => { d.memories.find((m) => m.id === r.id).idle = 19; });
  assert.match(ctxOf(start(dir, 's20')), new RegExp(`\\[${r.id}\\] has not come up in 20 sessions[\\s\\S]*/engram:end ${r.id}`));
  assert.doesNotMatch(ctxOf(start(dir, 's21')), /has not come up/, 'pointed out once, not every session');
  assert.equal(all(E, dir).find((m) => m.id === r.id).lifecycle.state, 'active');
  // Coming up resets the count; resume and compact are not new sessions.
  pre(dir, 's21', 'Read', { file_path: path.join(dir, 'web/a.ts') });
  start(dir, 's22');
  assert.equal(all(E, dir).find((m) => m.id === r.id).idle, 0);
  start(dir, 's22', 'compact');
  assert.equal(all(E, dir).find((m) => m.id === r.id).idle, 0);
});
