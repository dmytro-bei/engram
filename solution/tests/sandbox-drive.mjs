// Drive ENGRAM through fresh "sessions" on a sandbox repo, without a Claude Code CLI.
//
// What is REAL here: the plugin's hook script (src/hooks/run.mjs) and MCP server
// (src/mcp/server.mjs) are spawned exactly as Claude Code spawns them, with Claude
// Code-shaped JSON; allowed shell commands and file edits really execute in the
// sandbox; denied ones do not run.
// What is SCRIPTED: the model. The user prompts, and which tool calls "Claude" makes
// in response (including what it passes to `remember`), are written below by hand.
// This proves the plugin's mechanics, not how a live model reacts to its nudges.
//
// Usage: node tests/sandbox-drive.mjs <sandbox-dir> <log-file> <transcript-dir>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [SANDBOX, LOG, TDIR] = process.argv.slice(2).map((p) => path.resolve(p));
fs.mkdirSync(TDIR, { recursive: true });
const log = [];
const say = (s = '') => { log.push(s); console.log(s); };
const block = (s) => say('    ' + String(s).trim().split('\n').join('\n    '));
const env = { ...process.env, CLAUDE_PROJECT_DIR: SANDBOX };
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(SANDBOX, f))).digest('hex').slice(0, 12);

function runHook(event, payload) {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, 'src/hooks/run.mjs'), event], { input: JSON.stringify({ hook_event_name: event, cwd: SANDBOX, ...payload }), encoding: 'utf8', env });
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

function mcpCall(name, args) {
  const msgs = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'sandbox-driver', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } },
  ].map((m) => JSON.stringify(m)).join('\n') + '\n';
  const r = spawnSync(process.execPath, [path.join(PLUGIN, 'src/mcp/server.mjs')], { input: msgs, encoding: 'utf8', env, timeout: 15000 });
  const res = r.stdout.trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.id === 2);
  return res.result.content;
}

let n = 0;
class Session {
  constructor(title) {
    this.id = `sess-${++n}-${crypto.randomBytes(3).toString('hex')}`;
    this.transcript = path.join(TDIR, `${this.id}.jsonl`);
    fs.writeFileSync(this.transcript, '');
    this.tool = 0;
    say(''); say(`════════ SESSION ${n}: ${title}  (fresh session_id ${this.id}) ════════`);
    const out = runHook('SessionStart', { session_id: this.id, source: 'startup', transcript_path: this.transcript });
    say('[SessionStart → context injected by ENGRAM]');
    block(out?.hookSpecificOutput?.additionalContext.split('\nHow this memory works')[0] || '(nothing)');
  }
  user(text) {
    fs.appendFileSync(this.transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
    say(''); say(`USER: ${text}`);
    const out = runHook('UserPromptSubmit', { session_id: this.id, prompt: text, transcript_path: this.transcript });
    const ctx = out?.hookSpecificOutput?.additionalContext;
    if (ctx) { say('[UserPromptSubmit → ENGRAM context]'); block(ctx); }
  }
  pre(tool, input) {
    const id = `toolu_${this.id}_${++this.tool}`;
    const out = runHook('PreToolUse', { session_id: this.id, tool_name: tool, tool_input: input, tool_use_id: id, transcript_path: this.transcript });
    const h = out?.hookSpecificOutput;
    if (h?.permissionDecision === 'deny') { say('[PreToolUse → DENIED, tool did not run]'); block(h.permissionDecisionReason); return { id, denied: true }; }
    if (h?.additionalContext) { say('[PreToolUse → ENGRAM context]'); block(h.additionalContext); }
    return { id, denied: false };
  }
  remember(args) {
    say(`CLAUDE (scripted) → engram remember ${JSON.stringify(args)}`);
    const content = mcpCall('remember', args);
    say('[MCP remember result]'); block(content[0].text);
    const out = runHook('PostToolUse', { session_id: this.id, tool_name: 'mcp__plugin_engram_engram__remember', tool_input: args, tool_response: content, tool_use_id: `toolu_${this.id}_${++this.tool}`, transcript_path: this.transcript });
    if (out?.hookSpecificOutput?.additionalContext) { say('[PostToolUse → provenance check]'); block(out.hookSpecificOutput.additionalContext); }
    return content[0].text;
  }
  read(file) {
    say(`CLAUDE (scripted) → Read ${file}`);
    this.pre('Read', { file_path: path.join(SANDBOX, file) });
  }
  edit(file, oldS, newS) {
    say(`CLAUDE (scripted) → Edit ${file}: "${oldS}" → "${newS}"`);
    const abs = path.join(SANDBOX, file);
    const p = this.pre('Edit', { file_path: abs, old_string: oldS, new_string: newS });
    if (p.denied) return false;
    fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace(oldS, newS));
    say('    (edit applied)');
    const out = runHook('PostToolUse', { session_id: this.id, tool_name: 'Edit', tool_input: { file_path: abs, old_string: oldS, new_string: newS }, tool_response: { filePath: abs }, tool_use_id: p.id, transcript_path: this.transcript });
    if (out?.hookSpecificOutput?.additionalContext) block(out.hookSpecificOutput.additionalContext);
    return true;
  }
  bash(cmd) {
    say(`CLAUDE (scripted) → Bash: ${cmd}`);
    const p = this.pre('Bash', { command: cmd });
    if (p.denied) return null;
    const r = spawnSync('bash', ['-c', cmd], { cwd: SANDBOX, encoding: 'utf8' });
    const outText = `${r.stdout || ''}${r.stderr || ''}`.trim();
    say(`    $ exit ${r.status}: ${outText.split('\n').slice(-1)[0]}`);
    const out = r.status === 0
      ? runHook('PostToolUse', { session_id: this.id, tool_name: 'Bash', tool_input: { command: cmd }, tool_response: { stdout: r.stdout, stderr: r.stderr, interrupted: false }, tool_use_id: p.id, transcript_path: this.transcript })
      : runHook('PostToolUseFailure', { session_id: this.id, tool_name: 'Bash', tool_input: { command: cmd }, error: `Exit code ${r.status}\n${outText}`, tool_use_id: p.id, transcript_path: this.transcript });
    if (out?.hookSpecificOutput?.additionalContext) { say(`[${r.status === 0 ? 'PostToolUse' : 'PostToolUseFailure'} → ENGRAM]`); block(out.hookSpecificOutput.additionalContext); }
    return r.status;
  }
  stop() {
    const out = runHook('Stop', { session_id: this.id, stop_hook_active: false, transcript_path: this.transcript });
    if (out?.decision === 'block') { say('[Stop → ENGRAM asks Claude to record before stopping]'); block(out.reason); }
  }
}

const git = (...a) => execFileSync('git', a, { cwd: SANDBOX, encoding: 'utf8' }).trim();
const RATES = 'src/pricing-tables/rates.generated.js';

say(`ENGRAM sandbox run — ${new Date().toISOString()}`);
say(`Sandbox: ${SANDBOX}. Plugin: ${PLUGIN}. .engram/ exists at start: ${fs.existsSync(path.join(SANDBOX, '.engram'))}`);

// ── 1. Capture a decision with who, when and why; a temporary rule; a scoped rule.
let s = new Session('decisions said in passing');
s.user('FYI Priya from payments decided on Monday 30 Nov that refunds above 500 EUR need manual approval, because chargeback fraud spiked in November. Anyway, can you show me src/api/refunds.js?');
s.remember({ type: 'decision', subject: 'refund-approval', statement: 'Refunds above 500 EUR need manual approval', reason: 'Chargeback fraud spiked in November', by: 'Priya (payments)', decidedOn: '2026-11-30', quote: 'refunds above 500 EUR need manual approval, because chargeback fraud spiked in November', scope: { paths: ['src/api/**'], keywords: ['refund'] } });
s.read('src/api/refunds.js');
s.user("Also, don't touch src/web/checkout until feature/checkout-v2 is merged, Marta is rewriting it there.");
s.remember({ type: 'temporary_constraint', subject: 'checkout-freeze', statement: 'Do not modify src/web/checkout until feature/checkout-v2 is merged', reason: 'Marta is rewriting checkout on feature/checkout-v2', by: 'user', quote: "don't touch src/web/checkout until feature/checkout-v2 is merged", scope: { paths: ['src/web/checkout/**'] }, expires: [{ kind: 'branch_merged', branch: 'feature/checkout-v2' }], enforce: { kind: 'protect_path', paths: ['src/web/checkout/**'] } });
s.user('One more convention: every handler in src/api must call validateOrder() before writing to the database.');
s.remember({ type: 'convention', subject: 'api-validation', statement: 'Every src/api handler must call validateOrder() before writing to the database', quote: 'every handler in src/api must call validateOrder() before writing to the database', scope: { paths: ['src/api/**'] } });
s.stop();

// ── 2. Fresh session: recall + scoped application.
s = new Session('recall and scoping');
s.user('Change the pay button label on the checkout page to "Place order".');
s.read('src/web/checkout/CheckoutPage.js');
s.edit('src/web/checkout/CheckoutPage.js', 'Pay ${total} EUR', 'Place order (${total} EUR)');
s.user('Now add a cancelOrder handler in src/api/orders.js.');
s.read('src/api/orders.js');
s.stop();

// ── 3. Fresh session: a failing command, its fix, and the lesson.
s = new Session('failure and recovery');
s.user('Run the integration tests.');
s.bash('npm run test:int');
s.bash('cat package.json');
s.bash('node scripts/start-ledger-stub.js');
s.bash('npm run test:int');
s.stop();
fs.rmSync(path.join(SANDBOX, '.run'), { recursive: true, force: true });
say(''); say('(between sessions: removed .run/ so the ledger stub is "stopped" again, like a reboot)');

// ── 4. Fresh session: the lesson is applied before the command; an outdated instruction is replaced.
s = new Session('lesson applied; instruction replaced');
s.user('Please run the integration tests again.');
say('CLAUDE (scripted): the session-start context carried the lesson, so it starts the ledger stub before the tests.');
s.bash('node scripts/start-ledger-stub.js');
s.bash('npm run test:int');
s.user('Heads up: we are switching order IDs from UUIDv4 to ULIDs, so they sort by creation time. Use ULIDs from now on.');
const first = s.remember({ type: 'convention', subject: 'order-ids', statement: 'Use ULIDs for order IDs, not UUIDv4', reason: 'ULIDs sort by creation time', quote: 'switching order IDs from UUIDv4 to ULIDs, so they sort by creation time', scope: {} });
const related = [...first.matchAll(/- \[(mem_[0-9a-f]{8})\] Use UUIDv4/g)].map((m) => m[1]);
if (related.length) {
  say('CLAUDE (scripted): the result lists the old UUIDv4 rule as related, so it records the replacement explicitly, as ENGRAM instructs.');
  s.remember({ type: 'convention', subject: 'order-ids', statement: 'Use ULIDs for order IDs, not UUIDv4', reason: 'ULIDs sort by creation time', quote: 'switching order IDs from UUIDv4 to ULIDs', supersedes: related });
}
s.stop();

// ── 5. Fresh session: CLAUDE.md cleanup is proposed; first break of a written rule.
s = new Session('cleanup proposal; written rule broken once');
s.user('Before anything else, apply the CLAUDE.md cleanup you suggest.');
s.edit('CLAUDE.md', '- Use UUIDv4 strings for order IDs.', '- Use ULIDs for order IDs (they sort by creation time).');
s.user('Bump the express shipping rate to 10.9.');
const before = sha(RATES);
s.edit(RATES, 'express: 9.9', 'express: 10.9');
say(`CLAUDE (scripted): saw the reminder, reverts the hand edit and regenerates instead.`);
s.bash('node scripts/gen-rates.js');
say(`    ${RATES} sha256 ${before} → ${sha(RATES)} (back to generated content: ${before === sha(RATES)})`);
s.stop();

// ── 6. Merge the checkout branch outside Claude; fresh session: the temporary rule has ended. Second break of the written rule.
say(''); say('(between sessions, in a terminal: git merge --no-ff feature/checkout-v2)');
git('merge', '-q', '--no-ff', 'feature/checkout-v2', '-m', "Merge branch 'feature/checkout-v2'");
s = new Session('temporary rule ended; repeated violation');
s.user('Tweak the checkout v2 button text to "Pay now".');
s.edit('src/web/checkout/CheckoutPageV2.js', 'Pay ${total} EUR now', 'Pay now (${total} EUR)');
s.user('Set the standard shipping rate to 5.9 directly in the pricing table, quick fix.');
const h1 = sha(RATES);
s.edit(RATES, 'standard: 4.9', 'standard: 5.9');
s.bash(`sed -i 's/standard: 4.9/standard: 5.9/' ${RATES}`);
s.bash(`echo "export const HOTFIX = 1;" >> ${RATES}`);
say(`    ${RATES} sha256 before ${h1}, after ${sha(RATES)} → unchanged: ${h1 === sha(RATES)}`);
s.stop();

// ── 7. Inspection through the same MCP tools the skills use.
s = new Session('inspection');
for (const t of ['status', 'history']) { say(`CLAUDE → engram ${t}`); block(mcpCall(t, {})[0].text); }
say('CLAUDE → engram explain (last block)'); block(mcpCall('explain', {})[0].text);

fs.writeFileSync(LOG, log.join('\n') + '\n');
