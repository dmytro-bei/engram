#!/usr/bin/env node
// Event Gateway: one entry point for every Claude Code hook event.
// Reads the hook JSON from stdin, dispatches to the engine, prints the hook answer.
//
// Failure policy:
//  - Any internal error fails OPEN (exit 0, no output) so a plugin bug never wedges a session,
//    EXCEPT when a deny decision was already computed — then the deny is still printed.
//  - The firewall fails CLOSED: content it refuses is never written (see store.mjs).
//  - Input over the size limit is cut and cannot be parsed. Every event fails open on that, except
//    PreToolUse: there the call is judged on the head of the input, or refused (preToolOversized).
//  - Re-entrancy guard: ENGRAM never spawns Claude, and ignores events for its own MCP tools.
import { sessionStart, userPrompt, preTool, preToolOversized, postTool, failure, stop, recordMetric } from '../engine.mjs';

const MAX_INPUT = 2 * 1024 * 1024;

async function readStdin() {
  const chunks = []; let size = 0, cut = false;
  for await (const c of process.stdin) {
    if (size + c.length > MAX_INPUT) { chunks.push(c.subarray(0, MAX_INPUT - size)); cut = true; break; }
    size += c.length; chunks.push(c);
  }
  return { text: Buffer.concat(chunks).toString('utf8'), cut };
}

function emit(obj) { if (obj) process.stdout.write(JSON.stringify(obj)); }

async function main() {
  const t0 = Date.now();
  const { text, cut } = await readStdin();
  let input;
  try { input = JSON.parse(text || '{}'); } catch {
    if (cut && process.argv[2] === 'PreToolUse') {
      try {
        const r = preToolOversized(text);
        if (r.deny) emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.deny } });
        else if (r.context) emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: r.context } });
        if (r.root) recordMetric(r.root, 'PreToolUse', Date.now() - t0, { injectedChars: (r.context || '').length });
      } catch (e) { if (process.env.ENGRAM_DEBUG) process.stderr.write(`engram: ${e && e.message}\n`); }
    }
    return;
  }
  const event = process.argv[2] || input.hook_event_name;
  let r = null;
  try {
    switch (event) {
      case 'SessionStart': {
        r = sessionStart(input);
        // systemMessage is shown to the person at the keyboard; additionalContext goes to Claude.
        emit({ ...(r.userMessage ? { systemMessage: r.userMessage } : {}), hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: r.context } });
        break;
      }
      case 'UserPromptSubmit': {
        r = userPrompt(input);
        if (r.context) emit({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: r.context } });
        break;
      }
      case 'PreToolUse': {
        r = preTool(input);
        if (r.deny) emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.deny } });
        else if (r.context) emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: r.context } });
        break;
      }
      case 'PostToolUse': {
        r = postTool(input);
        if (r.context) emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: r.context } });
        break;
      }
      case 'PostToolUseFailure': {
        r = failure(input);
        if (r.context) emit({ hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: r.context } });
        break;
      }
      case 'Stop': {
        r = stop(input);
        if (r.block) emit({ decision: 'block', reason: r.block });
        break;
      }
      default: return;
    }
  } catch (e) {
    if (process.env.ENGRAM_DEBUG) process.stderr.write(`engram: ${e && e.message}\n`); // message only, never payloads
    if (r && r.deny) emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.deny } });
    return;
  }
  if (r && r.root) recordMetric(r.root, event, Date.now() - t0, { injectedChars: (r.context || '').length, notUser: !!r.notUser });
}

main().then(() => process.exit(0), () => process.exit(0));
