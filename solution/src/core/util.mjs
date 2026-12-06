// Small shared helpers: path normalization, globbing, tokenization, similarity.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

export const nowIso = () => new Date().toISOString();

export function newId(prefix = 'mem') {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/** Forward-slash path relative to root; '' for the root itself; null if outside. */
export function relToRoot(root, p) {
  if (!p) return null;
  const abs = path.resolve(root, String(p));
  let real = abs;
  // Resolve symlinks of the deepest existing ancestor so a symlink cannot hide a protected target.
  try {
    let probe = abs; const tail = [];
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) { tail.unshift(path.basename(probe)); probe = path.dirname(probe); }
    real = path.join(fs.realpathSync.native(probe), ...tail);
  } catch { /* keep abs */ }
  let rootReal = root;
  try { rootReal = fs.realpathSync.native(root); } catch { /* keep */ }
  let rel = path.relative(rootReal, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    rel = path.relative(root, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  }
  return rel.split(path.sep).join('/');
}

const globCache = new Map();
/** Glob → RegExp. Supports **, *, ?, {a,b}. A pattern without '/' matches a basename anywhere;
 *  a pattern naming a directory ("src/auth" or "src/auth/") also matches everything below it. */
export function globToRegExp(glob) {
  if (globCache.has(glob)) return globCache.get(glob);
  let g = String(glob).trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (g.endsWith('/')) g += '**';
  const anywhere = !g.includes('/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') { i++; if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*'; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { const j = g.indexOf('}', i); if (j > i) { re += '(?:' + g.slice(i + 1, j).split(',').map(escapeRe).join('|') + ')'; i = j; } else re += '\\{'; }
    else re += escapeRe(c);
  }
  const hasWildcard = /[*?{]/.test(g);
  const body = hasWildcard ? re : re + '(?:/.*)?';
  const rx = new RegExp(anywhere ? `(?:^|/)${body}$` : `^${body}$`, process.platform === 'win32' ? 'i' : '');
  globCache.set(glob, rx);
  return rx;
}

export function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function matchesAny(relPath, globs) {
  if (relPath == null || !Array.isArray(globs) || !globs.length) return false;
  return globs.some((g) => globToRegExp(g).test(relPath));
}

const STOP = new Set(('a an the and or but if then else of to in on at by for with from as is are was were be been being it its this that these those '
  + 'we you i me my our your they them he she do does did done not no yes can could should would will just so very please also into about '
  + 'all any some there here when what which who how why use using used make sure let lets get got have has had want need').split(' '));

export function stem(w) {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokenize(text, { keepStop = false } = {}) {
  const out = [];
  for (const raw of String(text || '').toLowerCase().split(/[^a-z0-9_@.-]+/)) {
    for (const part of raw.split(/[._-]+/)) {
      if (part.length < 2) continue;
      if (!keepStop && STOP.has(part)) continue;
      out.push(stem(part));
    }
  }
  return out;
}

export function jaccard(a, b) {
  const A = new Set(a), B = new Set(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function normalizeStatement(s) {
  return String(s || '').toLowerCase().replace(/[`'"]/g, '').replace(/\s+/g, ' ').replace(/[.!\s]+$/, '').trim();
}

export function slug(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'general';
}

export function clip(s, n) {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

/** Path-ish strings mentioned in free text (src/auth/login.ts, ./lib, *.tsx). */
export function extractPaths(text) {
  const out = new Set();
  const re = /(?:^|[\s`'"(\[])((?:\.{0,2}\/)?[A-Za-z0-9_@*.-]+(?:\/[A-Za-z0-9_@*.-]+)+\/?|[A-Za-z0-9_-]+\.[A-Za-z]{1,6})(?=$|[\s`'"),:;\]])/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const p = m[1].replace(/^\.\//, '');
    if (/^https?:/.test(p) || /^\d+(\.\d+)+$/.test(p)) continue;
    out.add(p);
  }
  return [...out];
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
