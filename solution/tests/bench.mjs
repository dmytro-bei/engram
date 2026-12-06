// Hook latency benchmark: `node tests/bench.mjs [memories]`. Prints real measurements.
import path from 'node:path';
import { tmpProject, hook, engine } from './helpers.mjs';

const N = Number(process.argv[2] || 200);
const dir = tmpProject({ files: { 'package.json': '{"name":"bench"}', 'src/a.ts': '' } });
const E = await engine(dir);
const areas = ['api', 'web', 'db', 'infra', 'docs', 'auth', 'billing', 'search'];
for (let i = 0; i < N; i++) {
  const a = areas[i % areas.length];
  E.rememberOp({ type: i % 3 ? 'convention' : 'decision', subject: `${a}-${i}`, statement: `Rule ${i}: in ${a} prefer approach ${['alpha', 'beta', 'gamma', 'delta'][i % 4]} number${i} for ${a} modules`, scope: i % 2 ? { paths: [`${a}/**`] } : {}, enforce: i % 10 === 0 ? { kind: 'protect_path', paths: [`${a}/generated/**`] } : undefined }, { cwd: dir });
}
const time = (label, fn, runs = 10) => {
  const ts = [];
  for (let i = 0; i < runs; i++) { const t = process.hrtime.bigint(); fn(i); ts.push(Number(process.hrtime.bigint() - t) / 1e6); }
  ts.sort((x, y) => x - y);
  console.log(`${label.padEnd(22)} median ${ts[Math.floor(runs / 2)].toFixed(0)} ms   p90 ${ts[Math.floor(runs * 0.9)].toFixed(0)} ms`);
};
console.log(`${N} memories, node ${process.version}, ${process.platform} (each run spawns a fresh node process, as Claude Code does)`);
time('SessionStart', (i) => hook(dir, 'SessionStart', { session_id: `b${i}`, source: 'startup' }), 5);
time('UserPromptSubmit', (i) => hook(dir, 'UserPromptSubmit', { session_id: 'b0', prompt: `please refactor the billing module ${i}` }));
time('PreToolUse Edit', (i) => hook(dir, 'PreToolUse', { session_id: 'b0', tool_name: 'Edit', tool_use_id: `x${i}`, tool_input: { file_path: path.join(dir, 'web/x.ts'), new_string: '' } }));
time('PreToolUse Bash', (i) => hook(dir, 'PreToolUse', { session_id: 'b0', tool_name: 'Bash', tool_use_id: `y${i}`, tool_input: { command: 'npm test' } }));
time('PostToolUse Bash', () => hook(dir, 'PostToolUse', { session_id: 'b0', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: '' } }));
const ctx = hook(dir, 'SessionStart', { session_id: 'z', source: 'startup' }).json.hookSpecificOutput.additionalContext;
console.log(`SessionStart context size: ${ctx.length} chars (budget ${E.load(dir).config.contextBudgetChars} + instructions)`);
