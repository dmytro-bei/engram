#!/usr/bin/env node
// Plugin-bundled MCP server (stdio, JSON-RPC 2.0, newline-delimited). Zero dependencies.
// Gives Claude structured tools to record and inspect project memory. It makes no
// network calls; it only reads and writes <project>/.engram/ through the engine.
import readline from 'node:readline';
import * as E from '../engine.mjs';
import { TYPES, EXPIRY_KINDS, ENFORCE_KINDS } from '../core/schema.mjs';

const str = (d) => ({ type: 'string', description: d });
const TOOLS = [
  {
    name: 'remember',
    description: 'Record durable project knowledge the user stated (decision, preference, convention, constraint, temporary rule, correction) or a verified lesson. '
      + 'Call it when the user states something that should outlive this session, even in passing. Deduplicates, supersedes outdated memories, and refuses anything that looks like a secret. '
      + 'With id it completes a record that already exists (one ENGRAM wrote down itself from the user\'s message, or a rule in force): pass only the fields to add. Without id, type and statement are required.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str('Id of an existing record to complete instead of creating a new one (e.g. the id ENGRAM gave when it wrote a rule down from the user\'s message). Pass only the fields to add or correct.'),
        type: { type: 'string', enum: TYPES },
        statement: str('One imperative line, e.g. "Use pnpm, not npm, for all package scripts".'),
        reason: str('Why — the user\'s reasoning if given.'),
        subject: str('Short topic key, e.g. "package-manager". Reuse the existing key when the topic is the same so the old memory is replaced.'),
        by: str('Who decided it, if named (e.g. "Dana, tech lead"). In a team discussion this is the person who explicitly approved it, not whoever only proposed it or posted the message. Omit if no one is named.'),
        decidedOn: str('When it was decided, if the user said so. Resolve relative dates ("last Monday", "yesterday") to YYYY-MM-DD using today\'s date; otherwise short text such as "Q3 planning". Omit if not stated (the recording date is kept anyway).'),
        quote: str('The user\'s exact words this comes from (used to verify provenance; never put secret values here).'),
        source: { type: 'string', enum: ['user', 'claude'], description: '"user" if the user said it, "claude" if it is your own inference.' },
        scope: {
          type: 'object',
          properties: {
            paths: { type: 'array', items: { type: 'string' }, description: 'Globs relative to the project root where it applies, e.g. ["web/**"]. Omit for project-wide.' },
            keywords: { type: 'array', items: { type: 'string' }, description: 'Task words that make it relevant, e.g. ["deploy"].' },
          },
        },
        expires: {
          type: 'array',
          description: 'When it stops applying. {kind:"branch_merged",branch,into?} (a squash merge counts) | {kind:"date",at} | {kind:"tag_exists",tag} ("until v2.0 is tagged") | {kind:"file_exists"|"file_absent",path} | {kind:"dependency_added"|"dependency_removed",name} | {kind:"manual",text} for an end no code can check ("until the client signs off"): kept in the user\'s words and shown, never expired automatically.',
          items: { type: 'object', properties: { kind: { type: 'string', enum: EXPIRY_KINDS }, branch: { type: 'string' }, into: { type: 'string' }, at: { type: 'string' }, path: { type: 'string' }, name: { type: 'string' }, tag: { type: 'string' }, text: { type: 'string' } }, required: ['kind'] },
        },
        enforce: {
          type: 'object',
          description: 'Checkable rule. protect_path{paths, mode?: "write" (default) | "read" (never read/open: Read, Grep, cat, sqlite3, cp from...) | "any"} | forbid_command{commands: each matches the leading words of every command in a shell line (after `&&`, `;`, `|`, `sudo`, `env X=1`; `python -m pip` counts as `pip`), not a substring: "pip install" blocks `pip install x` and `python -m pip install x` but not `uv pip install x`; "*" matches one word} | forbid_content{contains, paths?} | require_before{command, prerequisite}',
          properties: { kind: { type: 'string', enum: ENFORCE_KINDS.filter((k) => k !== 'avoid_command') }, paths: { type: 'array', items: { type: 'string' } }, mode: { type: 'string', enum: ['write', 'read', 'any'] }, commands: { type: 'array', items: { type: 'string' } }, contains: { type: 'array', items: { type: 'string' } }, command: { type: 'string' }, prerequisite: { type: 'string' } },
          required: ['kind'],
        },
        block: { type: 'boolean', description: 'true when the user asked for the rule to be blocked/enforced right away. Without it a rule only reminds on its first break, so for rules whose first break already does damage (push/deploy/publish to a protected target, deleting data, reading customer data) ask the user whether to block from the start.' },
        evidence: { type: 'array', description: 'For facts: {kind:"file_contains",path,text} | {kind:"file_exists",path} | {kind:"dependency",name}', items: { type: 'object' } },
        aliases: { type: 'array', items: { type: 'string' }, description: 'When the user wrote in another language than the statement: 3-5 search words in the language the user wrote in, so later requests in that language find this memory.' },
        supersedes: { type: 'array', items: { type: 'string' }, description: 'Ids of memories this replaces.' },
        violation: { type: 'boolean', description: 'true when the user restates a rule because it was broken again.' },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      },
    },
  },
  { name: 'exception', description: 'Allow ONE action against an enforced rule because the user explicitly allowed it once in their latest message (any language). Call it before the action. ENGRAM checks that quote is in that message and that path/command is exactly what the rule protects; the grant covers the next matching action only and is logged in the rule history. Never call it on your own initiative.', inputSchema: { type: 'object', required: ['id', 'quote'], properties: { id: str('Rule id, e.g. mem_1a2b3c4d'), path: str('The exact file the user allowed (path rules)'), command: str('The exact command line the user allowed (command rules)'), quote: str("The user's exact words that allow it, copied from their latest message") } } },
  { name: 'keep', description: 'Keep a record that is waiting (a rule ENGRAM wrote down from the user\'s message, or a likely lesson) as a rule in force. With alongside: settle a contradiction by saying both rules stand (they apply to different cases); only when the user says so.', inputSchema: { type: 'object', required: ['id'], properties: { id: str('Record id'), alongside: str('Id of the rule it contradicts, when the user says both stand') } } },
  { name: 'dismiss', description: 'Drop a record that is waiting to be kept: what the user said was about the task at hand, not a lasting rule, or a likely lesson was a one-off. Nothing of it remains.', inputSchema: { type: 'object', required: ['id'], properties: { id: str('Record id') } } },
  { name: 'rules', description: 'The rules in force, most important first (blocking, most broken, most used, newest), each with why, who said it and when, where it applies, when it ends and how it is checked. With path: only what applies there.', inputSchema: { type: 'object', properties: { path: str('A file or folder') } } },
  { name: 'check', description: 'Hold what is staged in git (or a diff passed as text) against the rules in force, without changing anything. Reports each rule the changes break, with the file and line.', inputSchema: { type: 'object', properties: { diff: str('A unified diff to check instead of what is staged') } } },
  { name: 'recall', description: 'Search project memory. Empty query lists everything active.', inputSchema: { type: 'object', properties: { query: str('What to look for'), path: str('A file or folder to see what applies there'), all: { type: 'boolean' } } } },
  { name: 'forget', description: 'Permanently delete a memory (and every copy and reference). Only when the user asks.', inputSchema: { type: 'object', required: ['id'], properties: { id: str('Memory id') } } },
  { name: 'retire', description: 'Stop applying a memory but keep it in history.', inputSchema: { type: 'object', required: ['id'], properties: { id: str('Memory id'), reason: str('Why') } } },
  { name: 'status', description: 'Counts of active/expired/superseded memories, lessons, rules, blocked actions, secret rejections.', inputSchema: { type: 'object', properties: {} } },
  { name: 'explain', description: 'Explain a memory (provenance, scope, expiry, enforcement, history), the last blocked action (no args), or what applies to a path or command.', inputSchema: { type: 'object', properties: { id: str('Memory id'), path: str('File path'), command: str('Shell command') } } },
  { name: 'doctor', description: 'Check memory integrity: conflicts, stale evidence, dangling links, invalid rules, CLAUDE.md duplicates/outdated lines, secret rescan.', inputSchema: { type: 'object', properties: { fix: { type: 'boolean' } } } },
  { name: 'graph', description: 'Mermaid graph of memories, the paths they apply to, what replaced what, and end conditions.', inputSchema: { type: 'object', properties: {} } },
  { name: 'history', description: 'Timeline of how memories changed (created, confirmed, superseded, expired, violations).', inputSchema: { type: 'object', properties: { subject: str('Subject key or memory id') } } },
  { name: 'replay', description: 'Replay recorded moments with and without a memory and report whether it changes the outcome. prune=true retires inferred/learned memories that never matter.', inputSchema: { type: 'object', properties: { id: str('Memory id (default: all)'), prune: { type: 'boolean' } } } },
  { name: 'reconcile', description: 'Re-check every memory against the project now (expiry conditions, evidence, moved files).', inputSchema: { type: 'object', properties: {} } },
  { name: 'policy', description: 'Change a memory\'s rule: set a predicate, request blocking (block:true, only when the user asks) or reset to advisory (block:false). A new predicate for a rule of the user\'s is applied only if the rule\'s own words or the user\'s latest message name what it checks (path, command, text); ENGRAM\'s note after the call says whether it was.', inputSchema: { type: 'object', required: ['id'], properties: { id: str('Memory id'), block: { type: 'boolean' }, kind: { type: 'string', enum: ENFORCE_KINDS }, paths: { type: 'array', items: { type: 'string' } }, mode: { type: 'string', enum: ['write', 'read', 'any'], description: 'protect_path: what is forbidden' }, commands: { type: 'array', items: { type: 'string' } }, contains: { type: 'array', items: { type: 'string' } }, command: { type: 'string' }, prerequisite: { type: 'string' } } } },
  { name: 'import', description: 'Import existing memory files (Claude auto-memory format: one .md per fact with name/description/type frontmatter) from a folder. Reports duplicates; secrets are refused.', inputSchema: { type: 'object', required: ['dir'], properties: { dir: str('Folder holding the memory .md files') } } },
  { name: 'metrics', description: 'Counters and hook latencies (no content).', inputSchema: { type: 'object', properties: {} } },
  { name: 'twin', description: 'Rebuild and show the project profile (languages, package manager, test setup) used for staleness checks.', inputSchema: { type: 'object', properties: {} } },
];

function call(name, args) {
  const ctx = { cwd: process.env.CLAUDE_PROJECT_DIR || process.cwd() };
  switch (name) {
    case 'remember': return E.rememberOp(args, ctx).text;
    case 'exception': return E.exceptionOp(args, ctx);
    case 'keep': return E.keepOp(args, ctx);
    case 'dismiss': return E.dismissOp(args, ctx);
    case 'rules': return E.rulesOp(args, ctx);
    case 'check': return E.checkOp(args, ctx).text;
    case 'recall': return E.recallOp(args, ctx);
    case 'forget': return E.forgetOp(args, ctx);
    case 'retire': return E.retireOp(args, ctx);
    case 'status': return E.statusOp(ctx);
    case 'explain': return E.explainOp(args, ctx);
    case 'doctor': return E.doctorOp(args, ctx);
    case 'graph': return E.graphOp(ctx);
    case 'history': return E.historyOp(args, ctx);
    case 'replay': return E.replayOp(args, ctx);
    case 'reconcile': return E.reconcileOp(ctx);
    case 'policy': return E.policyOp(args, ctx);
    case 'import': return E.importOp(args, ctx);
    case 'metrics': return E.metricsOp(ctx);
    case 'twin': return E.twinOp(ctx);
  }
  throw new Error(`unknown tool ${name}`);
}

function reply(id, result, error) {
  const msg = error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result };
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return reply(null, null, { code: -32700, message: 'parse error' }); }
  const { id, method, params } = msg;
  if (id === undefined) return; // notification
  try {
    switch (method) {
      case 'initialize': return reply(id, { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'engram', version: '1.1.2' } });
      case 'ping': return reply(id, {});
      case 'tools/list': return reply(id, { tools: TOOLS });
      case 'tools/call': {
        let text, isError = false;
        try { text = call(params?.name, params?.arguments || {}); } catch (e) { text = `ENGRAM error: ${e.message}`; isError = true; }
        return reply(id, { content: [{ type: 'text', text: String(text) }], isError });
      }
      default: return reply(id, null, { code: -32601, message: `method not found: ${method}` });
    }
  } catch (e) { reply(id, null, { code: -32603, message: e.message }); }
});
