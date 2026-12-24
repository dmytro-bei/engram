# ENGRAM — self-evolving project memory for Claude Code

ENGRAM is a Claude Code plugin that learns a project while you work. It writes down what was agreed and why, in code, from your own sentence; ends rules when their condition is met; brings a rule up only where it belongs, and before the action it is about; learns from failures; keeps one clean version of every instruction, including in your own `CLAUDE.md`; and blocks a rule that keeps getting broken. It runs locally, needs no API key or service, and never keeps a secret.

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
| **Remember what was agreed, and why** | The `UserPromptSubmit` hook reads each message for a sentence that is a lasting rule ("from now on…", "never…", "we decided…", "leave X alone until…", "use X, not Y") and **writes it down itself**: the sentence as the quote, the reason after "because", the folder it names, its end condition, and the name git has for you. No model call decides whether it is kept. Claude is told the record's id and can complete it (`remember {id}`: who decided, a cleaner statement, a predicate) or `dismiss` it as task talk; it is in force when the turn ends. Three things code cannot write down are passed to Claude instead, with one `Stop` reminder if they go unrecorded: an agreement ("yes, do that" after Claude proposed a rule: the rule is the proposal, the quote is your yes, and the hook checks both against the transcript), a complaint about a rule nobody recorded, and anything in another language. "I told you not to…" about a known rule is counted as that rule broken again, in code. The next `SessionStart` puts project-wide memories, with their reasons, back in context (rules that block first, then your own words, then the most broken, the most used, the newest); whatever the budget cuts is still brought up later by a matching request. |
| **Know when a rule stops applying** | Rules carry structured end conditions: a date, a branch merged into the integration branch (merge commits, fast-forwards, squash merges and cherry-picks are all recognised), a release tag, a file appearing or disappearing, a dependency added or removed, or an end only a person can call ("until the client signs off", shown but never expired by code). They are checked locally (git, filesystem, manifests) at session start, every 2 minutes on prompts, right after a command that can meet one (`git merge`, `git tag`, `rm`, `mv`…), and again before any block. A met condition expires the rule; an unverifiable one stays active and is reported as unverifiable. Memories also carry evidence (a file, a dependency, a string in a file, the paths they apply to): when the code moves, a fact goes **stale** and a decision is flagged **needs verification**, with where the file went if git knows it (committed renames and uncommitted moves). A line of `CLAUDE.md` that names a script or path in backticks depends on that file existing. A rule that has not come up in 20 sessions is pointed out once, never retired on a guess. |
| **Apply a rule only where it belongs** | Memories can be scoped to path globs, task keywords and tools. Rules in a folder-level `AGENTS.md` or `CLAUDE.md`, and in a `.claude/rules/*.md` file with `paths:` front matter, are scoped to those paths. Scoped memories are never dumped at session start; they appear in the prompt hook when the request mentions that area, and in the `PreToolUse` hook when Claude reads a matching file. Before a **change**, context from a hook would arrive too late (Claude gets it with the tool's result), so the first change in a folder whose rules Claude has not seen is **held once**: the call is stopped before it runs, with the folder's rules as the reason, and the same call goes through when repeated. That includes the first `Write` of a new file under a folder-level `CLAUDE.md` or a `paths:` rules file, which Claude Code itself loads only after the file exists. A hands-off rule ("leave billing alone") becomes a path rule without anyone spelling the path when exactly one folder has that name; otherwise you are asked once which folder it covers. |
| **Learn from what went wrong** | `PostToolUseFailure` classifies a failed command (connection refused + port, missing module, command not found, missing env var, missing file such as fixtures, version mismatch, migrations…); a command that exits 0 but whose output says nothing ran ("no tests ran", "collected 0 items") or that hides its status behind a pipe counts too. Two kinds of lesson follow. **A missing step:** when the same command later succeeds, ENGRAM looks at what was done in between and stores "`npm run test:int` failed here (connection refused: port 5432) and later succeeded after `docker compose up -d db`. Before running it again, check whether that step is needed first." **Another form:** when a different form of the command works (`pnpm test` after `npm test`, `PYTHONPATH=src pytest` after `pytest`, `uv run pytest` after `pytest`), the lesson is "Use `pnpm test`, not `npm test`". Either way the next session **holds the failing command once before it runs**, with the lesson as the reason; the form that works is never held. A lesson that turns out wrong (the form it warned about runs fine) retires itself. Two commands linked only by the kind of task (`npm test` failed, `make test` passed) are a *likely* lesson: you are asked once, and it is dropped if nobody confirms. Raw output is never stored. |
| **Keep the instructions clean** | One canonical record per subject and scope: exact and near duplicates merge, a new rule on the same subject supersedes the old one, "use X, not Y" supersedes rules that told the reader to use Y, `supersedes:[id]` replaces explicitly. Two rules that cannot both hold are named when the second is saved and at every session start until someone settles it (replace one, end one, or `keep --alongside`). Rule-like lines in `CLAUDE.md`, `.claude/rules/*.md`, `AGENTS.md`, folder-level `AGENTS.md`/`CLAUDE.md` and files they `@import` are indexed (a list item wrapped over several lines counts as one rule; rules from an `AGENTS.md` Claude Code does not load itself are shown by ENGRAM). When a rule you stated replaces such a line, ENGRAM **rewrites that one line in place, in the same turn** (the file would otherwise load the old line again next session), and tells you; further lines that still use the replaced thing are listed for Claude to edit before the turn ends. When git shows a file the line names was renamed in a commit, the path in the line is corrected the same way. Nothing else in the file moves, and a contradicting line is never appended. `/engram:doctor` finds duplicates and outdated lines. |
| **Stop a rule being broken again** | A rule can carry a deterministic predicate (`protect_path` for writes, reads or both, `forbid_command`, `forbid_content`, `require_before`). First break: the action runs and Claude gets a reminder that the next break will be blocked. Next break: `PreToolUse` denies the tool call **before it executes**, with the rule, why, who decided it and when (only what was recorded), a pointer to the saved record, and what to do instead. Only rules that are the user's own words (verified) or written in `CLAUDE.md`/`AGENTS.md` (or shared by a teammate through git) can block; inferred knowledge only reminds. When the first break would already be the damage (push, deploy, publish, deleting or reading protected data), the `remember` result tells Claude to ask whether to block from the start. The same rules can be held against a diff outside Claude: `engram check` reads what is staged, lists each broken rule with who said it and the lines that break it, and exits 1; `engram install-git-hook` runs it before every commit. |

## Quick start

```text
you> btw we decided on Postgres over Mongo because reporting needs joins
       (the hook writes it down from your sentence; Claude may complete it)
you> leave web/billing alone until feature/redesign is merged
       (a scoped, conditional rule with a protect_path predicate, derived from the words)
you> /engram:rules
       (the hook answers itself: each rule with why, who, where, until when)
--- new session ---
     SessionStart shows the Postgres decision with its reason.
     Editing web/billing/* → reminder; doing it again → blocked.
     git merge feature/redesign → the rule is reported EXPIRED right after the merge; edits allowed.
```

## Commands

Everything works automatically. These skills are for looking inside and steering:

| Command | What it does |
|---|---|
| `/engram:status` | Counts: active, expired, superseded, lessons, enforced rules, blocked actions, secret rejections, hook latency |
| `/engram:recall [query or path]` | Search memory, or see what applies to a file |
| `/engram:rules [path]` | The rules in force in plain words: why, who said it and when, where it applies, when it ends, how it is enforced |
| `/engram:why <id>` | Why a rule exists: your words, what it replaced, its history |
| `/engram:remember <text>` | Record something explicitly (normally automatic). Stored by the hook at once, in force at once |
| `/engram:end <id>` | End a rule: it stops applying and stays in history |
| `/engram:keep <id> [--alongside <id>]` | Keep a likely lesson, or say that two contradicting rules both stand |
| `/engram:dismiss <id>` | Drop something that was written down from a message but was about the task at hand |
| `/engram:check` | Hold the staged changes against the rules (`engram check [--diff <file>\|-]` from a shell or CI; `engram install-git-hook` for a pre-commit hook) |
| `/engram:share [on\|off]` | Team memory through git: one committed file per rule (off by default) |
| `/engram:publish [on\|off]` | Also write the rules into a marked section of `CLAUDE.md` and `.claude/rules/engram-<folder>.md` (off by default) |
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

`/engram:rules`, `why`, `remember`, `end`, `keep`, `dismiss`, `check`, `share` and `publish` are carried out by the prompt hook itself when you type them, so their result does not depend on the model. The same operations are available from a shell as `engram <command>` (the plugin's `bin/` is on Claude's Bash `PATH`), plus `engram scan`, which scans every file ENGRAM wrote for secret-like content, and `engram config`, which shows and changes the settings (`holdFirstWrite`, `editInstructionFiles`, `blockAfterViolations`, `idleSessions`).

## What it writes, and where

Everything ENGRAM keeps for a project lives in **`<project>/.engram/`** (project = git top level, else the folder Claude was started in). That folder contains a `.gitignore` with `*`, so it is never committed unless you turn sharing on, and your own ignore files are never edited.

| File | Contents |
|---|---|
| `.engram/memory.json` | The memory records (schema below), counters, event ids already processed |
| `.engram/memory.json.bak` | The previous version of `memory.json` (crash recovery) |
| `.engram/MEMORY.md` | A generated, human-readable view of what ENGRAM keeps |
| `.engram/twin.json` | Project profile: languages, package manager, test command, top-level dirs, branch |
| `.engram/metrics.json` | Hook run counts and latencies, context sizes (numbers only) |
| `.engram/sessions/<id>.json` | Per-session state: which memories were already shown, sanitized command signatures for failure learning. Deleted after 3 days |
| `.engram/written.json` | For files Claude changed: 12-character hashes of the lines it added (no source text), to notice later that they were taken out again |
| `.engram/shared/<id>.json` | Only with `/engram:share on`: one file per rule (your confirmed rules and learned lessons), meant to be committed. `.engram/.gitignore` is rewritten to let just this folder through |

Outside `.engram/`, ENGRAM writes only these, and says so in the session each time:

- **One line of your own instruction files, in place**, in two cases: a rule you stated replaces what the line says, or git shows that a file the line names was renamed in a commit. Only that line changes (bytes, line endings and everything around it are kept), only in `CLAUDE.md`, `AGENTS.md`, `.claude/rules/*.md` and files they import, and never in a README, changelog or licence. Turn it off with `engram config editInstructionFiles off`; ENGRAM then only tells Claude which line is outdated.
- **With `/engram:publish on`:** a section of the root `CLAUDE.md` between `<!-- engram:start -->` and `<!-- engram:end -->` (at most 12 project-wide rules) and `.claude/rules/engram-<folder>.md` per folder with rules of its own. Only those spans and files are rewritten; `/engram:publish off` removes them and leaves the file exactly as you wrote it.
- **With `engram install-git-hook`:** `.git/hooks/pre-commit`, only when no hook exists there.

**Uninstall / remove memory:** `/plugin uninstall engram`, then delete `.engram/` in each project (`rm -rf .engram`), and, if you used them, run `/engram:publish off` first and delete `.git/hooks/pre-commit` (it starts with `# engram check`). To remove one memory: `/engram:forget <id>`. This rewrites `memory.json` and its backup and regenerates `MEMORY.md`, so no copy is left.

## Whose words count

Claude Code runs the `UserPromptSubmit` hook for more than what you type. A background task's report, a subagent's hand-back, a message from another session and the reminders Claude Code adds itself arrive the same way, and its journal keeps them as "user" entries. ENGRAM reads only what a person typed:

- A message that opens with a wrapper for somebody else's message is left alone as a whole: `<task-notification>`, `<agent-message>`, `<cross-session-message>`, `<side-sessions-event>`, `<ci-monitor-event>` (closed or not, with or without a short `[label]` in front), a closed `<wake>`, `<relay>` or `<channel>`, the `[SYSTEM NOTIFICATION - …]` note, or one line that announces such a wrapper (Claude Code's own, whatever the sender calls itself, or any short line ending in a colon). Nothing in it is written down, counted as a broken rule, taken as a yes or run as an `/engram:` command, and nothing after a closing tag inside it is trusted, because the text inside can contain that tag. What you set in your own turn stays as it was: a one-off exception still holds, a rule waiting to be kept or dismissed is still waiting.
- Blocks of context in front of your words are dropped and the rest is handled as usual, typed commands and `[engram:once …]` included: `<system-reminder>`, the file or selection your editor attaches (`<ide_opened_file>`), a terminal snippet (`<terminal>`), any closed tag with a hyphen or an underscore in its name. Each block ends at its first closing tag and what follows is looked at again from the start, so a report behind a reminder is still a report. If the closing tag of a dropped block shows up again in what is left, the text inside the block held its own closing tag, nothing says where the block really ends, and the whole message is left alone.
- What you pasted is yours to send but not something you said. A `<pasted_content>` block never counts as typed words: not for a rule, a complaint, a yes or a quote. A paste can hold lines that look like the end of its own block, of another one, or like the start of a new one. So a block is taken at its word only when its id opens once and closes once in the whole message; otherwise everything up to the last closing tag counts as pasted, your words in between included. A tag you merely mention in a sentence is a word.
- When a quote is checked against the journal, entries marked as not yours are skipped (`origin.kind` other than `human`, `isCompactSummary`, `isMeta`, `isSidechain`, `promptSource: system`), and so is the mark Claude Code leaves for an interrupted turn. A message you typed while Claude was working is yours: the journal keeps it as a queued command with `origin.kind: human`. So is a slash command you typed, with the words after it. Your latest message is your latest message even when it is only a paste or an image, so an older "just this once" cannot be used behind it.
- What proves that you said something is your own sentence. A quote that is in no message you typed is not saved by the fact that you once used similar words: your question about a rule, or a task that says the opposite, is not the rule. Nor is a sentence with another file, number or name in it, or the piece of your sentence that is left when its "never" is cut off, from a list too ("delete files" out of "never edit, move or delete files"). Only a slip in the quote, or the same thing said in other words, is let through.
- A "yes" answers what Claude said right before it, and has to be said as one ("no, do not go ahead with that" holds "go ahead" and is no yes) and not taken back in the same breath ("sure, but only for this branch", "yes, just this once", "ok, never mind", "right, let's not do that"). A rule Claude proposed afterwards, or one you have already answered, is not what you agreed to.
- Your request ends when the turn ends. An exception you allowed and did not use, and what was noticed about your message, are over at `Stop`. A report that starts the next turn finds none of it, and the `exception` tool refuses to draw on your earlier words again.
- A rule of yours stays yours. When Claude restates it and the quote cannot be found in a message you typed (it came from a report, a summary, another session), or is only what the rule already rests on, nothing about the rule changes: it is not demoted to an inference, not counted as broken, and gets no new check and no blocking. Its wording, its kind, where it applies and who said it do not change through a tool call either; a new wording is a new rule, with your words behind it, that replaces the old one. When you say a rule again in slightly different words, the record stays as it is and Claude is told so, with what to call if you meant a change. A new check for a rule of yours (`remember {id, enforce}` or the `policy` tool) is applied only when the rule's own words or your latest message name what it adds (the path, the command, the text), and only when the rule still checks everything it checked before: a tool call can give your rule more to check, never less and never something else instead. When you state something that until then was only Claude's guess, the record takes your words, and what Claude had put there itself (an exception, a reason, an end date) is dropped; a check of Claude's stays only if your words name it. A corrected rule replaces the old one only on words you typed after it. If the old one blocked, the new one blocks too: whatever is left of it when you narrowed the rule, and whatever you added to it, as long as your words rule it out (a command you ask for instead is not blocked). Claude is told so and how to make it a reminder. When the new rule checks something else, or nothing, it only reminds, and unless you lifted the rule Claude is told to ask you.

The hook's own input has no field that says who wrote a prompt (hooks reference, and a live run on Claude Code 2.1.356), so for the prompt this is decided from the text. One function decides it everywhere: `humanWords` in `src/cognition/observer.mjs`. `/engram:metrics` counts the messages that were left alone.

## Secrets

If anything ENGRAM keeps contains a secret, the challenge scores the try 0. The design treats that as the top requirement:

- **One write path.** Every file ENGRAM writes under `.engram/` (the shared rule files included) goes through `safeWriteJson` / `safeWriteText`, which deep-scan the whole document first. The few lines it writes into your instruction files are scanned the same way before the file is touched. If any field matches, **nothing is written**. Records are rejected, never "redacted".
- **Detectors:** provider key formats (Anthropic/OpenAI, Stripe, GitHub, GitLab, npm, AWS, Google, Slack), PEM private keys, JWTs, Bearer/Basic/API-key headers, cookies, URLs with an embedded user and password, webhook URLs that are themselves the credential (Slack, Discord, Teams), `NAME=value` with secret-like names, a secret given in words ("the admin password is …"), credentials on a command line (`--password=…`, `-u user:pass`), and long high-entropy tokens. The name-based detectors also look at the value, so documentation does not trip them: placeholders (`token=MISSING`, `<your-key>`, `${VAR}`, `xxx`, `changeme`, a `user:pass` login in a doc URL), env var names, IAM actions such as `secretsmanager:GetSecretValue`, header names, slugs, paths and `age1…` public keys pass. A fixture of benign documentation lines (`tests/fixtures/benign-lines.txt`) measures false positives: 11 of its 34 lines were refused before this change, 0 now.
- **Known live values:** values of secret-named environment variables and of secret-named keys in the project's `.env*` files are loaded **into memory only**. Any persisted string containing one (or its base64) is refused, even a weak password like `hunter22`. These values are never written, logged or hashed.
- **Nothing raw is stored:** no transcripts, prompts, command output or file contents. A rule the hook writes down from your message keeps that one sentence (it is the record's quote) and passes the same gate first: a sentence with a secret in it is not written down at all. Failures are reduced to a category plus a sanitized detail (a port, a module name). Command signatures pass the firewall before they enter session state.
- When Claude tries to remember a secret, the tool answers "refused… restate it without the value", and only a counter is incremented.
- Tests feed synthetic canaries through prompts, tool inputs, tool outputs, error messages, commands, file content and memory candidates, then scan every byte under `.engram/` (`tests/scenarios.test.mjs` S7). You can run the same scan yourself with `engram scan`.

No detector is perfect. A secret with an innocuous name, in an unusual format, that is not in `.env`, could get through if Claude put it in a memory statement. The remaining defences are that ENGRAM only stores short, structured statements, and that the `remember` tool tells Claude never to include values.

## Enforcement boundary

Blocking is deterministic and happens in `PreToolUse`, before the tool runs. For file tools (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`), paths are resolved (relative, absolute, `..`, symlinks) and matched against globs. For `Bash`, a lexical analyzer handles quoting, `; && || |`, `$( )` and backticks, `bash -c`/`sh -lc`, `powershell -Command`/`pwsh -c`, `cmd /c`, git options before the subcommand (`git -C dir -c k=v push`), any refspec that lands on a protected branch (`HEAD:main`, `+main`, `refs/heads/main`, `--all`), `cd` into subfolders, here-documents (their text is read on its own, so an apostrophe in it hides nothing below it), env-var prefixes, `sudo`/`env`/`xargs` wrappers, output redirection (`>`, `>>`, `&>`), `tee`, `sed -i`, `cp`/`mv`/`rm`/`touch`/`dd of=`, and `git checkout/restore/rm/mv`. "Never read" rules also cover the `Read`, `Grep` and `Glob` tools and read-like commands (`cat`, `head`, `tail`, `less`, `grep`, `sqlite3`, the sources of `cp`/`rsync`/`scp`, ...). On Windows, Git Bash (`/c/...`), Cygwin and WSL (`/mnt/c/...`) paths are mapped to drive paths. It **cannot** see through variables, aliases, functions, `eval` of computed strings, or programs and scripts that write files themselves. A different command with the same effect (for example `gh api .../dispatches` instead of `gh workflow run`) is not recognised. ENGRAM is a guard rail against repeated mistakes, not a security sandbox.

## Network calls and model use

- **No network calls.** ENGRAM's code opens no sockets. Git commands are local read-only queries (`rev-parse`, `log`, `show`, `merge-base`, `rev-list`, `cherry`, `symbolic-ref`, `for-each-ref`, `tag -l`, `status`, `diff`, `config user.name`); there is no `fetch`, and ENGRAM never commits, stages or pushes.
- **No extra model calls.** ENGRAM never invokes a model. Capture, dedup, expiry, retrieval, policy, learning and the edits to instruction files are deterministic code. The Claude session you are already running only improves on that through the `remember` tool (a cleaner statement, who decided, a predicate), and records what code cannot read: agreements, complaints, other languages.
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
| Observer | `src/cognition/observer.mjs` | Decides whose words a message is (`humanWords`), spots decision-like and correction prompts, verifies provenance against the transcript (including an agreement against Claude's own proposal), indexes CLAUDE.md rules |
| Scribe | `src/cognition/scribe.mjs` | Reads a lasting rule out of one sentence: statement, reason, place, end condition, hands-off target, predicate |
| Librarian | `src/cognition/librarian.mjs` | Dedup, near-dup merge, supersession, contradictions, revision history, hard delete |
| Wording | `src/cognition/wording.mjs` | Compares two texts word by word: does one say what the other says or its opposite, was a "no" cut out of a quote, is a yes taken back |
| Predicates | `src/cognition/predicates.mjs` | Compares two checks: does the new one still check all the old one did, and do the user's words name what it adds |
| Validator | `src/cognition/validator.mjs` | End conditions, evidence, moved files, decay |
| Navigator | `src/cognition/navigator.mjs` | Scope gate, ranking, context budget, rendering |
| Learner | `src/cognition/learner.mjs` | Failure → fix → success episodes, failed form → working form pairs, failures only the output shows, repeated-failure lessons |
| Guardian | `src/cognition/guardian.mjs` | Predicate evaluation, progressive enforcement, block and hold messages |
| Instructions | `src/core/instructions.mjs` | The only code that edits your instruction files: one line in place, the published section, the per-folder rules files |
| Check | `src/cognition/check.mjs` | Rules against a diff; the git pre-commit hook |
| Team | `src/cognition/team.mjs` | One shared file per rule, exported on change and read back at session start |
| Reverted | `src/cognition/reverted.mjs` | Hashes of lines Claude added; notices when they are gone again |

Details: [architecture](solution/docs/architecture.md) · [threat model](solution/docs/threat-model.md) · [requirements traceability](solution/docs/requirements.md) · [test report](solution/docs/test-report.md) · [demo script](solution/docs/demo-script.md) · [ADR: runtime and storage](solution/docs/decisions/0001-runtime-and-storage.md).

### Memory record (abridged)

```json
{
  "id": "mem_3f9a1c2e", "type": "temporary_constraint", "subject": "billing-freeze",
  "statement": "Do not modify web/billing until feature/redesign is merged",
  "reason": "Being rewritten on feature/redesign",
  "source": { "role": "user", "authority": "explicit", "by": "user", "saidBy": "Dana Kim", "quote": "leave the billing page alone until feature/redesign is merged" },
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

Authority: `explicit` (verified user words) > `written` (CLAUDE.md, or a teammate's rule that arrived through git) > `claimed` (not yet verified) > `observed` (learned from a failure) > `inferred` (Claude's own guess). Only the first two can block, and lower authority never silently supersedes higher. `by` is a decider you named ("Dana agreed"); `saidBy` is the name git has for the person at the keyboard, kept apart and shown as "(per git config)".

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
13. **Commit check** (`engram check`, `engram install-git-hook`: the same rules held against a diff, outside Claude).
14. **Team memory through git** (`/engram:share on`: one committed file per rule, so two people adding rules never conflict; a teammate's ENGRAM reads them at the next session and announces them once with the author's name; ending a rule ends it for everyone at their next pull; a shared file with a secret in it is refused on the way in).
15. **Changed-back lines** (when lines Claude wrote are taken out again before a commit, or rewritten in a commit of yours, Claude asks once whether a rule is behind it; only line hashes are kept).
16. **Published views** (`/engram:publish on`: a marked section of `CLAUDE.md` and per-folder rules files, for people and tools that read those files).
17. **First-session note** (the first time ENGRAM runs in a project it tells you, not just Claude, what it read and that nothing was changed).

### Where 1.1 came from

Version 1.1 closes the gaps the hackathon judges found in 1.0 (a `CLAUDE.md` line naming a renamed script was not followed; a replaced line kept loading; "yes, do that" was not captured; a new file got its folder's rules too late; a hands-off rule without a path could only remind) and adopts the ideas of [precedent](https://github.com/BahaStriker/never-say-it-twice-starter), another entry to the same challenge: rules written down in code rather than by asking the model, holds before an action instead of context after it, typed commands answered by the hook, lessons from command pairs, the commit check, team sharing through git, changed-back lines and the published views. That repository carries no licence, so none of its code is used: each feature was written again for ENGRAM's own design, and some behave differently (a hold is once per session and never counts as a violation; a secret refuses the whole record instead of being cut out of it; sharing and publishing are off until asked for).

Version 1.1.1 fixes one fault of 1.1.0: the prompt hook took Claude Code's own messages (a background task's report, a subagent's hand-back, another session's message) for yours and wrote parts of them down as rules in your name. See [Whose words count](#whose-words-count).

Version 1.1.2 closes what an independent review of 1.1.1 found in the same area. A report placed behind a reminder, or a pasted block holding its own closing line, could still pass its tail off as yours. A restatement quoting a report could take a blocking rule of yours out of force, and Claude could change what a rule of yours checks. An exception you allowed but did not use lasted into turns that reports started. Similar words you had once used counted as proof for a sentence from a report. A tool input over 2 MB went through unchecked. An opposite could pass for your rule ("aren't allowed" for "are allowed"). In the other direction, your words were lost behind an editor's context block, a message typed while Claude was working was not read as yours, and a rule typed with a phone's apostrophe ("Don’t") was not written down. All of these are fixed and each has a test that failed on 1.1.1.

## Tests

```bash
cd solution && npm test            # node --test tests/*.test.mjs (unit, hook-level scenarios, MCP over stdio): 311 tests, about 8 minutes
node tests/bench.mjs 200           # hook latency with 200 memories
```

The scenario tests drive `src/hooks/run.mjs` exactly as Claude Code does (JSON on stdin, JSON on stdout), with a separate session id per "session", in throwaway git repos. They verify hook contracts and state, not model behaviour. The plugin was also run in real Claude Code sessions (`claude -p`, only this plugin loaded). Those runs verified recording a decision with who/when/why, recalling it in a new session, a reminder and then a block on a repeated violation, and a pasted token kept out of memory. They also found two bugs the tests could not: Claude Code's session-id variable and real tool-use ids tripped the secret firewall. Both are fixed. A second live re-test found five more problems (failure learning missed `cmd; echo "exit=$?"`, a "just this once" exception counted as a violation, extra Stop nudges, CLAUDE.md "Install …" lines missed, weak recall across languages); all are fixed with regression tests. A third re-test confirmed those fixes live and found three more (an opposite rule merged into the CLAUDE.md line it replaces, exceptions only in English, unclear `forbid_command` matching), also fixed. See the [test report](solution/docs/test-report.md). **The 1.1 features (code capture, holds, in-place edits of instruction files, command-pair lessons, check, sharing, publishing) are covered by the hook-level tests only; they have not yet been run in a live Claude Code session.**

## Known limitations

- Capture in code reads English sentence patterns. A rule said in another language, a rule spread over several messages, and an agreement to something Claude proposed still depend on Claude calling `remember` when the hook asks; the Stop-hook reminder makes a miss unlikely, but that part is model behaviour, not a guarantee. A sentence the hook wrote down wrongly is in force from the end of the turn unless Claude dismissed it: `/engram:rules` shows it and `/engram:end <id>` or `/engram:forget <id>` removes it.
- Whose words a prompt is, is read from its text, because Claude Code does not tell the hook. What follows from that. A message of yours that *opens* with a tag of the harness's shape which is closed later (`<my-widget …>…</my-widget> is broken, never…`) loses that block as context and only the rest is read; if the same closing tag comes again later in the message, or the closing tag of a reminder in front of it shows up in your words, the whole message is left alone. So is a message that opens with a wrapper's own name (`<task-notification> is printed as raw text…`), or with a short line ending in a colon and a wrapper on the next line. Start such a message with a word, or use `/engram:remember`; where it is the closing tag of a block in front of your words, leave that tag out of them. A message Claude Code delivers with no wrapper at all (a scheduled prompt firing, an automatic continuation, text the harness adds outside any tag) cannot be told from typing and is read as yours. A wrapper with a one-word name that is not listed (`<event>…</event>`), or an announcement of more than one line in front of a wrapper, would be read as yours until the list is updated.
- What a quote of yours means, and which rule it is about, is Claude's reading; ENGRAM checks only that you typed it. A report that Claude passes on in its own words right before you say "yes" is something you agreed to. Claude can also end, retire or delete a rule, stop it from blocking, give it an end condition or put another rule in its place (`supersedes`, the same `subject`), as `/engram:end` and `/engram:forget` do. All but a deletion stay in the rule's history (`/engram:why <id>`).
- Whether two sentences say the same or the opposite is decided from word lists, not from meaning. The lists for "no" cover English, Russian and Ukrainian well, German, French, Spanish, Chinese, Japanese and a few others only in their common forms; what counts as a "yes" to a proposal is English only. In another language Claude has to quote the sentence that says the rule. A "no" the lists do not know, or irony, can still make an opposite look alike; an unusual sentence of yours can be refused, and then the record stays an unconfirmed inference until Claude quotes it word for word. Half a sentence is no quote when a "no" at its end can be meant for both halves ("integer cents for money and floats are not allowed"): the whole sentence is.
- A quote is looked for in your last 12 messages and in the last 24 MB of the session's journal. Older words are not found, and the record stays an unconfirmed inference.
- A message that is one pasted block and nothing else has no typed words. The hook writes no rule down from it, and a quote taken from it does not verify (the record stays an unconfirmed inference). Type the rule, or use `/engram:remember`.
- In a turn that a report or another session's message starts, nothing is recalled: ENGRAM does not read that message at all. Rules scoped to a path or a command still apply to what Claude does there, because they are checked before each tool call. A rule that is brought up only by words in your prompt is not brought up by words in a report.
- A tool input over 2 MB cannot be read whole. A write to a protected path is still stopped, because the path stands at the head of the input. When a blocking rule would need the part that was cut (the content for a content rule, a Bash command, a search where some files must not be read), the call is refused as too large instead of being let through. So is one command that names more than 1500 places while a path is blocked (text that `cat > file <<'EOF'` writes into a file does not count; text fed to any other program does), also when you allowed an exception for one of them; the exception is still there for the smaller command. In a project with no blocking rule nothing is refused for its size.
- A hold costs one extra tool call: the first change in a folder with rules of its own, and the first run of a command with a lesson, are stopped once per session and go through when repeated. `engram config holdFirstWrite off` returns to reminders that arrive with the tool result.
- An in-place edit replaces the whole line with the new rule in your words. If the old line also said something that still holds, that part is lost from the file (the old line stays in the record's history, `/engram:why <id>`). Lines that merely use the replaced thing (a command in backticks) are not rewritten by code; Claude is told to edit them.
- `saidBy` is whatever `git config user.name` returns on the machine; it is a label, not proof of who typed.
- Retrieval is lexical + scope + graph-free ranking. There are no embeddings, so a rule phrased very differently from the task may not surface from the prompt alone. For other languages, the `remember` tool asks Claude to add a few search words (`aliases`) in the user's language, and Cyrillic words are also matched by a 5-letter prefix, a Latin transliteration ("постгрес" → postgres) and a short glossary of common development words ("пошук" → search). When automatic recall finds no match, the hook can suggest searching by paths, commands or terms used in project memory. Path scope and command triggers do not depend on wording.
- Branch-merge conditions need the branch, or a merge commit naming it, in the local clone; otherwise the condition is reported as unverifiable and the rule stays. A squash merge is recognised by its content (the branch's changes are all in the integration branch), so a branch squashed and then changed again before deletion can read as not merged.
- Shell analysis is lexical (see the enforcement boundary). A here-document whose end marker is quoted only in part (`<<EO'F'`) is not recognised as one. `python -m pip`, `py -m pip` and `pip3` are treated as `pip`.
- Failure learning uses a non-zero exit, an `echo "exit=$?"` probe, or output that says nothing ran to detect failure (the probe may be followed by read-only commands such as `git status`, nothing else). A lesson needs a retry with a reliable exit status and, before it, at least one step that changed state and itself succeeded with an unmasked exit status (any name: `make db`, `npm run db:up`, `./scripts/dbup.sh`), or a change to a config file. Read-only commands and the retry itself never count. The fix is judged by behaviour, not by words in its name, so an unrelated step run in between can be listed too; the lesson therefore says "check whether that step is needed first" rather than "do this". A plain failing test (`1 failed`, `AssertionError`) is never a lesson: its fix is usually a code change.
- A user can allow one action against an enforced rule, in any language. ENGRAM has no phrase list for this: Claude reads the message and calls the `exception` MCP tool with the rule id, the exact file or command line, and the user's words as `quote`. A hook then checks, without reading meaning, that the quote is in the user's latest message and that the target is what the rule protects. The grant covers the next matching action only, ends when the turn ends (or with your next message, a typed command included), and is logged in the rule's history with the quote. A call that is refused changes nothing, an exception you typed yourself included. Work that Claude picks up again later, when a background task reports, is a new turn: an exception you allowed before does not carry over, allow it again there. Whether the words really allow it is Claude's reading, which is why the quote is kept for review. Corrections work the same way: Claude calls `remember` with `violation:true` or `type: "correction"` + `supersedes`, in whatever language the user wrote.
- To grant the same permission without any model judgement, put `[engram:once mem_1234abcd src/pricing/table.json]` on the first line of your message and describe the task below it in any language. Use the actual rule ID from `/engram:recall`. For a path rule, provide the exact project-relative file. For a command rule, use `[engram:once mem_1234abcd]`. The directive applies to one matching tool call in that request.
- Written rules become checkable only when the command or path is in backticks ("never run `git push`"); "never push" is shown but cannot block. Of several commands in one sentence only those it says no to are checked ("never run `yarn add`, use `npm install`" forbids the first). `/engram:doctor` lists such rules so a predicate can be added with `/engram:policy`.
- `remember` calls are MCP tool calls, so in the default permission mode Claude Code asks you to allow them.
