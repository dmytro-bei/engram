# ENGRAM architecture

## Components

| Component | File | Interface |
|---|---|---|
| Event gateway | `src/hooks/run.mjs` | stdin hook JSON → `engine.*` → hook answer JSON. Bounded input (2 MiB), fail-open on internal errors except an already-computed deny. A `PreToolUse` input cut at the limit is not let through unread: `preToolOversized` judges it from its head or refuses it |
| Orchestrator | `src/engine.mjs` | `sessionStart`, `userPrompt`, `preTool`, `preToolOversized`, `postTool`, `failure`, `stop`, and the tool ops (`rememberOp`, `recallOp`, `forgetOp`, `explainOp`, `doctorOp`, `graphOp`, `historyOp`, `replayOp`, `reconcileOp`, `policyOp`, `metricsOp`, `twinOp`, `rulesOp`, `keepOp`, `dismissOp`, `checkOp`, `installHookOp`, `shareOp`, `publishOp`, `configOp`) |
| Secret firewall | `src/security/firewall.mjs` | `scanString`, `scanValue`, `loadKnownValues`, `isSecretPath` |
| Persistence | `src/core/store.mjs` | `transact(root, mutate)`, `transactPurge`, `safeWriteJson`, `safeWriteText`, `load` |
| Schema | `src/core/schema.mjs` | `buildRecord` (allowlist + limits), `transition` (lifecycle), enums |
| Observer | `src/cognition/observer.mjs` | `humanWords` (whose words a text is), `withoutPastes`, `classifyPrompt`, `recentUserTexts`, `latestPersonWords`, `lastAssistantText`, `isAgreement`, `proposalIn`, `verifyFromUser`, `claudeMdRules`, `blocksOf`, `predicateFromText` |
| Scribe | `src/cognition/scribe.mjs` | `lastingIn(prompt)` (the sentences that are lasting rules), `draft(root, sentence, next)` → candidate + `askFolder`, `reasonOf`, `endOf`, `swapOf`, `handsOffTarget` |
| Librarian | `src/cognition/librarian.mjs` | `remember`, `settleProvenance`, `takeOver`, `adoptClaim`, `supersede`, `activate`, `contradictions`, `tellsToUse`, `ruleMeant`, `forget`, `similarity` |
| Wording | `src/cognition/wording.mjs` | `parts` (the clauses of a text and how each is meant), `says`, `agrees`, `negates`, `leavesOutNo`, `takesBack`, `contentWords`, `straight` |
| Predicates | `src/cognition/predicates.mjs` | `objection` (why a new check may not go on a rule of the user's), `unnamedTargets`, `keepsChecks`, `sameEnforce` |
| Validator | `src/cognition/validator.mjs` | `checkExpiry`, `checkEvidence`, `reconcile`, `decay` |
| Navigator | `src/cognition/navigator.mjs` | `buildQuery`, `rank`, `renderMemory`, `renderList` |
| Learner | `src/cognition/learner.mjs` | `classifyFailure`, `outputFailure`, `onFailure`, `onSuccess`, `resolveEpisode`, `resolveAlternative`, `storeLesson`, `noteRepeatedFailure` |
| Guardian | `src/cognition/guardian.mjs` | `describeAction`, `predicateMatch`, `effectiveLevel`, `evaluate` (denies, warns, avoids), `denyMessage`, `holdMessage` |
| Instruction files | `src/core/instructions.mjs` | `replaceRule`, `replaceInRule` (one line, in place, bytes and line endings kept), `publishSection`, `publishFolderRules`. The only module that writes outside `.engram/` besides the git-hook installer |
| Check | `src/cognition/check.mjs` | `parseDiff`, `checkDiff(doc, root, diff)` → `{text, code}`, `stagedDiff`, `installGitHook` |
| Team | `src/cognition/team.mjs` | `sharingOn`, `setSharing`, `exportShared`, `importShared`, `announce` |
| Reverted | `src/cognition/reverted.mjs` | `noteWritten`, `settleWritten`, `changedBack` (line hashes only) |
| Shell analysis | `src/core/shell.mjs` | `parse`, `writeTargets`, `runsCommand`, `signature`, `mainWords`, `isReadOnly`, `cdDirs`, `withoutHeredocs` |
| Digital twin | `src/core/twin.mjs` | `buildTwin`, `twinLine` |
| Git queries | `src/core/git.mjs` | `branchMerged` (met / not_met / unknown; merge commit, fast-forward, squash, cherry-pick), `tagExists`, `renamedTo`, `movedUncommitted`, `lastChange`, `userName`, `defaultBranch` |
| MCP server | `src/mcp/server.mjs` | stdio JSON-RPC: `initialize`, `tools/list`, `tools/call` |
| CLI | `src/cli.mjs`, `bin/engram` | same ops from a shell, plus `scan`, `check` (exit code 1 when a rule is broken), `install-git-hook`, `config` |

## Event flow

| Hook | Roles used | Output |
|---|---|---|
| `SessionStart` (startup/resume/clear/compact) | Team (read shared files), Observer (index CLAUDE.md, .claude/rules with `paths:` front matter, AGENTS.md, folder-level files, @imports; a line naming a file gets `file_exists` evidence), Validator (reconcile + decay), Instruction files (follow a committed rename), Reverted, Navigator | `additionalContext`: project profile, what git brought in from teammates, changes since last session, project-wide memories with reasons, lessons, scoped-area summary, open contradictions, changed-back lines, idle rules, outdated CLAUDE.md lines, enforced rules, how to record. `systemMessage` (to the person): the first-session note, team news, edits ENGRAM made to instruction files. Session counters (idle, unconfirmed lessons) advance on `startup`/`clear` only |
| `UserPromptSubmit` | Observer (`humanWords` first: a message nobody typed ends here), Validator (if >2 min since last), Scribe, Librarian, Navigator | nothing at all for a task report, a subagent's hand-back, another session's message or a bare reminder (see *Whose words*); otherwise a typed `/engram:` command is carried out and its result returned; "I told you…" about a known rule is counted as a violation; each lasting sentence is stored as a `candidate` record (`provisional`) and announced with its id; an agreement to Claude's proposal is pointed out; relevant memories not yet shown this session |
| `PreToolUse` (Edit/Write/MultiEdit/NotebookEdit/Bash/Read/Grep/Glob) | Guardian, Validator (re-check end conditions before any deny or reminder; git is asked for at most four seconds in all, for rules that only remind for two seconds and at most three conditions; what could not be asked counts as in force, and only the rules whose condition was just found met end here), Navigator | `permissionDecision: deny` + reason for a block; the same for a **hold** (once per session: path-scoped rules not yet shown before a change, a folder's written rules before the first write of a new file, a lesson before the command it is about), which lets the repeated call through; otherwise `additionalContext` (reminder, scoped rules on reads) |
| `PostToolUse` (file tools, Bash, `remember`, `exception`, `policy`) | Observer (provenance, incl. agreement vs. Claude's proposal; the person's latest message for an exception or a changed check), Librarian (auto-supersession, contradictions), Instruction files (rewrite the replaced line), Learner (episodes, command pairs, output-only failures), Validator (reconcile right after `git merge`/`tag`/`rm`/`mv`…), Reverted (hash added lines) | provenance verdict; "learned" note; what was edited in the instruction files; a rule that just expired |
| `PostToolUseFailure` (Bash) | Learner | matching earlier lesson, if any |
| `Stop` | Librarian (activate this turn's provisional records, with supersession and line edits) | one `decision: block` for what still needs Claude or the user: a hands-off rule whose folder is unknown, a likely lesson, an agreement or complaint that was not recorded; never when `stop_hook_active`. When it lets the turn end, the person's request is over: an unused exception and what was noticed about their message are cleared |

ENGRAM never invokes a model and never spawns Claude, so its hooks cannot recurse. Events for its own MCP tools are ignored by `PreToolUse`.

## Whose words

Claude Code runs `UserPromptSubmit` for messages nobody typed. Its hooks reference says so for a scheduled task firing, a background subagent reporting back and a message from another session; background-task notices were seen arriving the same way. Its journal keeps all of them as `type: "user"` entries. One function, `humanWords(text, meta)` in the Observer, decides what of a text the person wrote, and everything that reads a prompt or the journal goes through it.

What it can go by:

| Where | What is known | Used |
|---|---|---|
| Hook input (`UserPromptSubmit`) | `prompt` and ids. No origin field. `prompt_id` is the id of the turn the person started, and the journal does not hold the message yet when the hook runs | the text |
| Journal entry | `origin.kind` (`human`, `task-notification`, `peer`…), `promptSource`, `isMeta`, `isSidechain`, `isCompactSummary`. Undocumented, present in current builds | the fields first, then the text of each text block |

The text rule (`sift`):

1. A text that opens with a wrapper for somebody else's message is theirs from its first character to its last. The wrappers: `<task-notification>`, `<cross-session-message>`, `<agent-message>`, `<side-sessions-event>`, `<ci-monitor-event>`, closed or not; `<wake>`, `<relay>`, `<channel>` when closed further on (a person types such a word too). All also spelled `<\name>`, and with a short `[label]` in front. A tag is recognised by its name alone: what stands between the name and the `>` is written by the sender. The text is never tag-stripped, because the text inside can contain the closing tag.
2. So is a text that opens with a line announcing one: the `[SYSTEM NOTIFICATION - …]` note, "Another Claude session sent a message" followed by a wrapper, or any one line of up to 160 characters ending in a colon with a listed wrapper on the next line (on the same line: a closed one). Claude Code's own announcements ("A peer session sent…", "The coordinator sent…") hold the sender's name, which the sender chose, so for those neither length nor characters matter. A `<wake>` may stand behind an `@name` or `[thread]` on its line.
3. Blocks of context in front are dropped one at a time: `<system-reminder>`, any closed tag with a hyphen or an underscore in its name (`<ide_opened_file>`, `<local-command-stdout>`, a wrapper not known yet), a closed `<terminal>`. A block ends at its **first** closing tag, and what follows is examined again from rule 1, so a report behind a reminder is still a report. The words that remain are kept only if no closing tag of a dropped block appears in them. If one does, the text inside a block held its own closing tag, nothing says where that block really ends, and nothing is kept.
4. Everything else is the person's, unchanged: a tag never closed (`<my-widget> is broken`, an unclosed `<system-reminder>`), a tag in the middle of a message, markup. The mark `[Request interrupted by user]` is nobody's words.

Pasted text (`withoutPastes`): a `<pasted_content>` block is part of the person's message and not something they typed. It is removed wherever typed words are what counts: capture, a complaint, an agreement, quote checks, the exception tool. Pasted text can hold lines that look like the end of its own block, of another block or like the start of a new one, so a block ends at its closing tag only when its id opens once and closes once in the whole text. Otherwise everything from its opening tag to the last closing tag of any kind counts as pasted. A closing tag still left over takes everything in front of it with it. Where the text has no closing tag at all, or no opening one, a tag on a line of its own is a block cut short and the pasted side of it goes; a tag inside a line is a word. Capture removes pastes before it removes code fences, so a fence line inside a paste cannot open the block.

The scans are linear in the length of the text: a closing tag holds no `<`, so a fragment that never closes fails at the next tag instead of at the end of the text; closing tags of dropped blocks are looked for in one pass however many blocks there were; and a tag name longer than 64 characters is not a block.

The journal rule (`personMessage`): an entry is skipped when `origin.kind` is present and not `human`, or when `isCompactSummary`, `isMeta`, `isSidechain` or `promptSource: "system"` is set. A missing field says nothing. Otherwise each text block goes through the text rule on its own, since a block boundary is the harness's and cannot be forged from inside a text; a block that carries somebody else's message makes the whole entry theirs. A message typed while Claude was working is journaled only as an `attachment` of type `queued_command`; it is the person's when its `origin.kind` is `human` (reports and other sessions' messages use the same form with another origin). A message that is only a paste or only an image is still a message of the person's, with no typed words. A slash command the person typed is journaled as three tags (`<command-name>/x</command-name>`, `<command-message>`, `<command-args>`) with no flag; it is their message `/x args`. One Claude ran itself is marked `isMeta`. The journal is read backwards in pieces of 1.5 MB, no further than needed and at most 24 MB.

Callers:

- `userPrompt`: a message with none of the person's words returns before any state is read. No reconcile, no putting leftover records in force, no reset of the turn's exception, captured ids, accepted proposal or reminders; only a counter in `metrics.json`. A complaint and an agreement are read from the typed words, without pastes.
- `recentUserTexts`: the typed words of the person's 12 latest messages, for quote verification (`verifyFromUser`). A quote found in one of them nearly word for word is proof. A quote that is in none is forgiven only a slip: 0.8 of its words in one message. With no quote, 0.6 of the statement's words in one message will do. In both cases the message must agree with the claim on yes and no (`negates`), and a question says nothing.
- `latestPersonWords`: the typed words of the person's latest message, `''` when that message is only a paste or an image. Used for the `exception` tool and for a changed check.
- `lastAssistantText`: what Claude put to the person before a starting point. With `beforeQuote` the starting point is the newest message of theirs with a sentence that begins with the quote ("no, do not go ahead" is no "go ahead"): a "yes" answers what was said right before it. When Claude's last text there proposes nothing and a report or a summary stands before it, the last text before that message is looked at, and so on back, never past the person's previous message.

### The person's request

A message of the person's opens a request (`requestOpen` in the session file). `Stop` ends it when it lets the turn end: the exception state, the flags set from the message and the accepted proposal are cleared. A turn started afterwards by a report runs with none of it, and `grantException` refuses while no request is open, so the person's earlier words cannot be drawn on again. A refused call changes nothing in the session: everything is checked before anything is assigned.

At `Stop` the session file also remembers the person's latest message so far (`closedOn`, a hash). For the `exception` tool a newer message of theirs is a request of its own, even if no prompt hook ran for it (a message typed while Claude was working), and that very message is over, even if the prompt hook has since opened a request for a prompt nobody typed. A session taken up again under a new id starts from the same point: what its journal already holds is over.

### A rule of the user's

A rule in force with authority `explicit` or `written` is the user's to change. What follows is decided in `postTool` after the `remember` or `policy` tool, where the journal can be read. What a check names and whether it checks less is judged in `src/cognition/predicates.mjs`, without a model and without looking at what the words mean:

- A restatement that cannot be traced to a message the person typed leaves the record exactly as it was. Their earlier words are no proof here: a report about a rule repeats what they once said about it. So the quote has to be in a message of theirs and be more than what the rule already rests on, or their latest message has to say it. The Librarian takes nothing that decides enforcement (`enforce`, a block request, `expires`) from an unchecked claim, and counts no violation for one. The hook applies those parts only when the quote itself is found in a message of theirs.
- A new predicate (`remember {id, enforce}`, `policy`) is applied only when two things hold (`objection`). Everything it adds is named in the rule's own words or in the typed words of the person's latest message (`unnamedTargets`). A path is named by its last literal segment (with or without the extension) or by the end of the path as they wrote it, and "never edit config/prices.json" does not name `config/**`. A pattern such as `*.lock` is named by itself or by the extension. A command is named by a word of the part the check matches on, other than the program in front of it (`git commit` by "commit", not by "git"). A text is named by one of its words, filler words aside. And the rule still checks everything it checks now (`keepsChecks`): the same kind, the same or a wider mode, every path, command or text that was there or a wider one that covers it. Whether a pattern covers another is asked of the matcher that enforces the rule, on sample paths and commands (`config/prices.json/**` does not match the file `config/prices.json`). The same holds for a record the prompt hook wrote down in this turn and gave a check from the person's words. Otherwise neither the predicate nor a block request of the same call is applied, and the note says so. `policyOp` holds such a change back whoever calls it; the hook calls it again with `userNamed` once the person's latest message names the target.
- `remember {id}` does not reword a rule of theirs. The wording a rule was recorded with is what its quote proves; a new one would also decide what the next check may name. Within the turn the prompt hook wrote the rule down, Claude may still put it in its own words, as long as they say the same: with the sentence as the quote, or in words `says` accepts. A quote of a piece of the sentence keeps the wording. The type stays within its family, a scope is only added to (and one that is empty, which means the whole project, only when the rule's own words name the folder), `by` and `decidedOn` are filled in but not replaced.
- A correction (`supersedes`) is a new rule even when nearly all its words are those of the old one, so it is not merged into it. It needs words that are news: with only what the old rule rests on, or what they said before it, the new record stays an inference and the old rule comes back. Which came first is read from the order of their messages in the journal; a "yes, do that" reads like any other, so a rule that rests on one counts from the oldest such yes typed before it was recorded, and a yes with more behind it is looked for as it was verified, not as bare text. The same is asked when the new sentence lands on an inference that is already on record. An inference completed by id ends no rule of theirs at once: `postTool` looks for the words first. A first call that could not be traced is set aside as a candidate with what it gave (`source.unproven`); when the next one quotes the right sentence, it takes the old rule's place.
- A corrected rule goes on blocking where the one it replaces did, unless the call says `block: false`: when its check is a part of the old one (the person narrowed the rule), or covers all of the old one and adds only what their words name and rule out (`addsOnlyBans`: "never run `a`, use `b`" names both and forbids one). When the call gives no check, the one the person's own sentence yields is taken. Otherwise it only reminds, and when it still says the same as the old rule the note tells Claude to ask the person. `policy {block:true}` on a rule with nothing to check changes nothing and says what is missing.
- A record Claude only inferred can become the user's when they say it (`takeOver`). The record then says what they said: statement, type, reason, end and scope come from their words, a reason of Claude's goes into the history. A check or a block request Claude had put on it comes along only if their words name it. A `remember` call that lands on an inference changes nothing about it until `postTool` has traced the call to the person (`adoptClaim`). The prompt hook writes their sentence down even when such an inference already says it.

### Words against words

`verifyFromUser` accepts a claim on one of three grounds: the quote is in a message of theirs nearly word for word; it is there with a slip (0.8 of its words); or, with no quote, 0.6 of the statement's words are in one message. The first is refused when the quote leaves out the "no" its clause stands behind (`leavesOutNo`): in front of it, at the head of the list it is cut from, or behind it when that "no" is said about the quoted words ("direct pushes to main | aren't allowed", but not "store prices in cents | so we don't get rounding errors"). For the other two `says` compares clause by clause. Each clause of the user's text is asked for, ruled out, a statement of how things are, a reason or condition, or open (it follows a "no" and nothing says whether that still counts). "Use pnpm, not npm" and "prefer pnpm over npm" ask for one and rule out the other; a place named after it ("in this repo") belongs to both. A list keeps the "no" it began with ("never edit, move or delete files"). A claim is refused when something it asks for is only ruled out there, when most of what it rules out is asked for there, when a path, a file, a number or a version in it is not in the text, or when one of its words stands where the user said another ("canary" for "staging"). It knows word lists, not meaning; the README lists the languages.

A yes is no yes when it is taken back in the same breath (`takesBack`): by a clause that limits it ("but only here", "not now"), refuses ("don't", "I'd rather not"), allows it once ("just this once", "for this PR") or drops it ("never mind"), or by one that says the opposite of the proposed rule (`turnsDown`: "ok, don't squash them"). Each is matched as a whole clause, because a "no" about something else takes nothing back: "yes, don't ask me again".

### A crowded command

A command is read by the hook's own small shell parser (`src/core/shell.mjs`): quotes, variables, `cd`, redirections, a backslash at the end of a line that carries the command on, with Windows line ends too. The text of a here-document stands below its command and is read on its own, commands in it included, so a quote or a bracket in the text opens nothing in the command after it. A long command is read once for all rules. One that names more than 1500 places is refused as too large while a path is blocked. The text of a here-document is left out of that count in one case only (`withoutHeredocs`): the standard output of the `cat` it is fed to goes into a file, with no substitution on the line and no command inside the text. A pipe or a group around that `cat` gets nothing of it; errors sent to a file (`2>`) do not count. Any other text may be run by the program it is fed to, so it is read.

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
