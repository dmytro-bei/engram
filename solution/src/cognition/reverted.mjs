// Lines that were changed back.
//
// When someone removes or rewrites what Claude wrote in an earlier session, there is usually a
// rule behind it that nobody said out loud. ENGRAM notes which lines Claude wrote (short hashes
// only, never the text), and at the next session start checks with git whether most of them are
// gone. If so, Claude is told once, with the commit and its author, and asks whether a rule is
// behind it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { storeDir, safeWriteJson } from '../core/store.mjs';
import { git, currentBranch, headSha, renamedTo, userName } from '../core/git.mjs';
import { readJson, nowIso } from '../core/util.mjs';

const FILE = 'written.json';
const MAX_FILES = 200, MAX_LINES = 60;
const SKIP = /(^|\/)(CLAUDE(\.local)?\.md|AGENTS\.md)$|^\.claude\/|^\.engram\//;

const norm = (l) => l.trim().replace(/\s+/g, ' ');
const telling = (l) => l.length >= 12 && /[A-Za-z0-9]{3}/.test(l);
const key = (l) => crypto.createHash('sha1').update(l).digest('hex').slice(0, 12);
const keysOf = (text) => new Set(String(text || '').split(/\r?\n/).map(norm).filter(telling).map(key));
const sessionKey = (id) => crypto.createHash('sha1').update(String(id || '')).digest('hex').slice(0, 8);

const load = (root) => readJson(path.join(storeDir(root), FILE), { edits: {} });
const save = (root, doc) => { try { safeWriteJson(root, FILE, doc); } catch { /* best effort: hashes only */ } };

/** Note the lines a file tool just wrote. `before` is the replaced text (Edit) or null (Write). */
export function noteWritten(root, rel, { added, before = null, sessionId }) {
  if (!rel || SKIP.test(rel)) return;
  let had = keysOf(before);
  if (before == null) { const old = git(root, ['show', `HEAD:${rel}`]); had = keysOf(old); }
  const lines = [...keysOf(added)].filter((k) => !had.has(k));
  if (!lines.length) return;
  const doc = load(root);
  const s = sessionKey(sessionId);
  const prev = doc.edits[rel]?.session === s ? doc.edits[rel].lines : [];
  doc.edits[rel] = { at: nowIso().slice(0, 16) + 'Z', session: s, branch: currentBranch(root) || null, head: (headSha(root) || '').slice(0, 12) || null, lines: [...new Set([...prev, ...lines])].slice(-MAX_LINES) };
  const names = Object.keys(doc.edits);
  for (const n of names.slice(0, Math.max(0, names.length - MAX_FILES))) delete doc.edits[n];
  save(root, doc);
}

/** At the end of a turn: forget lines Claude itself took out again (its own undo, a formatter). */
export function settleWritten(root, sessionId) {
  const doc = load(root);
  const s = sessionKey(sessionId);
  let changed = false;
  for (const [rel, e] of Object.entries(doc.edits)) {
    if (e.session !== s) continue;
    let now; try { now = keysOf(fs.readFileSync(path.join(root, rel), 'utf8')); } catch { continue; }
    const kept = e.lines.filter((k) => now.has(k));
    if (kept.length !== e.lines.length) { changed = true; if (kept.length) e.lines = kept; else delete doc.edits[rel]; }
  }
  if (changed) save(root, doc);
}

/**
 * Files where at least half of what Claude wrote in an earlier session is gone. Each is reported
 * once: its entry is dropped. Returns [{file, gone, total, at, how}].
 */
export function changedBack(root, sessionId) {
  const doc = load(root);
  const s = sessionKey(sessionId);
  const branch = currentBranch(root);
  const me = userName(root);
  const out = [];
  let changed = false;
  for (const [rel, e] of Object.entries(doc.edits)) {
    if (e.session === s || (e.branch && branch && e.branch !== branch)) continue;
    let file = rel;
    let text = null;
    try { text = fs.readFileSync(path.join(root, file), 'utf8'); } catch {
      const to = renamedTo(root, rel);
      if (to) { try { text = fs.readFileSync(path.join(root, to), 'utf8'); file = to; } catch { /* gone */ } }
    }
    const now = keysOf(text);
    const gone = e.lines.filter((k) => !now.has(k)).length;
    if (gone * 2 < e.lines.length) continue;
    // Who took them out: still in HEAD means the change is not committed yet.
    let how;
    const inHead = keysOf(git(root, ['show', `HEAD:${file}`]));
    if (e.lines.filter((k) => inHead.has(k)).length * 2 > e.lines.length) how = text == null ? 'the file was deleted, which is not committed yet' : 'in changes that are not committed yet';
    else {
      const c = e.head ? git(root, ['log', '-n', '1', '--format=%h%x09%an%x09%s', `${e.head}..HEAD`, '--', rel, ...(file !== rel ? [file] : [])]) : null;
      if (c) { const [sha, author, ...subj] = c.split('\t'); how = author && me && author === me ? `in your commit ${sha} "${subj.join(' ')}"` : `in commit ${sha} by ${author || 'someone'} "${subj.join(' ')}"`; }
      else how = 'taken out again before they were ever committed';
    }
    out.push({ file: rel, gone, total: e.lines.length, at: e.at, how });
    delete doc.edits[rel]; changed = true;
  }
  if (changed) save(root, doc);
  return out;
}
