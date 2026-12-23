# ENGRAM architecture

## Components

| Component | File | Interface |
|---|---|---|
| Event gateway | `src/hooks/run.mjs` | stdin hook JSON → `engine.*` → hook answer JSON. Bounded input (2 MiB), fail-open on internal errors except an already-computed deny |
| Orchestrator | `src/engine.mjs` | `sessionStart`, `userPrompt`, `preTool`, `postTool`, `failure`, `stop`, and the tool ops (`rememberOp`, `recallOp`, `forgetOp`, `explainOp`, `doctorOp`, `graphOp`, `historyOp`, `replayOp`, `reconcileOp`, `policyOp`, `metricsOp`, `twinOp`, `rulesOp`, `keepOp`, `dismissOp`, `checkOp`, `installHookOp`, `shareOp`, `publishOp`, `configOp`) |
| Secret firewall | `src/security/firewall.mjs` | `scanString`, `scanValue`, `loadKnownValues`, `isSecretPath` |
| Persistence | `src/core/store.mjs` | `transact(root, mutate)`, `transactPurge`, `safeWriteJson`, `safeWriteText`, `load` |
| Schema | `src/core/schema.mjs` | `buildRecord` (allowlist + limits), `transition` (lifecycle), enums |
| Observer | `src/cognition/observer.mjs` | `humanWords` (whose words a text is), `withoutPastes`, `classifyPrompt`, `recentUserTexts`, `lastAssistantText`, `isAgreement`, `proposalIn`, `verifyFromUser`, `claudeMdRules`, `blocksOf`, `predicateFromText` |
| Scribe | `src/cognition/scribe.mjs` | `lastingIn(prompt)` (the sentences that are lasting rules), `draft(root, sentence, next)` → candidate + `askFolder`, `reasonOf`, `endOf`, `swapOf`, `handsOffTarget` |
| Librarian | `src/cognition/librarian.mjs` | `remember`, `settleProvenance`, `supersede`, `activate`, `contradictions`, `tellsToUse`, `ruleMeant`, `forget`, `similarity` |
| Validator | `src/cognition/validator.mjs` | `checkExpiry`, `checkEvidence`, `reconcile`, `decay` |
| Navigator | `src/cognition/navigator.mjs` | `buildQuery`, `rank`, `renderMemory`, `renderList` |
| Learner | `src/cognition/learner.mjs` | `classifyFailure`, `outputFailure`, `onFailure`, `onSuccess`, `resolveEpisode`, `resolveAlternative`, `storeLesson`, `noteRepeatedFailure` |
| Guardian | `src/cognition/guardian.mjs` | `describeAction`, `predicateMatch`, `effectiveLevel`, `evaluate` (denies, warns, avoids), `denyMessage`, `holdMessage` |
| Instruction files | `src/core/instructions.mjs` | `replaceRule`, `replaceInRule` (one line, in place, bytes and line endings kept), `publishSection`, `publishFolderRules`. The only module that writes outside `.engram/` besides the git-hook installer |
| Check | `src/cognition/check.mjs` | `parseDiff`, `checkDiff(doc, root, diff)` → `{text, code}`, `stagedDiff`, `installGitHook` |
| Team | `src/cognition/team.mjs` | `sharingOn`, `setSharing`, `exportShared`, `importShared`, `announce` |
| Reverted | `src/cognition/reverted.mjs` | `noteWritten`, `settleWritten`, `changedBack` (line hashes only) |
| Shell analysis | `src/core/shell.mjs` | `parse`, `writeTargets`, `runsCommand`, `signature`, `mainWords`, `isReadOnly`, `cdDirs` |
| Digital twin | `src/core/twin.mjs` | `buildTwin`, `twinLine` |
| Git queries | `src/core/git.mjs` | `branchMerged` (met / not_met / unknown; merge commit, fast-forward, squash, cherry-pick), `tagExists`, `renamedTo`, `movedUncommitted`, `lastChange`, `userName`, `defaultBranch` |
| MCP server | `src/mcp/server.mjs` | stdio JSON-RPC: `initialize`, `tools/list`, `tools/call` |
| CLI | `src/cli.mjs`, `bin/engram` | same ops from a shell, plus `scan`, `check` (exit code 1 when a rule is broken), `install-git-hook`, `config` |

## Event flow

| Hook | Roles used | Output |
|---|---|---|
| `SessionStart` (startup/resume/clear/compact) | Team (read shared files), Observer (index CLAUDE.md, .claude/rules with `paths:` front matter, AGENTS.md, folder-level files, @imports; a line naming a file gets `file_exists` evidence), Validator (reconcile + decay), Instruction files (follow a committed rename), Reverted, Navigator | `additionalContext`: project profile, what git brought in from teammates, changes since last session, project-wide memories with reasons, lessons, scoped-area summary, open contradictions, changed-back lines, idle rules, outdated CLAUDE.md lines, enforced rules, how to record. `systemMessage` (to the person): the first-session note, team news, edits ENGRAM made to instruction files. Session counters (idle, unconfirmed lessons) advance on `startup`/`clear` only |
| `UserPromptSubmit` | Observer (`humanWords` first: a message nobody typed ends here), Validator (if >2 min since last), Scribe, Librarian, Navigator | nothing at all for a task report, a subagent's hand-back, another session's message or a bare reminder (see *Whose words*); otherwise a typed `/engram:` command is carried out and its result returned; "I told you…" about a known rule is counted as a violation; each lasting sentence is stored as a `candidate` record (`provisional`) and announced with its id; an agreement to Claude's proposal is pointed out; relevant memories not yet shown this session |
| `PreToolUse` (Edit/Write/MultiEdit/NotebookEdit/Bash/Read/Grep/Glob) | Guardian, Validator (re-check end conditions before any deny), Navigator | `permissionDecision: deny` + reason for a block; the same for a **hold** (once per session: path-scoped rules not yet shown before a change, a folder's written rules before the first write of a new file, a lesson before the command it is about), which lets the repeated call through; otherwise `additionalContext` (reminder, scoped rules on reads) |
| `PostToolUse` (file tools, Bash, `remember`) | Observer (provenance, incl. agreement vs. Claude's proposal), Librarian (auto-supersession, contradictions), Instruction files (rewrite the replaced line), Learner (episodes, command pairs, output-only failures), Validator (reconcile right after `git merge`/`tag`/`rm`/`mv`…), Reverted (hash added lines) | provenance verdict; "learned" note; what was edited in the instruction files; a rule that just expired |
| `PostToolUseFailure` (Bash) | Learner | matching earlier lesson, if any |
| `Stop` | Librarian (activate this turn's provisional records, with supersession and line edits) | one `decision: block` for what still needs Claude or the user: a hands-off rule whose folder is unknown, a likely lesson, an agreement or complaint that was not recorded; never when `stop_hook_active` |

ENGRAM never invokes a model and never spawns Claude, so its hooks cannot recurse. Events for its own MCP tools are ignored by `PreToolUse`.

## Whose words

Claude Code runs `UserPromptSubmit` for messages nobody typed. Its hooks reference says so for a scheduled task firing, a background subagent reporting back and a message from another session; background-task notices were seen arriving the same way. Its journal keeps all of them as `type: "user"` entries. One function, `humanWords(text, meta)` in the Observer, decides what of a text the person wrote, and everything that reads a prompt or the journal goes through it.

What it can go by:

| Where | What is known | Used |
|---|---|---|
| Hook input (`UserPromptSubmit`) | `prompt` and ids. No origin field. `prompt_id` is the id of the turn the person started, and the journal does not hold the message yet when the hook runs | the text |
| Journal entry | `origin.kind` (`human`, `task-notification`, `peer`…), `promptSource`, `isMeta`, `isSidechain`, `isCompactSummary`. Undocumented, present in current builds | the fields first, then the text of each text block |

The text rule (`sift`):

1. A text that opens with a wrapper for somebody else's message is theirs from its first character to its last: `<task-notification>`, `<cross-session-message>`, `<agent-message>`, `<side-sessions-event>`, `<ci-monitor-event>` (also spelled `<\name>`), the `[SYSTEM NOTIFICATION …]` note, or "Another Claude session sent a message" followed by a wrapper. It is never tag-stripped, because the text inside can contain the closing tag.
2. A text that opens with any other tag of that shape (a lowercase name with a hyphen or an underscore) which is closed further on is context in a wrapper this list does not know yet: dropped as well. Unclosed, it is something the person typed.
3. `<system-reminder>` blocks in front are cut at the **last** closing tag in the text. What follows is examined again from rule 1, and is the person's if nothing else applies.
4. Everything else is the person's, unchanged. A tag in the middle of a message is a word. A pasted block (`<pasted_content>`) is part of their message; `withoutPastes` removes it where pasted text must not count (capture, quote checks).

The journal rule (`wordsOf`): an entry is skipped when `origin.kind` is present and not `human`, or when `isCompactSummary`, `isMeta`, `isSidechain` or `promptSource: "system"` is set. A missing field says nothing. Otherwise each text block goes through the text rule on its own, since a block boundary is the harness's and cannot be forged from inside a text; a block that carries somebody else's message makes the whole entry theirs.

Callers:

- `userPrompt`: a message with none of the person's words returns before any state is read. No reconcile, no putting leftover records in force, no reset of the turn's exception, captured ids, accepted proposal or reminders; only a counter in `metrics.json`.
- `recentUserTexts`: quote verification (`verifyFromUser`) and "the user's latest message" for the `exception` tool.
- `lastAssistantText`: what Claude said before the person's last message; a report or a summary in between does not move that point.

## Memory lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: remember / lesson / CLAUDE.md line
  [*] --> candidate: conflicts with a user-stated rule, unverified
  [*] --> candidate: written down by the prompt hook (provisional), or a likely lesson
  candidate --> active: turn ends / next prompt / keep / remember {id}
  candidate --> [*]: dismiss, or a likely lesson nobody confirmed in two sessions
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

Predicates are data, never code. Five kinds, validated by `cleanEnforce` (the last one is only ever created by the learner):

| Kind | Fields | Matches |
|---|---|---|
| `protect_path` | `paths[]` (globs) | file tools targeting a match; Bash commands writing/deleting a match |
| `forbid_command` | `commands[]` | a shell segment starting with those words (after wrappers/env) |
| `forbid_content` | `contains[]`, `paths[]?` | new content containing a listed word (word-boundary) |
| `require_before` | `command`, `prerequisite` | running `command` without `prerequisite` earlier in the same command or session |
| `avoid_command` | `commands[]`, `instead`, `needs[]` | the failed form of a command, unless the words the working form added (`needs`) are present. Never a violation and never a block: it produces a hold |

Violations are counted once per `tool_use_id`. A user restating a broken rule (`remember` with `violation:true`) also counts.

## Retrieval

`rank()` = validity filter (effective states only, written rules excluded when Claude Code already loads their file (CLAUDE.md and its imports); rules from an AGENTS.md it does not load are included) → scope gate (path globs vs target paths or mentioned paths; keywords; tools; command trigger) → idf-weighted lexical overlap → authority weight → `needs_verification` penalty → limit and character budget. Memories already shown in this session are not repeated (reset on `clear`/`compact`); only memories actually rendered count as shown, so whatever a budget cuts stays retrievable.

## Project identity

`projectRoot = git toplevel(CLAUDE_PROJECT_DIR || cwd) || that folder`. The store records the repo's root commit so a copied `.engram/` can be recognised.

## Holds

A `PreToolUse` hook can add context, but Claude receives it together with the tool result, which is too late for the first write of a new file or the first run of a command. A hold therefore uses the only pre-action channel there is: the call is denied once with what applies as the reason, the ids are recorded in the session file (`injected`, `heldLessons`, `heldAvoid`), and the repeated call passes. A second delivery of the same `tool_use_id` gets the same answer (`heldEvents`). Holds do not count as violations or blocked actions, are skipped when a real reminder or block already speaks, and are turned off by `config.holdFirstWrite = false`.

## Writing to the user's instruction files

`src/core/instructions.mjs` is the only code that does it. `replaceRule` finds the block by file and line (falling back to its text), replaces exactly those lines, keeps the bullet marker, indentation and the file's line endings, scans the new text with the firewall, and writes through a temp file and rename. It refuses files that are not instruction files (README, changelog, licence, anything not `.md`). It is called when a rule verified as the user's words supersedes a written line, and when `git log -M --diff-filter=R` shows a committed rename of a file the line names. The published section (`<!-- engram:start -->` … `<!-- engram:end -->`) and `.claude/rules/engram-*.md` are skipped by the indexer, so what ENGRAM writes is never read back as a second set of rules.

## Team sharing

Off by default. When on, `.engram/.gitignore` lets `shared/` through and every effective record that can block (explicit or written, not a CLAUDE.md line) or is an observed lesson is exported as `shared/<id>.json` on each change, with its state. One file per rule means two people adding rules never touch the same file. At session start `importShared` reads files it has not seen (or whose state changed), stores them with role `team` and authority `written` (lessons stay `observed`), and reports them once with the author. Every shared file passes the secret firewall on the way out and on the way in.
