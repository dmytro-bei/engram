import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanString, scanValue, isSecretPath, loadKnownValues, resetKnownValues } from '../src/security/firewall.mjs';
import { parse, writeTargets, runsCommand, signature, isReadOnly } from '../src/core/shell.mjs';
import { globToRegExp, matchesAny, tokenize } from '../src/core/util.mjs';
import { buildRecord, transition, ValidationError } from '../src/core/schema.mjs';
import { remember, similarity } from '../src/cognition/librarian.mjs';
import { classifyPrompt, verifyFromUser, predicateFromText, claudeMdRules } from '../src/cognition/observer.mjs';
import { classifyFailure, onFailure, onSuccess, resolveEpisode } from '../src/cognition/learner.mjs';
import { evaluate, effectiveLevel } from '../src/cognition/guardian.mjs';
import { emptyDoc } from '../src/core/store.mjs';
import { rank, buildQuery } from '../src/cognition/navigator.mjs';
import { tmpProject } from './helpers.mjs';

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
  assert.ok(verifyFromUser(['we always use pnpm in this repo'], 'we always use pnpm', 'Use pnpm').verified);
  assert.ok(!verifyFromUser(['fix the bug'], 'never edit migrations', 'Never edit migrations').verified);
  assert.deepEqual(predicateFromText('Never edit `db/migrations/` by hand'), { kind: 'protect_path', paths: ['db/migrations/'] });
  assert.deepEqual(predicateFromText("Don't run `npm publish` from a laptop"), { kind: 'forbid_command', commands: ['npm publish'] });
  assert.equal(claudeMdRules('# T\n- Never edit `gen/`\n- The app is a shop\n').length, 1);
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
