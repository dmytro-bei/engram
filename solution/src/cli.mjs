// `engram` command line (plugin bin/ is on Claude's Bash PATH; also usable by hand):
//   engram status | recall [query] | explain [id] | explain --path P | explain --command C
//   engram forget <id> | retire <id> | doctor [--fix] | graph | history [subject] | replay [id] [--prune]
//   engram reconcile | metrics | twin | scan | import <dir>
//   engram rules [path] | why [id|path] | remember <text> | end <id> | keep <id> [--alongside <id>] | dismiss <id>
//   engram check [--diff <file>|-]   (exit 1 when a rule is broken)   | install-git-hook
//   engram share on|off|status | publish on|off|status | config [name [value]]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  rules: () => E.rulesOp({ path: rest[0] || null }, ctx),
  why: () => (/^(mem|les)_[0-9a-f]{8}$/.test(rest[0] || '') ? E.explainOp({ id: rest[0] }, ctx) : E.explainOp(rest[0] ? { path: rest[0] } : {}, ctx)),
  remember: () => {
    const r = E.rememberOp({ type: 'convention', statement: rest.join(' '), quote: rest.join(' '), source: 'user' }, ctx);
    return `${r.text}\n(Recorded from the command line: stored as reported, not as the user's words in a session, so it reminds but does not block. In a session, /engram:remember stores it as the user's own.)`;
  },
  end: () => E.retireOp({ id: rest[0], reason: 'ended by the user' }, ctx),
  keep: () => { const alongside = flag('--alongside'); return E.keepOp({ id: rest[0], alongside }, ctx); },
  dismiss: () => E.dismissOp({ id: rest[0] }, ctx),
  check: () => {
    const d = flag('--diff');
    const diff = d == null || d === true ? null : fs.readFileSync(d === '-' ? 0 : d, 'utf8');
    const r = E.checkOp({ diff }, ctx);
    process.exitCode = r.code;
    return r.text;
  },
  'install-git-hook': () => { const r = E.installHookOp({ cli: fileURLToPath(import.meta.url) }, ctx); process.exitCode = r.code; return r.text; },
  config: () => E.configOp({ key: rest[0] || null, value: rest[1] ?? null }, ctx),
  share: () => E.shareOp({ mode: rest[0] || 'status' }, ctx),
  publish: () => E.publishOp({ mode: rest[0] || 'status' }, ctx),
}[cmd];

if (!out) { console.log('usage: engram status|rules|why|recall|explain|remember|end|keep|dismiss|forget|retire|check|install-git-hook|share|publish|config|doctor|graph|history|replay|reconcile|metrics|twin|scan|import <dir>'); process.exit(2); }
console.log(out());
