# ENGRAM architecture

## Components

| Component | File | Interface |
|---|---|---|
| Event gateway | `src/hooks/run.mjs` | stdin hook JSON → `engine.*` → hook answer JSON. Bounded input (2 MiB), fail-open on internal errors except an already-computed deny |
| Orchestrator | `src/engine.mjs` | `sessionStart`, `userPrompt`, `preTool`, `postTool`, `failure`, `stop`, and the tool ops (`rememberOp`, `recallOp`, `forgetOp`, `explainOp`, `doctorOp`, `graphOp`, `historyOp`, `replayOp`, `reconcileOp`, `policyOp`, `metricsOp`, `twinOp`) |
| Secret firewall | `src/security/firewall.mjs` | `scanString`, `scanValue`, `loadKnownValues`, `isSecretPath` |
| Persistence | `src/core/store.mjs` | `transact(root, mutate)`, `transactPurge`, `safeWriteJson`, `safeWriteText`, `load` |
| Schema | `src/core/schema.mjs` | `buildRecord` (allowlist + limits), `transition` (lifecycle), enums |
| Observer | `src/cognition/observer.mjs` | `classifyPrompt`, `recentUserTexts`, `verifyFromUser`, `claudeMdRules`, `predicateFromText` |
| Librarian | `src/cognition/librarian.mjs` | `remember`, `settleProvenance`, `forget`, `similarity` |
| Validator | `src/cognition/validator.mjs` | `checkExpiry`, `checkEvidence`, `reconcile`, `decay` |
| Navigator | `src/cognition/navigator.mjs` | `buildQuery`, `rank`, `renderMemory`, `renderList` |
| Learner | `src/cognition/learner.mjs` | `classifyFailure`, `onFailure`, `onSuccess`, `resolveEpisode`, `storeLesson`, `noteRepeatedFailure` |
| Guardian | `src/cognition/guardian.mjs` | `describeAction`, `predicateMatch`, `effectiveLevel`, `evaluate` |
| Shell analysis | `src/core/shell.mjs` | `parse`, `writeTargets`, `runsCommand`, `signature`, `isReadOnly`, `cdDirs` |
| Digital twin | `src/core/twin.mjs` | `buildTwin`, `twinLine` |
| Git queries | `src/core/git.mjs` | `branchMerged` (met / not_met / unknown), `renamedTo`, `defaultBranch` |
| MCP server | `src/mcp/server.mjs` | stdio JSON-RPC: `initialize`, `tools/list`, `tools/call` |
| CLI | `src/cli.mjs`, `bin/engram` | same ops from a shell, plus `scan` |

## Event flow

| Hook | Roles used | Output |
|---|---|---|
| `SessionStart` (startup/resume/clear/compact) | Observer (index CLAUDE.md, .claude/rules, AGENTS.md, folder-level files, @imports), Validator (reconcile + decay), Navigator | `additionalContext`: project profile, changes since last session, project-wide memories with reasons, lessons, scoped-area summary, outdated CLAUDE.md lines, enforced rules, how to record |
| `UserPromptSubmit` | Validator (if >2 min since last), Navigator, Observer | relevant memories not yet shown this session; "record this" nudge for decision-like or correction prompts |
| `PreToolUse` (Edit/Write/MultiEdit/NotebookEdit/Bash/Read) | Guardian, Validator (re-check end conditions before any deny), Navigator | `permissionDecision: deny` + reason, or `additionalContext` (reminder, scoped rules, lessons for this command) |
| `PostToolUse` (file tools, Bash, `remember`) | Observer (provenance), Learner | provenance verdict; "learned" note |
| `PostToolUseFailure` (Bash) | Learner | matching earlier lesson, if any |
| `Stop` | Observer state | one `decision: block` reminder if a decision-like prompt went unrecorded; never when `stop_hook_active` |

ENGRAM never invokes a model and never spawns Claude, so its hooks cannot recurse. Events for its own MCP tools are ignored by `PreToolUse`.

## Memory lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: remember / lesson / CLAUDE.md line
  [*] --> candidate: conflicts with a user-stated rule, unverified
  active --> needs_verification: evidence gone (decision)
  active --> stale: evidence gone (fact, inferred)
  needs_verification --> active: evidence back
  stale --> active: evidence back
  active --> superseded: newer rule on same subject+scope, or supersedes:[id]
  active --> expired: end condition met (date, branch merged, file, dependency)
  active --> retired: unused+unconfirmed 30d, replay --prune, CLAUDE.md line removed, /engram:retire
  superseded --> [*]: forget
  expired --> [*]: forget
```

Enforcement level is separate from lifecycle: `none` (no predicate), `advisory`, `warning` (broken once), `block`. `effectiveLevel` = `block` only if authority is `explicit` or `written` AND (the user asked for blocking OR violations ≥ `config.blockAfterViolations`, default 1). Leaving the effective states drops enforcement immediately, and `preTool` re-checks a rule's end conditions before it denies.

## Policy model

Predicates are data, never code. Four kinds, validated by `cleanEnforce`:

| Kind | Fields | Matches |
|---|---|---|
| `protect_path` | `paths[]` (globs) | file tools targeting a match; Bash commands writing/deleting a match |
| `forbid_command` | `commands[]` | a shell segment starting with those words (after wrappers/env) |
| `forbid_content` | `contains[]`, `paths[]?` | new content containing a listed word (word-boundary) |
| `require_before` | `command`, `prerequisite` | running `command` without `prerequisite` earlier in the same command or session |

Violations are counted once per `tool_use_id`. A user restating a broken rule (`remember` with `violation:true`) also counts.

## Retrieval

`rank()` = validity filter (effective states only, written rules excluded when Claude Code already loads their file (CLAUDE.md and its imports); rules from an AGENTS.md it does not load are included) → scope gate (path globs vs target paths or mentioned paths; keywords; tools; command trigger) → idf-weighted lexical overlap → authority weight → `needs_verification` penalty → limit and character budget. Memories already shown in this session are not repeated (reset on `clear`/`compact`); only memories actually rendered count as shown, so whatever a budget cuts stays retrievable.

## Project identity

`projectRoot = git toplevel(CLAUDE_PROJECT_DIR || cwd) || that folder`. The store records the repo's root commit so a copied `.engram/` can be recognised.
