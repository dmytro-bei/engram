// `engram` command line (plugin bin/ is on Claude's Bash PATH; also usable by hand):
//   engram status | recall [query] | explain [id] | explain --path P | explain --command C
//   engram forget <id> | retire <id> | doctor [--fix] | graph | history [subject] | replay [id] [--prune]
//   engram reconcile | metrics | twin | scan | import <dir>
import fs from 'node:fs';
import path from 'node:path';
import * as E from './engine.mjs';
import { storeDir } from './core/store.mjs';
import { scanString, loadKnownValues } from './security/firewall.mjs';

const [cmd = 'status', ...rest] = process.argv.slice(2);
const flag = (n) => { const i = rest.indexOf(n); if (i < 0) return null; const v = rest[i + 1]; rest.splice(i, 2); return v ?? true; };
const ctx = { cwd: process.cwd() };

function scan() {
  // Scan every file ENGRAM owns for anything the firewall would refuse.
  const root = E.projectRoot(process.cwd());
  loadKnownValues(root);
  const dir = storeDir(root);
  if (!fs.existsSync(dir)) return 'No .engram/ directory.';
  const bad = [];
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { n++; const r = scanString(fs.readFileSync(f, 'utf8')); if (r) bad.push(`${path.relative(root, f)} (${r})`); } } };
  walk(dir);
  return bad.length ? `FAIL: ${bad.length} of ${n} files hold secret-like content:\n${bad.join('\n')}` : `PASS: ${n} files in ${path.relative(root, dir) || dir} scanned, no secret-like content.`;
}

const out = {
  status: () => E.statusOp(ctx),
  recall: () => E.recallOp({ query: rest.join(' '), path: flag('--path') }, ctx),
  explain: () => { const p = flag('--path'); const c = flag('--command'); return E.explainOp({ id: rest[0] || null, path: p, command: c }, ctx); },
  forget: () => E.forgetOp({ id: rest[0] }, ctx),
  retire: () => E.retireOp({ id: rest[0] }, ctx),
  doctor: () => E.doctorOp({ fix: rest.includes('--fix') }, ctx),
  graph: () => E.graphOp(ctx),
  history: () => E.historyOp({ subject: rest[0] || null }, ctx),
  replay: () => { const prune = rest.includes('--prune'); return E.replayOp({ id: rest.find((x) => !x.startsWith('--')) || null, prune }, ctx); },
  reconcile: () => E.reconcileOp(ctx),
  metrics: () => E.metricsOp(ctx),
  twin: () => E.twinOp(ctx),
  import: () => E.importOp({ dir: rest[0] }, ctx),
  scan,
}[cmd];

if (!out) { console.log('usage: engram status|recall|explain|forget|retire|doctor|graph|history|replay|reconcile|metrics|twin|scan|import <dir>'); process.exit(2); }
console.log(out());
