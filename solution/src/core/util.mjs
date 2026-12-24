// Small shared helpers: path normalization, globbing, tokenization, similarity.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

export const nowIso = () => new Date().toISOString();

export function newId(prefix = 'mem') {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/** On Windows, Git Bash (`/c/Users/...`), Cygwin (`/cygdrive/c/...`) and WSL (`/mnt/c/...`) spell
 *  drive paths differently; map them to `C:/...` so they resolve inside the project. */
export function nativeDrivePath(p, platform = process.platform) {
  if (platform !== 'win32') return p;
  const m = /^(?:\/mnt|\/cygdrive)?\/([a-zA-Z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${m[2] || '/'}` : p;
}

/** Forward-slash path relative to root; '' for the root itself; null if outside. */
export function relToRoot(root, p) {
  if (!p) return null;
  const abs = path.resolve(root, nativeDrivePath(String(p)));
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

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** The words of a text in a row, without case or punctuation: for "is this in there, word for word?" */
export const normText = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

export function tokenize(text, { keepStop = false } = {}) {
  const out = [];
  for (const raw of String(text || '').normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}_@.-]+/u)) {
    for (const part of raw.split(/[._-]+/)) {
      if (!part) continue;
      if (!/^[a-z0-9@]+$/.test(part)) {
        for (const { segment, isWordLike } of wordSegmenter.segment(part)) {
          if (!isWordLike) continue;
          if (/[Ѐ-ӿ]/.test(segment) && segment.length >= 2) out.push(segment, ...cyrillicForms(segment));
          else out.push(segment);
        }
        continue;
      }
      if (part.length < 2) continue;
      if (!keepStop && STOP.has(part)) continue;
      out.push(stem(part));
    }
  }
  return out;
}

// Cyrillic: a 5-letter prefix absorbs most inflection ("пошук", "пошуку", "пошуком"),
// and a Latin transliteration lets borrowed tech words meet their English form ("постгрес" -> "postgres").
const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', є: 'ie', ё: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia', "'": '' };
const CYR_STOP = new Set(['це', 'що', 'як', 'для', 'та', 'або', 'але', 'не', 'на', 'по', 'до', 'від', 'ми', 'ти', 'він', 'вона', 'вони', 'мені', 'треба', 'будь', 'ласка', 'это', 'что', 'как', 'для', 'или', 'но', 'мы', 'ты', 'он', 'она', 'они', 'мне', 'надо', 'пожалуйста', 'чтобы', 'щоб']);
// A small glossary mapping Cyrillic terms to English of common development words, matched by word start,
// so "запусти базу" can meet "start the database". Deliberately short; aliases cover the rest.
const GLOSSARY = [
  ['баз', 'database'], ['бд', 'database'], ['тест', 'test'], ['лог', 'log'], ['пошук', 'search'], ['поиск', 'search'],
  ['деплой', 'deploy'], ['розгорт', 'deploy'], ['гілк', 'branch'], ['ветк', 'branch'], ['міграц', 'migration'], ['миграц', 'migration'],
  ['запуск', 'start'], ['запуст', 'start'], ['стартуй', 'start'], ['встанов', 'install'], ['установ', 'install'], ['залежн', 'dependency'],
  ['зависим', 'dependency'], ['скрипт', 'script'], ['конфіг', 'config'], ['конфиг', 'config'], ['налашт', 'config'], ['настро', 'config'],
  ['помилк', 'error'], ['ошибк', 'error'], ['файл', 'file'], ['папк', 'folder'], ['сервер', 'server'], ['порт', 'port'],
  ['коміт', 'commit'], ['коммит', 'commit'], ['пуш', 'push'], ['запуш', 'push'], ['реліз', 'release'], ['релиз', 'release'],
  ['збірк', 'build'], ['сборк', 'build'], ['зібра', 'build'], ['собер', 'build'], ['цін', 'price'], ['цен', 'price'], ['замовл', 'order'],
  ['заказ', 'order'], ['оплат', 'payment'], ['платіж', 'payment'], ['платеж', 'payment'], ['повернен', 'refund'], ['возврат', 'refund'],
  ['користувач', 'user'], ['пользоват', 'user'], ['локальн', 'local'], ['середовищ', 'environment'], ['окружен', 'environment'],
  ['змінн', 'variable'], ['переменн', 'variable'], ['доступ', 'access'], ['дан', 'data'], ['клієнт', 'customer'], ['клиент', 'customer'],
  ['редагу', 'edit'], ['редактир', 'edit'], ['змін', 'change'], ['измен', 'change'], ['видал', 'delete'], ['удал', 'delete'],
  ['документац', 'docs'], ['схем', 'schema'], ['таблиц', 'table'], ['запит', 'query'], ['запрос', 'request'], ['черг', 'queue'], ['очеред', 'queue'],
];
function cyrillicForms(w) {
  if (CYR_STOP.has(w)) return [];
  const forms = [w.length > 5 ? w.slice(0, 5) : w];
  const lat = [...w].map((ch) => CYR[ch] ?? ch).join('');
  if (/^[a-z0-9]+$/.test(lat) && lat.length >= 3) forms.push(stem(lat));
  for (const [pre, en] of GLOSSARY) if (w.startsWith(pre) && (pre.length >= 4 || w.length <= pre.length + 4)) { forms.push(stem(en)); break; }
  return forms;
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
