// Persistence layer. One JSON document per project in <project>/.engram/memory.json.
//
// Guarantees:
//  - Every write goes through commit(), which runs the Secret Firewall over the WHOLE
//    document first. If anything fails the scan, nothing is written.
//  - Writes are atomic (temp file in the same directory + rename) and serialized
//    across concurrent sessions with an exclusive lock file.
//  - A corrupt document is moved aside (never parsed into memory again) and a fresh
//    one is started; the last good copy (memory.json.bak) is tried first.
//  - .engram/ contains its own .gitignore ("*"), so the project's ignore files are never edited.
import fs from 'node:fs';
import path from 'node:path';
import { scanValue, loadKnownValues, knownValueSource } from '../security/firewall.mjs';
import { toplevel, rootCommit } from './git.mjs';
import { nowIso, readJson } from './util.mjs';

export const SCHEMA_VERSION = 1;
export const DIR_NAME = '.engram';

export function projectRoot(cwd) {
  const start = process.env.CLAUDE_PROJECT_DIR || cwd || process.cwd();
  const top = toplevel(start);
  return path.resolve(top || start);
}

export function storeDir(root) { return path.join(root, DIR_NAME); }

function ensureDir(root) {
  const dir = storeDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const gi = path.join(dir, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '# ENGRAM project memory: local only, never committed.\n*\n');
  return dir;
}

export function emptyDoc(root) {
  return {
    schema: SCHEMA_VERSION,
    project: { name: path.basename(root), rootCommit: rootCommit(root), createdAt: nowIso() },
    config: { blockAfterViolations: 1, contextBudgetChars: 4000, retireUnusedInferredDays: 30, holdFirstWrite: true, editInstructionFiles: true, publish: false, idleSessions: 20 },
    memories: [],
    counters: { secretRejections: 0, blockedActions: 0, warnings: 0, lessonsLearned: 0, expired: 0, superseded: 0, merged: 0, retired: 0, staled: 0, captured: 0, holds: 0, lineEdits: 0 },
    seenEvents: [],
  };
}

function migrate(doc, root) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.memories)) return null;
  if (!doc.schema) doc.schema = 1;
  if (doc.schema > SCHEMA_VERSION) return doc; // newer plugin wrote it: read-only use
  const base = emptyDoc(root);
  doc.config = { ...base.config, ...(doc.config || {}) };
  doc.counters = { ...base.counters, ...(doc.counters || {}) };
  doc.seenEvents = Array.isArray(doc.seenEvents) ? doc.seenEvents : [];
  doc.project = doc.project || base.project;
  return doc;
}

export function load(root) {
  const file = path.join(storeDir(root), 'memory.json');
  if (!fs.existsSync(file)) return emptyDoc(root);
  let doc = migrate(readJson(file, null), root);
  if (doc) return doc;
  // Corrupt: quarantine it and fall back to the last good copy.
  try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* ignore */ }
  doc = migrate(readJson(`${file}.bak`, null), root);
  return doc || emptyDoc(root);
}

function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

/** Windows refuses to replace a file another process is reading at that instant: retry briefly. */
function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (i >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { try { fs.unlinkSync(from); } catch { /* ignore */ } throw e; }
      sleep(15);
    }
  }
}

function withLock(root, fn) {
  const dir = ensureDir(root);
  const lock = path.join(dir, '.lock');
  const deadline = Date.now() + 4000;
  let fd = null;
  while (fd === null) {
    try { fd = fs.openSync(lock, 'wx'); } catch (e) {
      // On Windows a lock file being deleted by another process reports EPERM/EACCES for a moment.
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) { fs.unlinkSync(lock); continue; } } catch { /* raced */ }
      if (Date.now() > deadline) throw new Error('engram: store is locked by another session');
      sleep(25);
    }
  }
  try { return fn(); } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(lock); } catch { /* ignore */ }
  }
}

export class SecretRejected extends Error {
  constructor(reason, field) { super(`refused: content looks like a credential (${reason})`); this.reason = reason; this.field = field; }
}

/** For ENGRAM_DEBUG only: which field and which known variable NAME matched (never a value). */
function rejection(scan, value) {
  const e = new SecretRejected(scan.reason, scan.field);
  if (process.env.ENGRAM_DEBUG && scan.reason === 'known-secret-value') {
    const walk = (v) => { if (typeof v === 'string') return knownValueSource(v); if (v && typeof v === 'object') { for (const x of Object.values(v)) { const r = walk(x); if (r) return r; } } return null; };
    e.message += ` at ${scan.field}, matching ${walk(value) || '?'}`;
  }
  return e;
}

/** Write a JSON file atomically after a firewall scan. Used for every file ENGRAM persists. */
export function safeWriteJson(root, name, value) {
  loadKnownValues(root);
  const scan = scanValue(value);
  if (!scan.ok) throw rejection(scan, value);
  const dir = ensureDir(root);
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  renameRetry(tmp, file);
}

/** Same as safeWriteJson for text files (generated MEMORY.md). */
export function safeWriteText(root, name, text) {
  loadKnownValues(root);
  const scan = scanValue(text);
  if (!scan.ok) throw rejection(scan, text);
  const file = path.join(ensureDir(root), name);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  renameRetry(tmp, file);
}

/**
 * Transaction: lock, re-read the latest document, apply `mutate(doc)`, scan, write.
 * If mutate throws SecretRejected the rejection counter is still persisted (counter only).
 */
export function transact(root, mutate) {
  return withLock(root, () => {
    const doc = load(root);
    let result;
    try {
      result = mutate(doc);
    } catch (e) {
      if (e instanceof SecretRejected) {
        const fresh = load(root);
        fresh.counters.secretRejections++;
        writeDoc(root, fresh);
      }
      throw e;
    }
    writeDoc(root, doc);
    return result;
  });
}

function writeDoc(root, doc) {
  if (doc.seenEvents.length > 500) doc.seenEvents = doc.seenEvents.slice(-300);
  const dir = ensureDir(root);
  const file = path.join(dir, 'memory.json');
  // Keep the previous good document as .bak (it already passed the firewall when written).
  if (fs.existsSync(file)) { try { fs.copyFileSync(file, `${file}.bak`); } catch { /* ignore */ } }
  safeWriteJson(root, 'memory.json', doc);
}

/** Overwrite both the document and its backup (used by forget so no copy keeps deleted content). */
export function transactPurge(root, mutate) {
  return withLock(root, () => {
    const doc = load(root);
    const result = mutate(doc);
    safeWriteJson(root, 'memory.json', doc);
    safeWriteJson(root, 'memory.json.bak', doc);
    for (const n of fs.readdirSync(storeDir(root))) if (n.startsWith('memory.json.corrupt-')) fs.unlinkSync(path.join(storeDir(root), n));
    return result;
  });
}

export { withLock };
