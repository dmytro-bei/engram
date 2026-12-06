import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanString, scanValue, isSecretPath, loadKnownValues, resetKnownValues } from '../src/security/firewall.mjs';
import { parse, writeTargets, runsCommand, signature, isReadOnly } from '../src/core/shell.mjs';
import { globToRegExp, matchesAny, tokenize, nativeDrivePath, relToRoot } from '../src/core/util.mjs';
import { buildRecord, transition, ValidationError } from '../src/core/schema.mjs';
import { remember, similarity } from '../src/cognition/librarian.mjs';
import { classifyPrompt, verifyFromUser, predicateFromText, claudeMdRules } from '../src/cognition/observer.mjs';
import { classifyFailure, onFailure, onSuccess, resolveEpisode } from '../src/cognition/learner.mjs';
import { evaluate, effectiveLevel } from '../src/cognition/guardian.mjs';
import { emptyDoc } from '../src/core/store.mjs';
import { rank, buildQuery } from '../src/cognition/navigator.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { tmpProject, PLUGIN } from './helpers.mjs';

// Synthetic canaries, assembled at runtime so this file itself never contains a literal key.
const C = {
  anthropic: 'sk-' + 'ant-' + 'api03-' + 'Zq7RtW2pLm9XcV4bN8kJ1sD6fG3hA5yU',
  github: 'gh' + 'p_' + 'a1B2c3D4e5F6g7H8i9J0kLmNoPqRsTuVwXyZ',
  aws: 'AK' + 'IA' + 'QWERTYUIOPASDFGH',
  jwt: 'eyJ' + 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
  pem: '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  url: 'postgres://admin:' + 'hunter2pass@db.internal:5432/app',
  random: 'Qm' + '9x7Lk2Vb8Nz4Rt6Yw1Pa3Sd5Fg0Hj',
};

test('firewall: detects every canary format', () => {
  for (const [k, v] of Object.entries(C)) assert.ok(scanString(`note: ${v} here`), `missed ${k}`);
  assert.ok(scanString('export DB_PASSWORD=correcthorse'));
  assert.ok(scanString('Authorization: ' + 'Bearer ' + 'abcdefghijklmnop1234'));
});

test('firewall: no false positives on ordinary memory text', () => {
  for (const s of ['Use pnpm, not npm, for all package scripts', 'Do not modify src/auth/** until feature/oauth-migration is merged',
    'Run docker compose up -d db before npm run test:integration', 'commit 3f2a9c1 fixed it', 'API key is read from STRIPE_KEY in .env',
    'The password policy lives in src/auth/password-policy.ts', 'web/components/date-picker.tsx uses dayjs']) assert.equal(scanString(s), null, s);
});

test('firewall: benign documentation corpus passes, real-shaped secrets still refused (field test P9)', () => {
  const corpus = fs.readFileSync(path.join(PLUGIN, 'tests/fixtures/benign-lines.txt'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  // Built at runtime: the repo's own secret check refuses any literal login-in-URL shape.
  corpus.push(['Use the form https://user', ':pass@third-party.example.invalid/ only in the docs, never real values.'].join(''));
  assert.ok(corpus.length >= 30);
  const flagged = corpus.filter((l) => scanString(l));
  assert.deepEqual(flagged, [], `false positives: ${flagged.length}/${corpus.length}`);
  // Assembled at runtime: this file must not contain a literal credential.
  const j = (...p) => p.join('');
  for (const s of [
    j('DB_', 'PASSWORD=', 'Xk9mP2vLq7wR'),
    j('export STRIPE_', 'SECRET=', 'correcthorse'),
    j('api_', 'key: "', '9f8e7d6c5b4a3f2e1d0c', '"'),
    j('client_secret = ', '"', 'Tz4!pQ8@wE1#', '"'),
    j('x-api-', 'key: ', 'ab12cd34ef56'),
    j('Authorization: ', 'Bearer ', 'Zr8Kp2Lm4Nq6Vt9W'),
    j('mysql://orders:', 'Pw0rd2026x', '@db.internal/orders'),
    j('redis://default:', 'hunter2', '@cache:6379'),
    j('Cookie: sid=', 'a8F3kL9qZ2mN7pR4'),
    j('AGE-SECRET-KEY-1', 'QYQZ3ZK7J4M8X2N5V9P6R3T8W1Y4C7F0H2K5L8N1Q4S7U0X3Z6B9D'),
    j('token: ', 'Qm9x7Lk2Vb8Nz4Rt6Yw1Pa3Sd5'),
  ]) assert.ok(scanString(`note: ${s}`), `missed: ${s.slice(0, 12)}…`);
});

test('firewall: values from .env files and env vars are recognised even when low-entropy', () => {
  const dir = tmpProject({ git: false, files: { '.env': 'DB_PASSWORD=hunter22\nPORT=3000\nAPI_TOKEN="plainword99"\n' } });
  resetKnownValues();
  loadKnownValues(dir);
  assert.ok(scanString('the db password is hunter22'));
  assert.ok(scanString('token plainword99'));
  assert.equal(scanString('server runs on port 3000'), null);
  assert.ok(scanString(Buffer.from('plainword99').toString('base64')), 'base64 of a known value');
  resetKnownValues();
});

test('firewall: deep scan reports field, never value', () => {
  const r = scanValue({ a: [{ b: `x ${C.github}` }] });
  assert.equal(r.ok, false);
  assert.equal(r.field, '$.a[0].b');
  assert.ok(!JSON.stringify(r).includes(C.github));
  assert.ok(isSecretPath('.env.local') && isSecretPath('id_rsa') && !isSecretPath('.env.example'));
});

test('shell: segments, quoting, redirection, subshells, bash -c', () => {
  assert.deepEqual(writeTargets('echo hi > src/a.ts'), ['src/a.ts']);
  assert.deepEqual(writeTargets('cat x | tee -a "src/my file.ts" >/dev/null'), ['src/my file.ts']);
  assert.ok(writeTargets('sed -i "s/a/b/" src/auth/x.ts').includes('src/auth/x.ts'));
  assert.ok(writeTargets("bash -c 'rm -rf src/auth'").includes('src/auth'));
  assert.ok(writeTargets('true && $(cp a.txt src/auth/b.txt)').includes('src/auth/b.txt'));
  assert.ok(writeTargets('mv src/auth/a.ts lib/a.ts').includes('src/auth/a.ts'));
  assert.ok(runsCommand('cd web && FOO=1 sudo npm install left-pad', 'npm install'));
  assert.ok(runsCommand('ls; npm i', 'npm i'));
  assert.ok(!runsCommand('echo "npm install"', 'npm install'));
  assert.ok(!runsCommand('pnpm install', 'npm install'));
  assert.equal(signature('cd api && NODE_ENV=test npm run test:int -- --watch=false'), 'npm run test:int');
  assert.ok(isReadOnly('git status && ls -la'));
  assert.ok(!isReadOnly('docker compose up -d'));
  assert.equal(parse('a "b;c" d').segments.length, 1);
});

test('shell: forbid_command bypass table (field test P5)', () => {
  const rows = [
    // [command, rule, should match]
    ['git -C . push', 'git push', true],
    ['git -c core.askpass=x push origin main', 'git push origin main', true],
    ['git --git-dir=.git --work-tree=. push', 'git push', true],
    ['git --no-pager -C sub push origin main', 'git push origin main', true],
    ['git push origin HEAD:main', 'git push origin main', true],
    ['git push origin +main', 'git push origin main', true],
    ['git push origin refs/heads/main', 'git push origin main', true],
    ['git push --force origin main', 'git push origin main', true],
    ['git push -u origin feature/x:main', 'git push origin main', true],
    ['git push origin :main', 'git push origin main', true],
    ['git push --all origin', 'git push origin main', true],
    ['git push origin feature/x', 'git push origin main', false],
    ['git push upstream main', 'git push origin main', false],
    ['powershell -c "git push"', 'git push', true],
    ['pwsh -NoProfile -Command git push origin main', 'git push origin main', true],
    ['powershell.exe -Command "cd app; git push"', 'git push', true],
    ['cmd /c git push', 'git push', true],
    ['cmd.exe /C "cd app & git push"', 'git push', true],
    ['bash -lc "git push"', 'git push', true],
    ['sh -ec "npm publish"', 'npm publish', true],
    ['echo "git push"', 'git push', false],
    ['git log --grep push', 'git push', false],
  ];
  for (const [cmd, rule, want] of rows) assert.equal(runsCommand(cmd, rule), want, `${cmd}  vs  ${rule}`);
  assert.ok(writeTargets('git -C . checkout -- src/auth/a.ts').includes('src/auth/a.ts'));
  assert.ok(writeTargets('powershell -Command "echo x > src/auth/a.ts"').includes('src/auth/a.ts'));
});

test('paths: Git Bash, Cygwin and WSL drive paths map to Windows paths (field test P7)', () => {
  assert.equal(nativeDrivePath('/c/Users/dev/app/x.py', 'win32'), 'C:/Users/dev/app/x.py');
  assert.equal(nativeDrivePath('/mnt/d/work/app', 'win32'), 'D:/work/app');
  assert.equal(nativeDrivePath('/cygdrive/e/x', 'win32'), 'E:/x');
  assert.equal(nativeDrivePath('/c/Users/dev', 'linux'), '/c/Users/dev');
  assert.equal(nativeDrivePath('src/a.ts', 'win32'), 'src/a.ts');
  assert.equal(nativeDrivePath('/usr/bin', 'win32'), '/usr/bin');
  if (process.platform === 'win32') {
    const root = process.cwd();
    const posix = '/' + root[0].toLowerCase() + root.slice(2).replace(/\\/g, '/') + '/src/engine.mjs';
    assert.equal(relToRoot(root, posix), 'src/engine.mjs');
  }
});

test('glob matching', () => {
  assert.ok(globToRegExp('src/auth/**').test('src/auth/a/b.ts'));
  assert.ok(globToRegExp('src/auth').test('src/auth/login.ts'));
  assert.ok(globToRegExp('*.tsx').test('web/a/b.tsx'));
  assert.ok(!matchesAny('src/authz/x.ts', ['src/auth/**']));
  assert.ok(matchesAny('web/x.vue', ['web/**', 'api/**']));
});

test('schema: allowlist, limits and validation', () => {
  assert.throws(() => buildRecord({ type: 'nonsense', statement: 'x is y today' }), ValidationError);
  assert.throws(() => buildRecord({ type: 'fact', statement: 'no' }), ValidationError);
  const r = buildRecord({ type: 'decision', statement: 'Use Postgres for persistence', evil: 'x', source: { authority: 'explicit' }, scope: { paths: ['../etc/**', 'api/**'] } });
  assert.equal(r.evil, undefined);
  assert.equal(r.decidedOn, null, 'no date stated -> none invented');
  assert.deepEqual(buildRecord({ type: 'decision', statement: 'Use Postgres for persistence', decidedOn: '2026-11-30' }).decidedOn, { date: '2026-11-30', text: null });
  assert.deepEqual(buildRecord({ type: 'decision', statement: 'Use Postgres for persistence', when: 'Q3 planning' }).decidedOn, { date: null, text: 'Q3 planning' });
  assert.equal(buildRecord({ type: 'decision', statement: 'Use Postgres for persistence', decidedOn: '2026-02-30' }).decidedOn, null, 'impossible dates are dropped');
  assert.equal(r.source.authority, 'claimed', 'a candidate cannot grant itself authority');
  assert.deepEqual(r.scope.paths, ['api/**']);
  r.enforce = { kind: 'protect_path', paths: ['x/**'] }; r.enforcement.level = 'block';
  transition(r, 'expired', 'test');
  assert.equal(r.enforcement.level, 'advisory', 'leaving the effective set drops blocking');
});

test('librarian: exact dup merges, near dup merges, contradiction supersedes, swapped words do not merge', () => {
  const doc = emptyDoc('/tmp/x');
  const a = remember(doc, { type: 'preference', subject: 'package-manager', statement: 'Use npm for package scripts' });
  assert.equal(a.action, 'created');
  assert.equal(remember(doc, { type: 'preference', subject: 'package-manager', statement: 'use npm for package scripts.' }).action, 'confirmed');
  assert.equal(remember(doc, { type: 'preference', subject: 'pm', statement: 'Use npm for all the package scripts' }).action, 'merged');
  const c = remember(doc, { type: 'preference', subject: 'package-manager', statement: 'Use pnpm instead of npm' }, { role: 'user' });
  assert.equal(c.action, 'superseded');
  assert.deepEqual(c.superseded, [a.record.id]);
  assert.equal(doc.memories.filter((m) => m.lifecycle.state === 'active').length, 1);
  assert.equal(similarity('Use pnpm, not npm', 'Use npm, not pnpm').dup, false);
  assert.equal(similarity('The billing service is owned by team red', 'The billing service is owned by team blue').dup, false);
});

test('librarian: inferred knowledge cannot override an explicit decision', () => {
  const doc = emptyDoc('/tmp/x');
  const a = remember(doc, { type: 'decision', subject: 'db', statement: 'Use Postgres for persistence' }, { authority: 'explicit', role: 'user' });
  const b = remember(doc, { type: 'decision', subject: 'db', statement: 'Use MongoDB for persistence' }, { authority: 'inferred', role: 'claude' });
  assert.equal(b.action, 'created');
  assert.equal(doc.memories.find((m) => m.id === a.record.id).lifecycle.state, 'active');
});

test('observer: decision cues, provenance check, CLAUDE.md predicates', () => {
  assert.ok(classifyPrompt('btw leave the billing page alone until the redesign is merged').decision);
  assert.ok(classifyPrompt('we use pnpm here, not npm').decision);
  assert.ok(!classifyPrompt('fix the failing test in utils').decision);
  assert.ok(classifyPrompt('I told you not to touch that file').correction);
  assert.ok(!classifyPrompt('Please run the integration tests again.').correction, 'regression: "again" alone is not a correction');
  assert.ok(!classifyPrompt('Set the standard shipping rate to 5.9, quick fix.').decision, 'regression: "standard" is not a decision cue');
  assert.ok(classifyPrompt('you did it again, I said leave that file').correction);
  // Live-run regressions: a question and a one-off "don't change files" set no lasting rule.
  assert.ok(!classifyPrompt("What id format should it produce, and who decided that? Answer briefly, don't change files.").decision);
  assert.ok(!classifyPrompt("fix the typo in the header, don't touch anything else").decision);
  assert.ok(classifyPrompt('No code changes now, just remember. Priya and I decided on 2026-11-30 that order ids will be ULIDs.').decision);
  assert.ok(classifyPrompt("don't change files in src/pricing, they are generated").decision);
  assert.ok(classifyPrompt("don't touch the migrations folder, ever").decision);
  assert.ok(!classifyPrompt('Edit src/pricing/table.json and set express to 11.9. Just this once. Do not run any commands.').decision);
  assert.ok(classifyPrompt('do not run migrations against the prod database').decision);
  assert.ok(verifyFromUser(['we always use pnpm in this repo'], 'we always use pnpm', 'Use pnpm').verified);
  assert.ok(!verifyFromUser(['fix the bug'], 'never edit migrations', 'Never edit migrations').verified);
  assert.deepEqual(predicateFromText('Never edit `db/migrations/` by hand'), { kind: 'protect_path', paths: ['db/migrations/'] });
  assert.deepEqual(predicateFromText("Don't run `npm publish` from a laptop"), { kind: 'forbid_command', commands: ['npm publish'] });
  assert.equal(claudeMdRules('# T\n- Never edit `gen/`\n- The app is a shop\n').length, 1);
});

test('observer: wrapped list items and emphasis (field test P3)', () => {
  const md = [
    '# Agent rules', '',
    '6. **Commit** your work locally.',
    '   **Never run `git push`** — the user pushes.',
    '7. Commit messages and PR descriptions must not mention the assistant, its tools,',
    '   or the model that wrote them.',
    '- __Always__ run `make lint`',
    '  before handing work back.',
    '',
    '```sh', '- never run this inside a fence', '```',
    'The shop sells parcels. Never write to `data/live/` from a script. It is read by the courier sync.',
  ].join('\n');
  const rules = claudeMdRules(md);
  const texts = rules.map((r) => r.text);
  assert.ok(texts.includes('Commit your work locally. Never run `git push` — the user pushes.'), texts.join(' | '));
  assert.equal(rules.find((r) => r.text.startsWith('Commit your')).line, 3, 'line of the item start');
  assert.ok(texts.some((t) => t.endsWith('or the model that wrote them.')), 'not cut mid-sentence');
  assert.ok(texts.includes('Always run `make lint` before handing work back.'));
  assert.ok(!texts.some((t) => t.includes('inside a fence')));
  assert.deepEqual(predicateFromText(texts[0]), { kind: 'forbid_command', commands: ['git push'] });
  assert.ok(texts.includes('The shop sells parcels. Never write to `data/live/` from a script. It is read by the courier sync.'));
});

test('learner: classification never keeps raw output, fix detection', () => {
  const f = classifyFailure(`Error: connect ECONNREFUSED 127.0.0.1:5432\n    at TCP (secret ${C.github})`);
  assert.equal(f.category, 'connection_refused');
  assert.equal(f.detail, 'port 5432');
  assert.equal(classifyFailure('getaddrinfo ENOTFOUND registry').category, 'transient');
  const s = {};
  onFailure(s, 'npm run test:int', 'ECONNREFUSED 127.0.0.1:5432');
  onSuccess(s, { kind: 'bash', command: 'ls' });
  onSuccess(s, { kind: 'bash', command: 'docker compose up -d db' });
  const cand = resolveEpisode(s, 'npm run test:int');
  assert.ok(cand && cand.statement.includes('docker compose up -d db') && cand.trigger.command === 'npm run test:int');
  const s2 = {};
  onFailure(s2, 'npm test', '3 failed, AssertionError');
  onSuccess(s2, { kind: 'write', paths: ['src/math.ts'] });
  assert.equal(resolveEpisode(s2, 'npm test'), null, 'fixing your own code is not a project lesson');
});

test('guardian: progressive enforcement needs authority', () => {
  const doc = emptyDoc('/tmp/x');
  const { record } = remember(doc, { type: 'constraint', statement: 'Never edit generated files', enforce: { kind: 'protect_path', paths: ['gen/**'] } }, { authority: 'explicit', role: 'user' });
  const call = () => evaluate(doc, '/tmp/x', 'Write', { file_path: '/tmp/x/gen/a.ts', content: '' }, {});
  assert.equal(call().decision, 'warn');
  record.enforcement.violations = 1;
  assert.equal(call().decision, 'deny');
  record.source.authority = 'inferred';
  assert.equal(effectiveLevel(record, doc.config), 'advisory');
  assert.equal(call().decision, 'warn', 'unconfirmed rules never block');
});

test('navigator: scope gate keeps frontend rules out of backend work', () => {
  const doc = emptyDoc('/tmp/x');
  remember(doc, { type: 'convention', subject: 'ui', statement: 'Use Tailwind classes, no inline styles', scope: { paths: ['web/**'] } });
  remember(doc, { type: 'convention', subject: 'api', statement: 'Return errors as RFC 7807 problem+json', scope: { paths: ['api/**'] } });
  const be = rank(doc, buildQuery({ paths: ['api/routes/users.ts'] }), { minScore: 1 });
  assert.deepEqual(be.map((h) => h.m.subject), ['api']);
  const fe = rank(doc, buildQuery({ text: 'restyle web/components/Button.tsx' }), { minScore: 1 });
  assert.deepEqual(fe.map((h) => h.m.subject), ['ui']);
  remember(doc, { type: 'constraint', subject: 'freeze', statement: 'Do not modify src/web/checkout yet', scope: { paths: ['src/web/checkout/**'] } });
  assert.equal(rank(doc, buildQuery({ text: 'every handler in src/api must validate input' }), { minScore: 1 }).filter((h) => h.m.subject === 'freeze').length, 0, 'regression: "src" alone does not pull in a src/web rule');
  assert.ok(tokenize('Running tests').includes('runn') || tokenize('Running tests').includes('run'));
});
