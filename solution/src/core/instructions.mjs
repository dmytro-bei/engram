// The project's own instruction files (CLAUDE.md, AGENTS.md, .claude/rules/*.md): the few
// narrow edits ENGRAM makes to them itself.
//
//  - replaceRule:  an outdated rule line is replaced where it stands by the rule that replaced it.
//  - replaceInRule: a path a line names is corrected after git says the file was renamed.
//  - publish:      an optional generated section (between markers) and one rules file per folder.
//
// Every other line of a file is written back byte for byte (line endings included). Only text
// that already passed the secret firewall is inserted, and the write is atomic.
import fs from 'node:fs';
import path from 'node:path';
import { blocksOf, plain, GENERATED_START, GENERATED_END } from '../cognition/observer.mjs';
import { scanString, isSecretPath } from '../security/firewall.mjs';
import { normalizeStatement } from './util.mjs';

// Markdown inside the project that an instruction file can be or import; never a project document of another kind.
const NOT_INSTRUCTIONS = /(^|\/)(readme|changelog|license|contributing|code_of_conduct|security)(\.[a-z-]+)?\.md$/i;
const editable = (rel) => /\.md$/i.test(rel) && !NOT_INSTRUCTIONS.test(rel) && !rel.includes('..') && !path.isAbsolute(rel) && !isSecretPath(rel);

function read(root, rel) {
  if (!editable(rel)) return null;
  try {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    return { text, eol: text.includes('\r\n') ? '\r\n' : '\n', lines: text.split(/\r?\n/) };
  } catch { return null; }
}

/** Atomic write of an instruction file. `added` is the only new text; it must pass the firewall. */
function write(root, rel, lines, eol, added) {
  for (const a of added) if (scanString(a)) return false;
  const file = path.join(root, rel);
  const tmp = `${file}.${process.pid}.engram.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, lines.join(eol));
    fs.renameSync(tmp, file);
    return true;
  } catch { try { fs.unlinkSync(tmp); } catch { /* nothing to clean */ } return false; }
}

const parseAt = (at) => { const m = /^(.*):(\d+)$/.exec(String(at || '')); return m ? { file: m[1], line: Number(m[2]) } : null; };

/** The block holding `statement`: at the recorded line, else wherever the same text now stands. */
function locate(f, line, statement) {
  const want = normalizeStatement(statement);
  const blocks = blocksOf(f.text);
  const whole = (b) => normalizeStatement(plain(b.text)) === want;
  const holds = (b) => normalizeStatement(plain(b.text)).includes(want);
  return blocks.find((b) => b.line === line && whole(b)) || blocks.find(whole)
    || (() => { const b = blocks.find((x) => x.line === line && holds(x)) || blocks.find(holds); return b ? { ...b, part: true } : null; })();
}

/**
 * Replace the rule written at `at` ("file:line") by `newText`, where it stands.
 * A whole list item or paragraph is replaced whole, keeping its bullet and indent. A rule that is
 * one sentence of a longer paragraph is replaced only when that sentence stands on one line.
 * Returns {ok, file, line} or {ok:false, why}.
 */
export function replaceRule(root, at, oldStatement, newText) {
  const where = parseAt(at);
  const f = where && read(root, where.file);
  if (!f) return { ok: false, why: 'not an instruction file ENGRAM edits' };
  const b = locate(f, where.line, oldStatement);
  if (!b) return { ok: false, why: 'the line was not found as recorded' };
  const text = String(newText).replace(/\s+/g, ' ').trim();
  const first = f.lines[b.line - 1];
  let lines;
  if (!b.part) {
    const prefix = /^(\s*(?:[-*+]|\d+[.)])\s+|\s*)/.exec(first)[1];
    lines = [...f.lines.slice(0, b.line - 1), prefix + text, ...f.lines.slice(b.end)];
  } else {
    // One sentence inside a longer item: only when it stands, as written, on a single line.
    const i = f.lines.slice(b.line - 1, b.end).findIndex((l) => l.includes(oldStatement));
    if (i < 0) return { ok: false, why: 'the rule is part of a longer paragraph that wraps' };
    const n = b.line - 1 + i;
    lines = [...f.lines]; lines[n] = lines[n].replace(oldStatement, text);
  }
  return write(root, where.file, lines, f.eol, [text]) ? { ok: true, file: where.file, line: b.line } : { ok: false, why: 'the file could not be written' };
}

/** Correct one word (a renamed path) inside the rule written at `at`. Returns {ok, file, line, text}. */
export function replaceInRule(root, at, statement, from, to, { word = false } = {}) {
  // word: only where `from` stands as a word of its own ("npm", never the "npm" inside "pnpm").
  const re = word ? new RegExp(`(?<![\\w-])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g') : null;
  const where = parseAt(at);
  const f = where && read(root, where.file);
  if (!f) return { ok: false };
  const b = locate(f, where.line, statement);
  if (!b) return { ok: false };
  const lines = [...f.lines];
  let hit = false;
  for (let n = b.line - 1; n < b.end; n++) {
    const next = re ? lines[n].replace(re, to) : lines[n].split(from).join(to);
    if (next !== lines[n]) { lines[n] = next; hit = true; }
  }
  if (!hit || !write(root, where.file, lines, f.eol, [to])) return { ok: false };
  return { ok: true, file: where.file, line: b.line, text: plain(blocksOf(lines.join('\n')).find((x) => x.line === b.line)?.text || '') };
}

/** Which instruction file holds the generated section: CLAUDE.md, else .claude/CLAUDE.md. */
function launchFile(root) {
  if (fs.existsSync(path.join(root, 'CLAUDE.md'))) return 'CLAUDE.md';
  if (fs.existsSync(path.join(root, '.claude/CLAUDE.md'))) return '.claude/CLAUDE.md';
  return 'CLAUDE.md';
}

/**
 * Write (or remove, when `ruleLines` is empty) the generated section. Only the span between the
 * markers changes; a file without one gets it appended. Returns the file changed, or null.
 */
export function publishSection(root, ruleLines) {
  const rel = launchFile(root);
  const existing = read(root, rel);
  if (!existing && !ruleLines.length) return null;
  const eol = existing?.eol || '\n';
  const section = ruleLines.length ? [GENERATED_START, '## Project memory', '<!-- Written from .engram/ by ENGRAM. Change a rule with /engram:remember or /engram:retire, not by hand. -->', ...ruleLines, GENERATED_END] : [];
  let lines;
  if (!existing) {
    // A project with only AGENTS.md: a new CLAUDE.md must import it, or Claude Code stops reading it.
    lines = [...(fs.existsSync(path.join(root, 'AGENTS.md')) ? ['@AGENTS.md', ''] : []), ...section, ''];
  } else {
    const start = existing.lines.findIndex((l) => l.includes(GENERATED_START));
    const end = start < 0 ? -1 : existing.lines.findIndex((l, i) => i > start && l.includes(GENERATED_END));
    if (start >= 0 && end > start) {
      const before = existing.lines.slice(0, start), after = existing.lines.slice(end + 1);
      if (!section.length) { while (before.length && before[before.length - 1] === '' && after[0] === '') before.pop(); }
      lines = [...before, ...section, ...after];
    } else if (!section.length) return null;
    else {
      const body = [...existing.lines];
      while (body.length && body[body.length - 1] === '') body.pop();
      lines = [...body, ...(body.length ? [''] : []), ...section, ''];
    }
    if (lines.join(eol) === existing.text) return null;
  }
  return write(root, rel, lines, eol, ruleLines) ? rel : null;
}

const RULES_DIR = '.claude/rules';
const OWN_PREFIX = 'engram-';

/**
 * One generated rules file per folder, with `paths:` front matter so Claude Code loads it when it
 * works there. `groups` is [{folder, globs, lines}]. Files of folders no longer wanted are removed.
 */
export function publishFolderRules(root, groups) {
  const dir = path.join(root, RULES_DIR);
  const wanted = new Map();
  for (const g of groups) {
    let name = `${OWN_PREFIX}${g.folder.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'scoped'}`;
    for (let n = 2; wanted.has(`${name}.md`); n++) name = `${name.replace(/-\d+$/, '')}-${n}`;
    const text = ['---', 'paths:', ...[...new Set(g.globs)].sort().map((p) => `  - "${p}"`), '---',
      '<!-- Written from .engram/ by ENGRAM. Change a rule with /engram:remember or /engram:retire, not by hand. -->', '',
      `# Rules for ${g.folder}`, '', ...g.lines, ''].join('\n');
    wanted.set(`${name}.md`, { text, added: [...g.lines, ...g.globs] });
  }
  const changed = [];
  let have = [];
  try { have = fs.readdirSync(dir).filter((n) => n.startsWith(OWN_PREFIX) && n.endsWith('.md')); } catch { /* none yet */ }
  for (const n of have) if (!wanted.has(n)) { try { fs.unlinkSync(path.join(dir, n)); changed.push(`${RULES_DIR}/${n} (removed)`); } catch { /* ignore */ } }
  for (const [n, w] of wanted) {
    let cur = null; try { cur = fs.readFileSync(path.join(dir, n), 'utf8'); } catch { /* new */ }
    if (cur === w.text) continue;
    if (write(root, `${RULES_DIR}/${n}`, w.text.split('\n'), '\n', w.added)) changed.push(`${RULES_DIR}/${n}`);
  }
  return changed;
}

/** Is this one of ENGRAM's own generated rules files (never indexed as a human-written rule)? */
export const isGeneratedRulesFile = (rel) => new RegExp(`^${RULES_DIR.replace('.', '\\.')}/${OWN_PREFIX}[^/]+\\.md$`).test(rel);
