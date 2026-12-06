// The bundled MCP server, spoken to over stdio exactly like Claude Code does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tmpProject, PLUGIN } from './helpers.mjs';

function rpc(dir, messages) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(PLUGIN, 'src/mcp/server.mjs')], { env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
    let buf = '';
    const out = [];
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) out.push(JSON.parse(line)); }
      if (out.length >= messages.filter((m) => m.id !== undefined).length) { p.kill(); resolve(out); }
    });
    p.on('error', reject);
    for (const m of messages) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    setTimeout(() => { p.kill(); reject(new Error('timeout')); }, 15000);
  });
}

test('MCP: initialize, list tools, remember, status, refusal of secrets', async () => {
  const dir = tmpProject();
  const res = await rpc(dir, [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'remember', arguments: { type: 'decision', statement: 'Use feature flags for every risky change', reason: 'safe rollbacks' } } },
    { id: 4, method: 'tools/call', params: { name: 'remember', arguments: { type: 'fact', statement: 'deploy key is ' + 'gh' + 'p_' + 'Q1w2E3r4T5y6U7i8O9p0AaSsDdFfGgHhJjKk' } } },
    { id: 5, method: 'tools/call', params: { name: 'status', arguments: {} } },
  ]);
  const byId = Object.fromEntries(res.map((r) => [r.id, r]));
  assert.equal(byId[1].result.serverInfo.name, 'engram');
  const names = byId[2].result.tools.map((t) => t.name);
  for (const n of ['remember', 'recall', 'forget', 'status', 'explain', 'doctor', 'graph', 'history', 'replay', 'reconcile', 'policy', 'import', 'metrics', 'twin']) assert.ok(names.includes(n), n);
  assert.match(byId[3].result.content[0].text, /^id: mem_[0-9a-f]{8}\ncreated:/);
  assert.match(byId[4].result.content[0].text, /refused/);
  assert.match(byId[5].result.content[0].text, /Active: 1[\s\S]*Secret firewall rejections: 1/);
});
