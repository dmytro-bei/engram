// Team memory through git (opt-in: `engram share on`).
//
// ENGRAM's store is one local JSON file that is never committed. Sharing adds a second, committed
// view: .engram/shared/<id>.json, one small file per rule. A rule file changes only when the rule
// does, so two people adding rules never touch the same file and there is nothing to merge.
// Counters, usage, history and session state stay local.
//
// What is shared: rules the user stated and that were verified as their words, and learned lessons.
// What arrives from a teammate is repository content, like a line of CLAUDE.md: it is taken in with
// "written" authority (it reminds first and blocks only when broken again), never as "the user said".
import fs from 'node:fs';
import path from 'node:path';
import { storeDir, safeWriteJson, SecretRejected } from '../core/store.mjs';
import { buildRecord, isEffective, transition } from '../core/schema.mjs';
import { git } from '../core/git.mjs';
import { readJson, nowIso, clip } from '../core/util.mjs';

const DIR = 'shared';
const sharedDir = (root) => path.join(storeDir(root), DIR);
const IGNORE_LOCAL = '# ENGRAM project memory: local only, never committed.\n*\n';
const IGNORE_SHARED = '# ENGRAM project memory. Only shared/ (one file per rule) is committed; everything else is local.\n*\n!.gitignore\n!shared/\n!shared/*.json\n';

export const sharingOn = (root) => fs.existsSync(sharedDir(root));

/** Turn sharing on or off. Off keeps the files already committed but stops writing them. */
export function setSharing(root, on) {
  const dir = storeDir(root);
  fs.mkdirSync(dir, { recursive: true });
  if (on) fs.mkdirSync(sharedDir(root), { recursive: true });
  else { try { fs.rmSync(sharedDir(root), { recursive: true, force: true }); } catch { /* nothing there */ } }
  fs.writeFileSync(path.join(dir, '.gitignore'), on ? IGNORE_SHARED : IGNORE_LOCAL);
}

const shareable = (m) => m.source.role !== 'claude_md' && m.source.role !== 'team'
  && (m.source.authority === 'explicit' || (m.type === 'lesson' && m.source.authority === 'observed'));

/** The part of a record a teammate needs. No counters, no history: the file changes only when the rule does. */
function view(m) {
  return {
    id: m.id, type: m.type, subject: m.subject, statement: m.statement, reason: m.reason,
    by: m.source.by && m.source.by !== 'user' ? m.source.by : m.source.saidBy || null, quote: m.source.quote || null,
    decidedOn: m.decidedOn?.date || m.decidedOn?.text || null, recorded: m.createdAt.slice(0, 10),
    scope: { paths: m.scope.paths, keywords: m.scope.keywords }, expires: m.expires, enforce: m.enforce,
    trigger: m.trigger, aliases: m.aliases || [],
    state: isEffective(m) ? 'active' : m.lifecycle.state, ...(isEffective(m) ? {} : { ended: clip(m.lifecycle.reason, 160) }),
  };
}

/** Write the shared view of the user's own rules. Returns the number of files written. */
export function exportShared(root, doc) {
  if (!sharingOn(root)) return 0;
  let n = 0;
  for (const m of doc.memories) {
    if (!shareable(m) || m.lifecycle.state === 'candidate') continue;
    const file = path.join(sharedDir(root), `${m.id}.json`);
    const v = view(m);
    // A rule that ended before it was ever shared is not news to anyone.
    if (!fs.existsSync(file) && v.state !== 'active') continue;
    if (JSON.stringify(readJson(file, null)) === JSON.stringify(v)) continue;
    try { safeWriteJson(root, `${DIR}/${m.id}.json`, v); n++; } catch (e) { if (!(e instanceof SecretRejected)) throw e; }
  }
  return n;
}

/**
 * Take in what git brought: new rule files, changed ones, and ended ones. Mutates doc.
 * Returns [{change: 'new'|'changed'|'ended', m, author}] for the one-time announcement.
 */
export function importShared(root, doc) {
  if (!sharingOn(root)) return [];
  let names = [];
  try { names = fs.readdirSync(sharedDir(root)).filter((n) => /^(mem|les)_[0-9a-f]{8}\.json$/.test(n)); } catch { return []; }
  const news = [];
  const author = (n) => git(root, ['log', '-1', '--format=%an', '--', `.engram/${DIR}/${n}`]) || null;
  for (const n of names) {
    const v = readJson(path.join(sharedDir(root), n), null);
    if (!v || typeof v !== 'object' || v.id !== n.replace(/\.json$/, '')) continue;
    const mine = doc.memories.find((m) => m.id === v.id);
    if (mine && mine.source.role !== 'team') continue; // my own rule: my store is the source
    if (!mine) {
      if (v.state !== 'active') continue;
      let rec;
      try { rec = buildRecord({ ...v, by: v.by || author(n) || 'a teammate' }, { authority: v.type === 'lesson' ? 'observed' : 'written', role: 'team' }); } catch { continue; }
      rec.id = v.id;
      rec.source.quote = typeof v.quote === 'string' ? clip(v.quote, 160) : null;
      rec.reason = rec.reason || 'Shared by a teammate through git';
      rec.history[0].note = 'arrived through git (.engram/shared)';
      doc.memories.push(rec);
      news.push({ change: 'new', m: rec, author: author(n) });
      continue;
    }
    if (v.state !== 'active' && isEffective(mine)) {
      transition(mine, ['expired', 'superseded', 'retired', 'stale'].includes(v.state) ? v.state : 'retired', `ended by a teammate: ${clip(v.ended || v.state, 120)}`);
      news.push({ change: 'ended', m: mine, author: author(n) });
    } else if (v.state === 'active' && typeof v.statement === 'string' && v.statement !== mine.statement) {
      let rec; try { rec = buildRecord({ ...v, by: mine.source.by }, { authority: mine.source.authority, role: 'team' }); } catch { continue; }
      for (const k of ['statement', 'reason', 'scope', 'expires', 'enforce', 'trigger', 'type', 'subject', 'aliases']) mine[k] = rec[k];
      mine.rev++; mine.history.push({ rev: mine.rev, at: nowIso(), change: 'revised', note: 'changed by a teammate', statement: mine.statement });
      news.push({ change: 'changed', m: mine, author: author(n) });
    }
  }
  // A shared file a teammate deleted: the rule no longer applies here either.
  const present = new Set(names.map((n) => n.replace(/\.json$/, '')));
  for (const m of doc.memories) if (m.source.role === 'team' && isEffective(m) && !present.has(m.id)) {
    transition(m, 'retired', 'removed from the shared memory by a teammate');
    news.push({ change: 'ended', m, author: null });
  }
  return news;
}

/** One sentence for the session start: what git brought in, and from whom. */
export function announce(news) {
  if (!news.length) return null;
  const group = (kind, verb) => {
    const items = news.filter((x) => x.change === kind);
    if (!items.length) return null;
    const who = [...new Set(items.map((x) => x.author).filter(Boolean))];
    const shown = items.slice(0, 3).map((x) => `[${x.m.id}] "${clip(x.m.statement, 70)}"`).join('; ');
    return `${items.length} ${verb}${who.length ? ` by ${who.join(', ')}` : ''} (${shown}${items.length > 3 ? `; and ${items.length - 3} more` : ''})`;
  };
  const parts = [group('new', 'new rule(s) added'), group('changed', 'changed'), group('ended', 'ended')].filter(Boolean);
  return `Since your last session here, git brought in ${parts.join(', ')}.`;
}
