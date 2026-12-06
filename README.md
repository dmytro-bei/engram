# ENGRAM — self-evolving project memory for Claude Code

ENGRAM is a Claude Code plugin that learns a project while you work. It remembers what was agreed and why, ends rules when their condition is met, brings a rule up only where it belongs, learns from failures, keeps one clean version of every instruction, and blocks a rule that keeps getting broken. It runs locally, needs no API key or service, and never keeps a secret.

> Built for the Proxify hackathon challenge **"Never say it twice"** ([original spec](https://github.com/proxify-hackathons/never-say-it-twice-starter/blob/main/README.md)). The plugin lives in [`solution/`](solution/).

## Install

```bash
/plugin marketplace add dmytro-bei/engram
/plugin install engram@never-say-it-twice
```

Or try it from a clone without installing anything: `./try-plugin ~/some-project`.

Requirements: Claude Code, **Node.js ≥ 18.17** on `PATH`, `git` (optional, needed for branch-merge conditions and rename detection). No `npm install`: the plugin has zero runtime dependencies.

## What it does (the six jobs)

| Job | How ENGRAM does it |
|---|---|
| **Remember what was agreed, and why** | A `UserPromptSubmit` hook spots decision-like messages and asks Claude to record them with the bundled `remember` MCP tool (statement, reason, who, when it was decided, scope, end condition, the user's exact words; the recording date is kept separately). A `PostToolUse` hook then checks the quoted words against the user's own messages in the transcript: only then is the memory marked *the user said it*. A `Stop` hook reminds Claude once if a decision went unrecorded. The next `SessionStart` puts project-wide memories, with their reasons, back in context (the user's own words first, then the most used, then the newest); whatever the budget cuts is still brought up later by a matching request. |
| **Know when a rule stops applying** | Rules carry structured end conditions: a date, a branch merged into the integration branch, a file appearing or disappearing, a dependency added or removed. They are checked locally (git, filesystem, manifests) at session start, every 2 minutes on prompts, and again before any block. A met condition expires the rule; an unverifiable one stays active and is reported as unverifiable. Memories also carry evidence (a file, a dependency, a string in a file, the paths they apply to): when the code moves, a fact goes **stale** and a decision is flagged **needs verification**, with the rename target if git knows it. |
| **Apply a rule only where it belongs** | Memories can be scoped to path globs, task keywords and tools. Rules in a folder-level `AGENTS.md` or `CLAUDE.md` are scoped to that folder. Scoped memories are never dumped at session start; they appear in the prompt hook when the request mentions that area, and in the `PreToolUse` hook when Claude reads, edits or writes a matching file, or runs a matching command. |
| **Learn from what went wrong** | `PostToolUseFailure` classifies a failed command (connection refused + port, missing module, command not found, missing env var, missing file such as fixtures, version mismatch, migrations…). When the same command later succeeds, ENGRAM looks at what was done in between (non-read-only commands, config-file edits) and stores a lesson such as "`npm run test:int` failed here (connection refused: port 5432) and later succeeded after `docker compose up -d db`. Before running it again, check whether that step is needed first." The lesson is shown at the next session start and right before that command runs again. Raw output is never stored. |
| **Keep the instructions clean** | One canonical record per subject and scope: exact and near duplicates merge, a new rule on the same subject supersedes the old one, `supersedes:[id]` replaces explicitly. Rule-like lines in `CLAUDE.md`, `.claude/rules/*.md`, `AGENTS.md`, folder-level `AGENTS.md`/`CLAUDE.md` and files they `@import` are indexed (a list item wrapped over several lines counts as one rule; rules from an `AGENTS.md` Claude Code does not load itself are shown by ENGRAM); when one is superseded or expired, ENGRAM tells Claude which line to edit (it never appends a contradicting line). `/engram:doctor` finds duplicates and outdated lines. |
| **Stop a rule being broken again** | A rule can carry a deterministic predicate (`protect_path` for writes, reads or both, `forbid_command`, `forbid_content`, `require_before`). First break: the action runs and Claude gets a reminder that the next break will be blocked. Next break: `PreToolUse` denies the tool call **before it executes**, with the rule, why, who decided it and when (only what was recorded), a pointer to the saved record, and what to do instead. Only rules that are the user's own words (verified) or written in `CLAUDE.md`/`AGENTS.md` can block; inferred knowledge only reminds. When the first break would already be the damage (push, deploy, publish, deleting or reading protected data), the `remember` result tells Claude to ask whether to block from the start. |

## Quick start

```text
you> btw we decided on Postgres over Mongo because reporting needs joins
       (Claude records it; ENGRAM verifies it is your words)
you> leave web/billing alone until feature/redesign is merged
       (a scoped, conditional rule with a protect_path predicate)
--- new session ---
     SessionStart shows the Postgres decision with its reason.
     Editing web/billing/* → reminder; doing it again → blocked.
     git merge feature/redesign → next session reports the rule EXPIRED; edits allowed.
```

## Commands

Everything works automatically. These skills are for looking inside and steering:

| Command | What it does |
|---|---|
| `/engram:status` | Counts: active, expired, superseded, lessons, enforced rules, blocked actions, secret rejections, hook latency |
| `/engram:recall [query or path]` | Search memory, or see what applies to a file |
| `/engram:remember <text>` | Record something explicitly (normally automatic) |
| `[engram:once <id> <path>]` | First line of a message: allow one action against rule `<id>` on that exact file (see known limitations) |
| `/engram:forget <id>` | Permanently delete a memory and every copy of it |
| `/engram:explain [id \| path \| command]` | Why something was blocked, why a memory exists/expired, what applies where |
| `/engram:doctor [--fix]` | Integrity and quality checks, incl. CLAUDE.md duplicates/outdated lines and a secret rescan |
| `/engram:graph` | Mermaid knowledge graph |
| `/engram:history [subject]` | Time machine: how knowledge evolved |
| `/engram:replay [id] [--prune]` | Replay recorded moments with and without a memory |
| `/engram:reconcile` | Re-check all memories against the project now |
| `/engram:policy <id> [block\|advisory]` | Change how a rule is enforced |
| `/engram:import <folder>` | Import existing memory files (Claude auto-memory format: `MEMORY.md` + one `.md` per fact with `name`/`description`/`type` frontmatter); reports duplicates, refuses secrets |
| `/engram:metrics` | Counters and latencies |

The same operations are available from a shell as `engram <command>` (the plugin's `bin/` is on Claude's Bash `PATH`), plus `engram scan`, which scans every file ENGRAM wrote for secret-like content.

## What it writes, and where

Everything ENGRAM keeps for a project lives in **`<project>/.engram/`** (project = git top level, else the folder Claude was started in). That folder contains a `.gitignore` with `*`, so it is never committed, and your own ignore files are never edited.

| File | Contents |
|---|---|
| `.engram/memory.json` | The memory records (schema below), counters, event ids already processed |
| `.engram/memory.json.bak` | The previous version of `memory.json` (crash recovery) |
| `.engram/MEMORY.md` | A generated, human-readable view of what ENGRAM keeps |
| `.engram/twin.json` | Project profile: languages, package manager, test command, top-level dirs, branch |
| `.engram/metrics.json` | Hook run counts and latencies, context sizes (numbers only) |
| `.engram/sessions/<id>.json` | Per-session state: which memories were already shown, sanitized command signatures for failure learning. Deleted after 3 days |

ENGRAM does **not** write `CLAUDE.md`. When an instruction there is outdated, it asks Claude to propose the edit, which you accept or not. It writes nothing outside `.engram/`.

**Uninstall / remove memory:** `/plugin uninstall engram`, then delete `.engram/` in each project (`rm -rf .engram`). To remove one memory: `/engram:forget <id>`. This rewrites `memory.json` and its backup and regenerates `MEMORY.md`, so no copy is left.

## Secrets

If anything ENGRAM keeps contains a secret, the challenge scores the try 0. The design treats that as the top requirement:

- **One write path.** Every file ENGRAM writes goes through `safeWriteJson` / `safeWriteText`, which deep-scan the whole document first. If any field matches, **nothing is written**. Records are rejected, never "redacted".
- **Detectors:** provider key formats (Anthropic/OpenAI, Stripe, GitHub, GitLab, npm, AWS, Google, Slack), PEM private keys, JWTs, Bearer/Basic/API-key headers, cookies, URLs with an embedded user and password, `NAME=value` with secret-like names, and long high-entropy tokens. The name-based detectors also look at the value, so documentation does not trip them: placeholders (`token=MISSING`, `<your-key>`, `${VAR}`, `xxx`, `changeme`, a `user:pass` login in a doc URL), env var names, IAM actions such as `secretsmanager:GetSecretValue`, header names, slugs, paths and `age1…` public keys pass. A fixture of benign documentation lines (`tests/fixtures/benign-lines.txt`) measures false positives: 11 of its 34 lines were refused before this change, 0 now.
- **Known live values:** values of secret-named environment variables and of secret-named keys in the project's `.env*` files are loaded **into memory only**. Any persisted string containing one (or its base64) is refused, even a weak password like `hunter22`. These values are never written, logged or hashed.
- **Nothing raw is stored:** no transcripts, prompts, command output or file contents. Failures are reduced to a category plus a sanitized detail (a port, a module name). Command signatures pass the firewall before they enter session state.
- When Claude tries to remember a secret, the tool answers "refused… restate it without the value", and only a counter is incremented.
- Tests feed synthetic canaries through prompts, tool inputs, tool outputs, error messages, commands, file content and memory candidates, then scan every byte under `.engram/` (`tests/scenarios.test.mjs` S7). You can run the same scan yourself with `engram scan`.

No detector is perfect. A secret with an innocuous name, in an unusual format, that is not in `.env`, could get through if Claude put it in a memory statement. The remaining defences are that ENGRAM only stores short, structured statements, and that the `remember` tool tells Claude never to include values.

## Enforcement boundary

Blocking is deterministic and happens in `PreToolUse`, before the tool runs. For file tools (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`), paths are resolved (relative, absolute, `..`, symlinks) and matched against globs. For `Bash`, a lexical analyzer handles quoting, `; && || |`, `$( )` and backticks, `bash -c`/`sh -lc`, `powershell -Command`/`pwsh -c`, `cmd /c`, git options before the subcommand (`git -C dir -c k=v push`), any refspec that lands on a protected branch (`HEAD:main`, `+main`, `refs/heads/main`, `--all`), `cd` into subfolders, env-var prefixes, `sudo`/`env`/`xargs` wrappers, output redirection (`>`, `>>`, `&>`), `tee`, `sed -i`, `cp`/`mv`/`rm`/`touch`/`dd of=`, and `git checkout/restore/rm/mv`. "Never read" rules also cover the `Read`, `Grep` and `Glob` tools and read-like commands (`cat`, `head`, `tail`, `less`, `grep`, `sqlite3`, the sources of `cp`/`rsync`/`scp`, ...). On Windows, Git Bash (`/c/...`), Cygwin and WSL (`/mnt/c/...`) paths are mapped to drive paths. It **cannot** see through variables, aliases, functions, `eval` of computed strings, or programs and scripts that write files themselves. A different command with the same effect (for example `gh api .../dispatches` instead of `gh workflow run`) is not recognised. ENGRAM is a guard rail against repeated mistakes, not a security sandbox.

## Network calls and model use

- **No network calls.** ENGRAM's code opens no sockets. Git commands are local read-only queries (`rev-parse`, `log`, `merge-base`, `symbolic-ref`); there is no `fetch`.
- **No extra model calls.** ENGRAM never invokes a model. Semantic work (writing the memory statement, choosing a scope) is done by the Claude session you are already running, through the `remember` tool. Everything else (dedup, expiry, retrieval, policy, learning) is deterministic code.
- **External dependencies:** none at runtime (Node standard library only). Tests use `node:test`.

## How it works

```mermaid
flowchart LR
  subgraph Claude Code
    U[User prompt] --> UPS[UserPromptSubmit]
    SS[SessionStart]
    PT[PreToolUse] -->|deny / context| T[Tool runs]
    T --> POST[PostToolUse / PostToolUseFailure]
    ST[Stop]
    MCP[engram MCP tools]
  end
  UPS & SS & PT & POST & ST --> GW[Event gateway<br/>src/hooks/run.mjs]
  MCP --> ENG
  GW --> ENG[Orchestrator<br/>src/engine.mjs]
  ENG --> OBS[Observer] & LIB[Librarian] & VAL[Validator] & NAV[Navigator] & LRN[Learner] & GRD[Guardian]
  OBS & LIB & VAL & NAV & LRN & GRD --> FW[Secret firewall] --> DB[(.engram/memory.json)]
```

| Role | Module | Responsibility |
|---|---|---|
| Observer | `src/cognition/observer.mjs` | Spots decision-like and correction prompts, verifies provenance against the transcript, indexes CLAUDE.md rules |
| Librarian | `src/cognition/librarian.mjs` | Dedup, near-dup merge, supersession, revision history, hard delete |
| Validator | `src/cognition/validator.mjs` | End conditions, evidence, moved files, decay |
| Navigator | `src/cognition/navigator.mjs` | Scope gate, ranking, context budget, rendering |
| Learner | `src/cognition/learner.mjs` | Failure → fix → success episodes, repeated-failure lessons |
| Guardian | `src/cognition/guardian.mjs` | Predicate evaluation, progressive enforcement, block messages |

Details: [architecture](solution/docs/architecture.md) · [threat model](solution/docs/threat-model.md) · [requirements traceability](solution/docs/requirements.md) · [test report](solution/docs/test-report.md) · [demo script](solution/docs/demo-script.md) · [ADR: runtime and storage](solution/docs/decisions/0001-runtime-and-storage.md).

### Memory record (abridged)

```json
{
  "id": "mem_3f9a1c2e", "type": "temporary_constraint", "subject": "billing-freeze",
  "statement": "Do not modify web/billing until feature/redesign is merged",
  "reason": "Being rewritten on feature/redesign",
  "source": { "role": "user", "authority": "explicit", "by": "user", "quote": "leave the billing page alone until feature/redesign is merged" },
  "decidedOn": { "date": "2026-12-01", "text": null }, "createdAt": "2026-12-06T10:12:00.000Z",
  "scope": { "paths": ["web/billing/**"], "keywords": [], "tools": [] },
  "expires": [{ "kind": "branch_merged", "branch": "feature/redesign", "into": null }],
  "enforce": { "kind": "protect_path", "paths": ["web/billing/**"] },
  "enforcement": { "level": "warning", "violations": 1, "requested": null },
  "lifecycle": { "state": "active", "reason": "created" },
  "history": [{ "rev": 1, "change": "created" }, { "rev": 1, "change": "violation" }]
}
```

Lifecycle: `candidate → active ⇄ needs_verification → stale | superseded | expired | retired`. Enforcement is separate: `none → advisory → warning → block`. A memory that leaves `active`/`needs_verification` stops blocking at once.

Authority: `explicit` (verified user words) > `written` (CLAUDE.md) > `claimed` (not yet verified) > `observed` (learned from a failure) > `inferred` (Claude's own guess). Only the first two can block, and lower authority never silently supersedes higher.

## Project isolation

The project is the git top level (or the start folder without git), so subfolders share one memory and separate repositories never see each other's memory. Git worktrees each get their own `.engram/`. Concurrent sessions are serialized by a lock file. Writes are atomic (temp file + rename). A corrupt `memory.json` is quarantined and the backup is used.

## Extensions

Each one is implemented and tested (see the test report):

1. **Command learning** (a failing command becomes an instruction, shown before that command runs).
2. **Repeated-failure lessons** (a command that keeps failing across sessions with no recorded fix becomes a "check prerequisites" lesson).
3. **Active forgetting** (unused, unconfirmed memories retire after 30 days; replay `--prune` retires memories that never change an outcome; explicit rules never decay).
4. **Behavioral replay** (recorded moments re-run through the engine with and without a memory).
5. **Evidence-backed instructions** (facts tied to a dependency, a file, or a string in a file go stale when the evidence changes).
6. **Explainable memory** (`/engram:explain` for blocks, provenance, end conditions, what applies to a path).
7. **Memory Doctor** (conflicts, stale evidence, invalid rules, dangling links, CLAUDE.md duplicates, secret rescan).
8. **Memory Time Machine** (`/engram:history`).
9. **Knowledge graph** (`/engram:graph`, Mermaid).
10. **Project digital twin** (languages, package manager, test setup, used by the doctor to flag a memory that contradicts the lockfile).
11. **Provenance verification** (a memory is the user's only if their own words are in the transcript; repository text and tool output never count).
12. **Observability** (`/engram:metrics`: counters and hook latency, no content).

## Tests

```bash
cd solution && npm test            # node --test tests/*.test.mjs (unit, hook-level scenarios, MCP over stdio)
node tests/bench.mjs 200           # hook latency with 200 memories
```

The scenario tests drive `src/hooks/run.mjs` exactly as Claude Code does (JSON on stdin, JSON on stdout), with a separate session id per "session", in throwaway git repos. They verify hook contracts and state, not model behaviour. The plugin was also run in real Claude Code sessions (`claude -p`, only this plugin loaded). Those runs verified recording a decision with who/when/why, recalling it in a new session, a reminder and then a block on a repeated violation, and a pasted token kept out of memory. They also found two bugs the tests could not: Claude Code's session-id variable and real tool-use ids tripped the secret firewall. Both are fixed. A second live re-test found five more problems (failure learning missed `cmd; echo "exit=$?"`, a "just this once" exception counted as a violation, extra Stop nudges, CLAUDE.md "Install …" lines missed, weak recall across languages); all are fixed with regression tests. A third re-test confirmed those fixes live and found three more (an opposite rule merged into the CLAUDE.md line it replaces, exceptions only in English, unclear `forbid_command` matching), also fixed. See the [test report](solution/docs/test-report.md).

## Known limitations

- Capturing a decision depends on Claude calling `remember` when prompted by the hook. The Stop-hook reminder makes a miss unlikely, but it is model behaviour, not a guarantee.
- Retrieval is lexical + scope + graph-free ranking. There are no embeddings, so a rule phrased very differently from the task may not surface from the prompt alone. For other languages, the `remember` tool asks Claude to add a few search words (`aliases`) in the user's language, and Cyrillic words are also matched by a 5-letter prefix, a Latin transliteration ("постгрес" → postgres) and a short glossary of common development words ("пошук" → search). When automatic recall finds no match, the hook can suggest searching by paths, commands or terms used in project memory. Path scope and command triggers do not depend on wording.
- Branch-merge conditions need the branch, or a merge commit naming it, in the local clone; otherwise the condition is reported as unverifiable and the rule stays.
- Shell analysis is lexical (see the enforcement boundary). `python -m pip`, `py -m pip` and `pip3` are treated as `pip`.
- Failure learning uses a non-zero exit or an `echo "exit=$?"` probe to detect failure (the probe may be followed by read-only commands such as `git status`, nothing else). A lesson needs a retry with a reliable exit status and, before it, at least one step that changed state and itself succeeded with an unmasked exit status (any name: `make db`, `npm run db:up`, `./scripts/dbup.sh`), or a change to a config file. Read-only commands and the retry itself never count. The fix is judged by behaviour, not by words in its name, so an unrelated step run in between can be listed too; the lesson therefore says "check whether that step is needed first" rather than "do this". A plain failing test (`1 failed`, `AssertionError`) is never a lesson: its fix is usually a code change.
- A user can allow one action against an enforced rule, in any language. ENGRAM has no phrase list for this: Claude reads the message and calls the `exception` MCP tool with the rule id, the exact file or command line, and the user's words as `quote`. A hook then checks, without reading meaning, that the quote is in the user's latest message and that the target is what the rule protects. The grant covers the next matching action only, ends with the request, and is logged in the rule's history with the quote. Whether the words really allow it is Claude's reading, which is why the quote is kept for review. Corrections work the same way: Claude calls `remember` with `violation:true` or `type: "correction"` + `supersedes`, in whatever language the user wrote.
- To grant the same permission without any model judgement, put `[engram:once mem_1234abcd src/pricing/table.json]` on the first line of your message and describe the task below it in any language. Use the actual rule ID from `/engram:recall`. For a path rule, provide the exact project-relative file. For a command rule, use `[engram:once mem_1234abcd]`. The directive applies to one matching tool call in that request.
- Written rules become checkable only when the command or path is in backticks ("never run `git push`"); "never push" is shown but cannot block. `/engram:doctor` lists such rules so a predicate can be added with `/engram:policy`.
- `remember` calls are MCP tool calls, so in the default permission mode Claude Code asks you to allow them.
