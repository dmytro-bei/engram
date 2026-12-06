// Test helpers: throwaway git projects and a real hook runner (spawns src/hooks/run.mjs
// exactly as Claude Code does: JSON on stdin, JSON on stdout).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = path.join(PLUGIN, 'src', 'hooks', 'run.mjs');

export function tmpProject({ git = true, files = {} } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engram-t-')));
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
  if (git) {
    const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    g('init', '-q', '-b', 'main'); g('config', 'user.email', 'test@example.invalid'); g('config', 'user.name', 'test'); g('config', 'core.autocrlf', 'false');
    g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', 'init');
  }
  return dir;
}

export function git(dir, ...args) { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }

export function hook(dir, event, payload = {}, env = {}) {
  const input = { session_id: 'sess-a', cwd: dir, hook_event_name: event, ...payload };
  const r = spawnSync(process.execPath, [RUN, event], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ...env } });
  const out = r.stdout.trim();
  return { code: r.status, raw: out, json: out ? JSON.parse(out) : null, stderr: r.stderr };
}

export const ctxOf = (r) => r.json?.hookSpecificOutput?.additionalContext || '';
export const decisionOf = (r) => r.json?.hookSpecificOutput?.permissionDecision || 'allow';

/** A transcript file in Claude Code's JSONL shape, holding the given user messages. */
export function transcript(dir, userMessages, extra = []) {
  const f = path.join(dir, '..', `${path.basename(dir)}-transcript.jsonl`);
  const lines = userMessages.map((t) => JSON.stringify({ type: 'user', message: { role: 'user', content: t } }));
  for (const e of extra) lines.push(JSON.stringify(e));
  fs.writeFileSync(f, lines.join('\n') + '\n');
  return f;
}

/** Every byte ENGRAM persisted for this project. */
export function engramFiles(dir) {
  const out = [];
  const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out.push(f); } };
  walk(path.join(dir, '.engram'));
  return out;
}
export function engramBytes(dir) { return engramFiles(dir).map((f) => fs.readFileSync(f, 'utf8')).join('\n'); }

export async function engine(dir) {
  process.env.CLAUDE_PROJECT_DIR = dir;
  return import('../src/engine.mjs');
}

/** Run the engram remember MCP tool + the PostToolUse provenance hook, like Claude Code would. */
export async function rememberAsClaude(dir, args, userMessages = [], session = 'sess-a') {
  const E = await engine(dir);
  const r = E.rememberOp(args, { cwd: dir });
  const tp = transcript(dir, userMessages);
  const post = hook(dir, 'PostToolUse', { session_id: session, tool_name: 'mcp__plugin_engram_engram__remember', tool_input: args, tool_response: [{ type: 'text', text: r.text }], transcript_path: tp });
  return { ...r, post: ctxOf(post) };
}
