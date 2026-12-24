// Guardian: deterministic policy evaluation for proposed tool calls.
// Natural language never becomes code here: a rule can only carry one of four
// validated predicate kinds (schema.cleanEnforce), evaluated by fixed functions.
import { relToRoot, matchesAny, escapeRe } from '../core/util.mjs';
import path from 'node:path';
import { writeTargets, readTargets, runsCommand, commands, cdDirs, withoutHeredocs } from '../core/shell.mjs';
import { isEffective } from '../core/schema.mjs';

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const MOST_PLACES = 1500;
/** Normalize a tool call into the facts policies look at. */
export function describeAction(root, toolName, input = {}) {
  const a = { tool: toolName, kind: 'other', paths: [], rawPaths: [], readPaths: [], content: '', command: null };
  let rawReads = [];
  if (FILE_TOOLS.has(toolName)) {
    a.kind = 'write';
    const p = input.file_path || input.notebook_path || input.path;
    if (p) a.rawPaths.push(String(p));
    if (toolName === 'Write') a.content = String(input.content || '');
    else if (toolName === 'Edit') a.content = String(input.new_string || '');
    else if (toolName === 'MultiEdit') a.content = (input.edits || []).map((e) => e?.new_string || '').join('\n');
    else if (toolName === 'NotebookEdit') a.content = String(input.new_source || '');
  } else if (toolName === 'Bash') {
    a.kind = 'bash';
    a.command = String(input.command || '');
    // `cd sub && echo x > ../file`: also resolve relative targets against every cd'd directory.
    let dirs = [];
    const look = (cmd) => { a.rawPaths = [...new Set(writeTargets(cmd))]; rawReads = [...new Set(readTargets(cmd))]; dirs = [...new Set(cdDirs(cmd))]; return (dirs.length + 1) * (a.rawPaths.length + rawReads.length) > MOST_PLACES; };
    // Each place costs a few file-system lookups, and the hook has seconds, not minutes. Text that a
    // command only writes into a file ("<item>" in a page of XML) names no places, so it goes first.
    if (look(a.command) && look(withoutHeredocs(a.command))) { a.unread = true; dirs = []; a.rawPaths = a.rawPaths.slice(0, MOST_PLACES); rawReads = rawReads.slice(0, MOST_PLACES); }
    const withDirs = (list) => { const extra = []; for (const t of list) if (!path.isAbsolute(t)) for (const d of dirs) extra.push(path.join(path.resolve(root, d), t)); return [...list, ...extra]; };
    if (dirs.length) { a.rawPaths = withDirs(a.rawPaths); rawReads = withDirs(rawReads); }
  } else if (toolName === 'Read' || toolName === 'Grep' || toolName === 'Glob') {
    a.kind = 'read';
    const p = input.file_path || input.path;
    if (p) a.rawPaths.push(String(p));
    // Glob {pattern: "secrets/**/*.json"}: the folder before the first wildcard is what it lists.
    if (toolName === 'Glob' && input.pattern) {
      const base = String(input.pattern).replace(/\\/g, '/').split('/').filter((s, i, all) => !/[*?[{]/.test(s) && all.slice(0, i).every((x) => !/[*?[{]/.test(x))).join('/');
      if (base) a.rawPaths.push(p ? path.join(String(p), base) : base);
    }
  }
  const rel = (list) => list.map((p) => relToRoot(root, p)).filter((p) => p != null && p !== '');
  a.paths = rel(a.rawPaths);
  a.readPaths = a.kind === 'read' ? a.paths : rel(rawReads);
  return a;
}

/** Which of these texts stand in the content as words of their own? */
export function contentHits(content, words) {
  return words.filter((w) => new RegExp(`(^|[^A-Za-z0-9_$])${escapeRe(w)}($|[^A-Za-z0-9_])`).test(content));
}

/** Does memory m's predicate apply to action a? Returns a short reason or null. */
export function predicateMatch(m, a, session = {}) {
  const e = m.enforce;
  if (!e) return null;
  switch (e.kind) {
    case 'protect_path': {
      const mode = e.mode || 'write';
      if (mode !== 'read' && (a.kind === 'write' || a.kind === 'bash')) {
        const hit = a.paths.find((p) => matchesAny(p, e.paths));
        if (hit) return `${a.kind === 'bash' ? 'command writes to' : 'modifies'} ${hit}, which is protected (${e.paths.join(', ')})`;
      }
      if (mode !== 'write') {
        // A folder itself (Grep/Glob over "data") is inside a protected "data/**".
        const hit = a.readPaths.find((p) => matchesAny(p, e.paths) || matchesAny(`${p}/x`, e.paths));
        if (hit) return `${a.kind === 'bash' ? 'command reads' : 'reads'} ${hit}, which must not be read (${e.paths.join(', ')})`;
      }
      return null;
    }
    case 'forbid_command': {
      if (a.kind !== 'bash') return null;
      const hit = e.commands.find((c) => runsCommand(a.command, c));
      return hit ? `runs \`${hit}\`, which this project does not allow` : null;
    }
    case 'forbid_content': {
      if (a.kind !== 'write' || !a.content) return null;
      if (e.paths?.length && !a.paths.some((p) => matchesAny(p, e.paths))) return null;
      const hits = contentHits(a.content, e.contains);
      return hits.length ? `adds ${hits.map((h) => `\`${h}\``).join(', ')} to ${a.paths[0] || 'a file'}` : null;
    }
    case 'avoid_command': {
      if (a.kind !== 'bash') return null;
      const hit = e.commands.find((c) => runsCommand(a.command, c));
      if (!hit) return null;
      // The working form is the failed one plus what made the difference: when that is there, it is the working form.
      if (e.needs?.length ? e.needs.every((w) => a.command.includes(w)) : a.command.includes(e.instead)) return null;
      return `runs \`${hit}\`, a way that is known to fail here; \`${e.instead}\` works`;
    }
    case 'require_before': {
      if (a.kind !== 'bash' || !runsCommand(a.command, e.command)) return null;
      const segs = commands(a.command).map((s) => s.join(' '));
      const idxCmd = segs.findIndex((s) => runsCommand(s, e.command));
      const idxPre = segs.findIndex((s) => runsCommand(s, e.prerequisite));
      if (idxPre >= 0 && idxPre < idxCmd) return null;
      if ((session.ran || []).some((sig) => runsCommand(sig, e.prerequisite))) return null;
      return `runs \`${e.command}\` without first running \`${e.prerequisite}\` in this session`;
    }
  }
  return null;
}

export const canBlock = (m) => ['explicit', 'written'].includes(m.source.authority);

/** Level a matching rule acts at right now. */
export function effectiveLevel(m, config) {
  if (!canBlock(m)) return 'advisory';
  if (m.enforcement.requested === 'block') return 'block';
  if (m.enforcement.violations >= (config.blockAfterViolations ?? 1)) return 'block';
  return m.enforcement.violations > 0 ? 'warning' : 'advisory';
}

/**
 * Evaluate all effective rules. Returns
 *   {decision: 'allow'|'warn'|'deny', denies: [...], warns: [...]}
 * each item {m, why, level}.
 */
export function evaluate(doc, root, toolName, input, session) {
  const a = describeAction(root, toolName, input);
  const denies = [], warns = [], avoids = [];
  for (const m of doc.memories) {
    if (!m.enforce || !isEffective(m)) continue;
    const why = predicateMatch(m, a, session);
    if (!why) continue;
    // A lesson about a way that fails is not a rule someone broke: it is held once, never counted.
    if (m.enforce.kind === 'avoid_command') { avoids.push({ m, why, level: 'hold' }); continue; }
    const level = effectiveLevel(m, doc.config);
    (level === 'block' ? denies : warns).push({ m, why, level });
  }
  return { action: a, decision: denies.length ? 'deny' : warns.length ? 'warn' : 'allow', denies, warns, avoids };
}

/**
 * Provenance lines for a blocked rule, from the saved record only: who (the named decider or
 * the file a written rule comes from; a bare "user" is not a name), and when (the stated
 * decision date, else the date ENGRAM recorded it, labelled as such). Unknown parts are left out.
 */
function provenance(m) {
  const out = [];
  const by = m.source?.by;
  if (by && by !== 'user') out.push(m.source.authority === 'written' ? `Written in: ${by}` : `Decided by: ${by}`);
  const decided = m.decidedOn && (m.decidedOn.date || m.decidedOn.text);
  if (decided) out.push(`Decided on: ${decided}`);
  else if (m.createdAt) out.push(`Recorded on: ${m.createdAt.slice(0, 10)}`);
  out.push(`Saved record: .engram/MEMORY.md, entry ${m.id}`);
  return out;
}

export function denyMessage(denies) {
  const lines = denies.map(({ m, why }) => {
    const n = m.enforcement.violations;
    const hist = n ? ` It was already broken ${n} time${n > 1 ? 's' : ''}, so ENGRAM now blocks it.` : ' The user asked for this rule to be enforced.';
    return [`• Rule [${m.id}]: "${m.statement}"`, ...(m.reason ? [`Why: ${m.reason}`] : []), ...provenance(m), `This action ${why}.${hist}`]
      .join('\n  ');
  });
  return `ENGRAM blocked this action before it ran.\n${lines.join('\n')}\n`
    + 'Do not retry it in another form (other tool, shell redirection, another path). Find a compliant alternative, '
    + 'or ask the user. If the user explicitly allowed this exact action once in their latest message (in any language), call the engram exception tool with {id, path or command, quote} and then retry it once. If they change the rule, record that with the engram remember tool (it supersedes the old rule) or they can run /engram:forget.';
}

/**
 * A hold: the action is stopped once so that what applies to it is known before it runs, not after.
 * (Context a PreToolUse hook adds reaches Claude with the tool result, which is too late for the
 * first write of a new file or the first run of a command.) Repeating the same call goes through.
 */
export function holdMessage(items, a, render) {
  const what = a.kind === 'bash' ? 'command' : 'change';
  const lines = [`ENGRAM held this ${what} once, before it ran, so you know what applies to it first. It has not been made.`];
  const rules = items.filter((x) => x.kind === 'rule'), lessons = items.filter((x) => x.kind === 'lesson'), avoids = items.filter((x) => x.kind === 'avoid');
  if (rules.length) lines.push(`Recorded for ${a.paths[0] || 'this place'}:`, ...rules.map((x) => render(x.m)));
  if (avoids.length) lines.push('Known to fail here:', ...avoids.map((x) => `${render(x.m)} (this ${what} ${x.why})`));
  if (lessons.length) lines.push('Learned earlier about this command:', ...lessons.map((x) => render(x.m)));
  lines.push(avoids.length
    ? `Use the working form. If you have a reason to think the other one works now, repeat the same ${what}: it will run, and if it succeeds the lesson is retired.`
    : `If the ${what} follows this, repeat the same call and it goes through. If not, adjust it first. This is shown once per session.`);
  return lines.join('\n');
}

export function warnMessage(warns) {
  return 'ENGRAM rule reminder — this action goes against a recorded project rule:\n'
    + warns.map(({ m, why }) => `• [${m.id}] "${m.statement}"${m.reason ? ` — why: ${m.reason}` : ''} (this action ${why}).`
      + (canBlock(m) ? ' If it is broken again, ENGRAM will block it.' : '')).join('\n')
    + '\nIf this was not intended, undo it and follow the rule. If the user explicitly allowed it once, call the engram exception tool before such an action so it is not counted.';
}
