// Lessons from command pairs, the commit check, team sharing through git, lines changed back,
// the optional generated views, and the extra secret detectors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpProject, hook, ctxOf, decisionOf, git, engramBytes, rememberAsClaude, engine, PLUGIN } from './helpers.mjs';

const CLI = path.join(PLUGIN, 'src', 'cli.mjs');
const cli = (dir, args, input) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, input, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
const start = (dir, s, source = 'startup') => hook(dir, 'SessionStart', { session_id: s, source });
const pre = (dir, s, tool, input, id) => hook(dir, 'PreToolUse', { session_id: s, tool_name: tool, tool_input: input, tool_use_id: id || `t-${Math.random()}` });
const told = (r) => ctxOf(r) || r.json?.hookSpecificOutput?.permissionDecisionReason || '';
const ran = (dir, s, command, stdout = 'ok') => hook(dir, 'PostToolUse', { session_id: s, tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '' } });
const failed = (dir, s, command, error) => hook(dir, 'PostToolUseFailure', { session_id: s, tool_name: 'Bash', tool_input: { command }, error });
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const lessons = (E, dir) => E.load(dir).memories.filter((m) => m.type === 'lesson');

test('lessons: one form failed and another worked; the failing form is held once next time, and a wrong lesson retires itself', async () => {
  const dir = tmpProject({ files: { 'package.json': '{"scripts":{"test":"vitest"}}', 'pnpm-lock.yaml': '' } });
  const E = await engine(dir);
  start(dir, 'L1');
  failed(dir, 'L1', 'npm test', 'Exit code 1\nnpm ERR! Missing script: "test"');
  const learned = ran(dir, 'L1', 'pnpm test', '12 passed');
  const [lesson] = lessons(E, dir);
  assert.match(ctxOf(learned), new RegExp(`ENGRAM learned which way works here: \\[${lesson.id}\\] Use \`pnpm test\`, not \`npm test\``));
  assert.deepEqual(lesson.enforce, { kind: 'avoid_command', commands: ['npm test'], instead: 'pnpm test', needs: ['pnpm'] });
  assert.equal(lesson.source.authority, 'observed', 'a lesson is never the user\'s word');
  // Next session: held before it runs (context added by a pre-tool hook would arrive with the result).
  const held = pre(dir, 'L2', 'Bash', { command: 'npm test' }, 'a1');
  assert.equal(decisionOf(held), 'deny');
  assert.match(told(held), /held this command once, before it ran[\s\S]*Known to fail here:[\s\S]*Use `pnpm test`, not `npm test`/);
  assert.equal(decisionOf(pre(dir, 'L2', 'Bash', { command: 'npm test' }, 'a2')), 'allow', 'held once: the repeat goes through');
  assert.equal(decisionOf(pre(dir, 'L3', 'Bash', { command: 'pnpm test' })), 'allow', 'the working form is never held');
  assert.equal(E.load(dir).counters.blockedActions, 0, 'a hold is not a violation');
  // The way it warned about works after all: the lesson was wrong and takes itself back.
  assert.match(ctxOf(ran(dir, 'L2', 'npm test')), new RegExp(`ENGRAM retired \\[${lesson.id}\\]`));
  assert.equal(lessons(E, dir)[0].lifecycle.state, 'retired');
  assert.equal(decisionOf(pre(dir, 'L4', 'Bash', { command: 'npm test' })), 'allow');
});

test('lessons: words inserted into the same command are the lesson; a failure the exit code hides is still seen', async () => {
  const dir = tmpProject({ files: { 'tests/test_a.py': '' } });
  const E = await engine(dir);
  start(dir, 'I1');
  // Exit code 0, but nothing ran: the output says so.
  ran(dir, 'I1', 'pytest tests/', '============ no tests ran in 0.01s ============');
  const ok = ran(dir, 'I1', 'PYTHONPATH=src pytest tests/', '4 passed');
  const [lesson] = lessons(E, dir);
  assert.ok(lesson, 'learned from output, not from an exit code');
  assert.match(ctxOf(ok), /ENGRAM learned which way works here/);
  assert.match(lesson.statement, /PYTHONPATH=src pytest tests\//);
  assert.deepEqual(lesson.enforce.commands, ['pytest tests/']);
  assert.equal(decisionOf(pre(dir, 'I2', 'Bash', { command: 'pytest tests/' })), 'deny');
  assert.equal(decisionOf(pre(dir, 'I3', 'Bash', { command: 'PYTHONPATH=src pytest tests/' })), 'allow', 'the form that has the inserted words is not held');
  assert.doesNotMatch(engramBytes(dir), /no tests ran in 0\.01s/, 'raw output is never stored');
});

test('lessons: two commands linked only by the kind of task are a likely lesson, asked about once and dropped if nobody confirms', async () => {
  const dir = tmpProject({ files: { Makefile: 'test:\n\techo ok\n' } });
  const E = await engine(dir);
  start(dir, 'M1');
  failed(dir, 'M1', 'npm test', 'Exit code 254\nnpm ERR! enoent Could not read package.json');
  const maybe = ran(dir, 'M1', 'make test');
  const [rec] = E.load(dir).memories;
  assert.match(ctxOf(maybe), new RegExp(`noticed a likely lesson: \\[${rec.id}\\][\\s\\S]*not in force yet`));
  assert.equal(rec.lifecycle.state, 'candidate');
  assert.equal(decisionOf(pre(dir, 'M1', 'Bash', { command: 'npm test' })), 'allow', 'a likely lesson holds nothing');
  const stop = hook(dir, 'Stop', { session_id: 'M1' });
  assert.equal(stop.json?.decision, 'block');
  assert.match(stop.json.reason, new RegExp(rec.id));
  assert.equal(hook(dir, 'Stop', { session_id: 'M1' }).json, null, 'asked once');
  assert.match(ctxOf(start(dir, 'M2')), /Likely lessons nobody confirmed \(shown this once more, then dropped\)/);
  start(dir, 'M3');
  assert.equal(E.load(dir).memories.length, 0, 'dropped, not left to pile up');
  // Confirmed: in force, and held like any other lesson.
  failed(dir, 'M3', 'npm test', 'Exit code 254\nnpm ERR! enoent Could not read package.json');
  ran(dir, 'M3', 'make test');
  const [again] = E.load(dir).memories;
  assert.match(E.keepOp({ id: again.id }, { cwd: dir }), /is now in force/);
  assert.equal(decisionOf(pre(dir, 'M4', 'Bash', { command: 'npm test' })), 'deny');
});

test('check: a diff is held against the rules in force, with who said each one and the lines that break it', async () => {
  const dir = tmpProject({ files: { 'src/app.js': 'const a = 1;\n', 'db/migrations/001.sql': 'create table a();\n', 'docs/a.md': 'a\n' } });
  const E = await engine(dir);
  const s1 = 'never use console.log in src, use the logger';
  const log = await rememberAsClaude(dir, { type: 'constraint', subject: 'logging', statement: 'Never use console.log in src; use the logger', reason: 'Logs must be structured', quote: s1, scope: { paths: ['src/**'] }, enforce: { kind: 'forbid_content', contains: ['console.log('], paths: ['src/**'] } }, [s1]);
  const s2 = 'never edit db/migrations by hand';
  const mig = await rememberAsClaude(dir, { type: 'constraint', subject: 'migrations', statement: 'Never edit existing files in db/migrations', quote: s2, enforce: { kind: 'protect_path', paths: ['db/migrations/**'] } }, [s2]);
  assert.deepEqual(E.checkOp({}, { cwd: dir }), { text: 'engram: nothing to check (no changes in the diff).', code: 0 });
  fs.writeFileSync(path.join(dir, 'docs/a.md'), 'b\n');
  git(dir, 'add', '-A');
  assert.equal(E.checkOp({}, { cwd: dir }).code, 0, 'a change no rule is about passes');
  fs.writeFileSync(path.join(dir, 'src/app.js'), 'const a = 1;\nconsole.log(a);\nlogger.info(a); // not console.logger\n');
  fs.writeFileSync(path.join(dir, 'db/migrations/001.sql'), 'create table b();\n');
  git(dir, 'add', '-A');
  const res = cli(dir, ['check']);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /engram: 2 rules are broken by these changes\./);
  assert.match(res.stdout, new RegExp(`✗ Never use console\\.log in src; use the logger \\(id: ${log.id}\\)\\n    why: Logs must be structured\\n    said by: test \\(per git config\\), recorded \\d{4}-\\d\\d-\\d\\d\\n    broken by: src/app\\.js:2: console\\.log\\(a\\);\\n`));
  assert.doesNotMatch(res.stdout, /src\/app\.js:3/);
  assert.match(res.stdout, new RegExp(`✗ Never edit existing files in db/migrations \\(id: ${mig.id}\\)[\\s\\S]*broken by: db/migrations/001\\.sql: file is changed`));
  // The same from a diff on stdin (a CI step, a review of someone else's branch).
  const piped = cli(dir, ['check', '--diff', '-'], git(dir, 'diff', '--cached') + '\n');
  assert.equal(piped.status, 1);
  assert.match(piped.stdout, /2 rules are broken/);
  // As a git hook: the commit does not happen; --no-verify is the user's way through.
  assert.match(cli(dir, ['install-git-hook']).stdout, /installed \.git\/hooks\/pre-commit/);
  assert.match(cli(dir, ['install-git-hook']).stdout, /already installed/);
  const head = git(dir, 'rev-parse', 'HEAD');
  const commit = spawnSync('git', ['commit', '-m', 'break two rules'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(commit.status, 1);
  assert.match(commit.stdout + commit.stderr, /2 rules are broken/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  // A hook that is already there is someone else's: it is never overwritten.
  const other = tmpProject();
  fs.mkdirSync(path.join(other, '.git/hooks'), { recursive: true });
  fs.writeFileSync(path.join(other, '.git/hooks/pre-commit'), '#!/bin/sh\nnpm run lint\n');
  const refused = cli(other, ['install-git-hook']);
  assert.notEqual(refused.status, 0);
  assert.equal(read(other, '.git/hooks/pre-commit'), '#!/bin/sh\nnpm run lint\n');
  // A rule that is only an unconfirmed inference is listed but never fails a commit.
  const soft = tmpProject({ files: { 'gen/out.js': 'x\n' } });
  const ES = await engine(soft);
  ES.rememberOp({ type: 'constraint', statement: 'Do not edit gen by hand', source: 'claude', enforce: { kind: 'protect_path', paths: ['gen/**'] } }, { cwd: soft });
  fs.writeFileSync(path.join(soft, 'gen/out.js'), 'y\n');
  git(soft, 'add', '-A');
  const softRes = ES.checkOp({}, { cwd: soft });
  assert.equal(softRes.code, 0);
  assert.match(softRes.text, /Do not edit gen by hand/);
});

test('team sharing: one committed file per rule; a teammate gets it at the next session, announced once with the author', async () => {
  const dir = tmpProject({ files: { 'a.txt': 'a\n' } });
  const E = await engine(dir);
  const said = 'always squash-merge pull requests, because the history must stay linear';
  const r = await rememberAsClaude(dir, { type: 'convention', subject: 'merging', statement: 'Always squash-merge pull requests', reason: 'The history must stay linear', quote: said }, [said]);
  E.rememberOp({ type: 'fact', statement: 'A guess Claude made about the cache', source: 'claude' }, { cwd: dir });
  assert.match(E.shareOp({}, { cwd: dir }), /Sharing is off/);
  assert.equal(git(dir, 'status', '--porcelain', '.engram'), '', 'off: nothing under .engram is visible to git');
  assert.match(E.shareOp({ mode: 'on' }, { cwd: dir }), /Sharing is on\. 1 rule file written/);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.engram/shared')), [`${r.id}.json`], 'a guess is not shared; one file per rule, so two people adding rules never conflict');
  const shared = JSON.parse(read(dir, `.engram/shared/${r.id}.json`));
  assert.equal(shared.by, 'test'); assert.equal(shared.statement, 'Always squash-merge pull requests'); assert.equal(shared.state, 'active');
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'share rules');
  assert.deepEqual(git(dir, 'ls-files', '.engram').split('\n'), ['.engram/.gitignore', `.engram/shared/${r.id}.json`], 'only the shared folder is committed');
  // A new rule is exported as it is recorded.
  const said2 = 'never force-push to main';
  const r2 = await rememberAsClaude(dir, { type: 'constraint', subject: 'push', statement: 'Never force-push to main', quote: said2, enforce: { kind: 'forbid_command', commands: ['git push --force'] } }, [said2]);
  assert.ok(fs.existsSync(path.join(dir, `.engram/shared/${r2.id}.json`)));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'another rule');

  const mate = fs.realpathSync(fs.mkdtempSync(path.join(path.dirname(dir), 'engram-mate-')));
  spawnSync('git', ['clone', '-q', dir, mate]);
  git(mate, 'config', 'user.name', 'mate'); git(mate, 'config', 'user.email', 'mate@example.invalid');
  const first = start(mate, 'T1');
  assert.match(ctxOf(first), /git brought in 2 new rule\(s\) added by test/);
  assert.match(first.json.systemMessage, /git brought in 2 new rule\(s\) added by test/);
  assert.match(ctxOf(first), /Always squash-merge pull requests — why: The history must stay linear/);
  const EM = await engine(mate);
  const got = EM.load(mate).memories.find((m) => m.id === r2.id);
  assert.equal(got.source.role, 'team'); assert.equal(got.source.authority, 'written'); assert.equal(got.source.by, 'test');
  assert.equal(start(mate, 'T2').json.systemMessage, undefined, 'announced once');
  // It is enforced for the teammate like a written rule: reminder first, then a block.
  pre(mate, 'T2', 'Bash', { command: 'git push --force origin main' });
  assert.equal(decisionOf(pre(mate, 'T2', 'Bash', { command: 'git push --force origin main' })), 'deny');
  // The author ends a rule: the teammate's copy ends with the next pull.
  await engine(dir);
  E.retireOp({ id: r.id, reason: 'merge commits are fine now' }, { cwd: dir });
  assert.equal(JSON.parse(read(dir, `.engram/shared/${r.id}.json`)).state, 'retired');
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'retire rule');
  git(mate, 'pull', '-q');
  assert.match(start(mate, 'T3').json.systemMessage, /git brought in 1 ended by test/);
  assert.equal(EM.load(mate).memories.find((m) => m.id === r.id).lifecycle.state, 'retired');
  // A shared file carrying a secret is refused on the way in.
  const tok = ['ghp_', 'Z9y8X7w6V5u4T3s2R1q0', 'P9o8N7m6'].join('');
  fs.writeFileSync(path.join(mate, '.engram/shared/mem_deadbeef.json'), JSON.stringify({ id: 'mem_deadbeef', type: 'fact', statement: `Deploy with token ${tok}`, by: 'x', state: 'active', recorded: '2026-12-01' }));
  start(mate, 'T4');
  assert.equal(EM.load(mate).memories.some((m) => m.id === 'mem_deadbeef'), false);
  // Off again: local only.
  await engine(dir);
  assert.match(E.shareOp({ mode: 'off' }, { cwd: dir }), /Sharing is off/);
  assert.equal(fs.existsSync(path.join(dir, '.engram/shared')), false);
  assert.equal(read(dir, '.engram/.gitignore').includes('!shared/'), false);
});

test('changed back: lines Claude wrote that are gone again are raised once, from hashes only', async () => {
  const dir = tmpProject({ files: { 'src/a.js': 'const a = 1;\n' } });
  await engine(dir);
  start(dir, 'R1');
  const f = path.join(dir, 'src/a.js');
  const added = 'const a = 1;\nfunction total(items) {\n  return items.reduce((s, i) => s + i.price, 0);\n}\nexport const grand = total([]);\nexport const c = 3;\n';
  pre(dir, 'R1', 'Write', { file_path: f, content: added });
  fs.writeFileSync(f, added);
  hook(dir, 'PostToolUse', { session_id: 'R1', tool_name: 'Write', tool_input: { file_path: f, content: added }, tool_response: {} });
  hook(dir, 'Stop', { session_id: 'R1' });
  const kept = read(dir, '.engram/written.json');
  assert.doesNotMatch(kept, /reduce|total|grand/, 'no source text is stored, only hashes of lines');
  assert.match(kept, /"lines": \[\s*"[0-9a-f]{12}"/);
  assert.doesNotMatch(ctxOf(start(dir, 'R1b')), /Changed back/, 'still there: nothing to say');
  fs.writeFileSync(f, 'const a = 1;\n'); // someone takes it out again by hand
  const next = start(dir, 'R2');
  assert.match(ctxOf(next), /Changed back since an earlier session: 4 of the 4 lines Claude wrote in `src\/a\.js`/);
  assert.match(next.json.systemMessage, /lines Claude wrote in `src\/a\.js` were changed back/);
  assert.doesNotMatch(ctxOf(start(dir, 'R3')), /Changed back/, 'asked once');
  // Rewritten in a commit of the user's own: the same question, with the commit named.
  const g = path.join(dir, 'src/b.js');
  const body = 'export function fee(x) {\n  return x * 0.2;\n}\nexport const rate = 0.2;\n';
  pre(dir, 'R3', 'Write', { file_path: g, content: body });
  fs.writeFileSync(g, body);
  hook(dir, 'PostToolUse', { session_id: 'R3', tool_name: 'Write', tool_input: { file_path: g, content: body }, tool_response: {} });
  hook(dir, 'Stop', { session_id: 'R3' });
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'fees');
  start(dir, 'R4');
  fs.writeFileSync(g, 'export const rate = 0.25;\n');
  git(dir, 'commit', '-qam', 'simplify fees');
  assert.match(ctxOf(start(dir, 'R5')), /Changed back since an earlier session: 3 of the 3 lines Claude wrote in `src\/b\.js`[^\n]*in your commit [0-9a-f]{7} "simplify fees"/);
  assert.doesNotMatch(ctxOf(start(dir, 'R6')), /Changed back/);
  // One line of several reworded is ordinary editing, not a signal.
  const h = path.join(dir, 'src/c.js');
  const many = 'export function one(x) {\n  return x + 1;\n}\nexport function two(x) {\n  return x + 2;\n}\nexport const three = 3 * 1;\n';
  pre(dir, 'R6', 'Write', { file_path: h, content: many });
  fs.writeFileSync(h, many);
  hook(dir, 'PostToolUse', { session_id: 'R6', tool_name: 'Write', tool_input: { file_path: h, content: many }, tool_response: {} });
  hook(dir, 'Stop', { session_id: 'R6' });
  fs.writeFileSync(h, many.replace('3 * 1', '3'));
  assert.doesNotMatch(ctxOf(start(dir, 'R7')), /Changed back/);
});

test('publish: an optional marked section of CLAUDE.md and one rules file per folder; nothing else in those files is touched', async () => {
  const mine = '# Project\n\n- Keep functions small.\n';
  const dir = tmpProject({ files: { 'CLAUDE.md': mine, 'web/a.ts': '' } });
  const E = await engine(dir);
  const s1 = 'always use pnpm, not npm';
  await rememberAsClaude(dir, { type: 'convention', subject: 'pm', statement: 'Use pnpm, not npm', reason: 'Workspaces', quote: s1 }, [s1]);
  const s2 = 'in web we use Tailwind utility classes';
  await rememberAsClaude(dir, { type: 'convention', subject: 'styling', statement: 'Use Tailwind utility classes', scope: { paths: ['web/**'] }, quote: s2 }, [s2]);
  assert.equal(read(dir, 'CLAUDE.md'), mine, 'off unless asked: the file is the user\'s');
  assert.match(E.publishOp({ mode: 'on' }, { cwd: dir }), /Publishing is on\. Written: CLAUDE\.md, \.claude\/rules\/engram-web\.md\./);
  const out = read(dir, 'CLAUDE.md');
  assert.ok(out.startsWith(mine), 'the user\'s own lines are byte-for-byte where they were');
  assert.match(out, /<!-- engram:start -->\n## Project memory\n[\s\S]*- Use pnpm, not npm\. Why: Workspaces\. \[test \(per git config\), \d{4}-\d\d-\d\d\]\n<!-- engram:end -->\n$/);
  assert.doesNotMatch(out, /Tailwind/, 'a folder rule is not in the project-wide section');
  assert.match(read(dir, '.claude/rules/engram-web.md'), /^---\npaths:\n  - "web\/\*\*"\n---\n[\s\S]*- Use Tailwind utility classes\./);
  // What ENGRAM wrote is not read back as a second set of rules.
  start(dir, 'P1');
  const recs = E.load(dir).memories.filter((m) => m.lifecycle.state === 'active');
  assert.deepEqual(recs.map((m) => m.statement).sort(), ['Keep functions small.', 'Use Tailwind utility classes', 'Use pnpm, not npm']);
  assert.doesNotMatch(E.doctorOp({}, { cwd: dir }), /duplicate/i);
  // A rule that ends leaves the section at once.
  E.retireOp({ id: recs.find((m) => /pnpm/.test(m.statement)).id, reason: 'done' }, { cwd: dir });
  assert.doesNotMatch(read(dir, 'CLAUDE.md'), /pnpm/);
  assert.match(E.publishOp({ mode: 'off' }, { cwd: dir }), /Publishing is off/);
  assert.equal(read(dir, 'CLAUDE.md'), mine, 'off: the file is exactly what the user wrote');
  assert.equal(fs.existsSync(path.join(dir, '.claude/rules/engram-web.md')), false);
});

test('firewall: webhook URLs, secrets given in words and credentials on a command line are refused', async () => {
  const fw = await import('../src/security/firewall.mjs');
  const hex = 'abcdef0123456789abcdef0123456789';
  const pw = ['Sup3r', 'S3cret', '9'].join('');
  const bad = {
    'discord-webhook': `post to https://discord.com/api/webhooks/123456789012345678/${hex}${hex}ab`,
    'teams-webhook': `https://acme.webhook.office.com/webhookb2/11111111-2222-3333-4444-555555555555@66666666-7777-8888-9999-000000000000/IncomingWebhook/${hex}/x`,
    'secret-in-words': `the admin password is ${['hunter', '2!'].join('')}`,
    'credential-flag': `mysql -u root --password=${pw} db`,
    'basic-auth-flag': `curl -u admin:${pw} https://example.invalid`,
  };
  for (const [kind, text] of Object.entries(bad)) assert.equal(fw.scanString(text), kind, kind);
  for (const fine of ['the password is in the vault', 'pass --password-file to the script', 'the token is read from ORDERS_API_TOKEN', 'curl -u "$USER:$PASS" https://example.invalid', 'never commit the .env file'])
    assert.equal(fw.scanString(fine), null, fine);
  // Through the front door: the whole record is refused, not stored with a hole in it.
  const dir = tmpProject();
  const E = await engine(dir);
  const r = E.rememberOp({ type: 'procedure', statement: `Notify the channel through https://discord.com/api/webhooks/123456789012345678/${hex}${hex}ab` }, { cwd: dir });
  assert.match(r.text, /refused|not stored|rejected/i);
  assert.equal(E.load(dir).memories.length, 0);
  assert.doesNotMatch(engramBytes(dir), new RegExp(hex));
});
