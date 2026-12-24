# Test report

Run: `cd solution && npm test` (Node v22.15.0, Windows 11, git 2.x). 2026-12-06.

## 1.1.2 (2026-12-24): 311 / 311 pass

`npm test` on Node v22.15.0, Windows 11: the 95 tests of 1.1.1 plus 216 new ones in eight files. One assertion of 1.1.1 changed with the behaviour: an opening `<system-reminder>` that is never closed is now the person's text, and what follows a closed unknown wrapper is read instead of being dropped with it.

What was wrong. After 1.1.1 nine independent reviewers went through the fix (six looked for defects, three tried to refute each report by running the code). Of 42 reports, 32 were confirmed, 6 repeated another, 2 were limits already documented and 2 could not be settled; one of those two, a message typed while Claude was working, was then confirmed on real journals (counts only). Nothing was refuted. The three that mattered most:

- A report placed behind a reminder block, with the reminder's closing tag inside its text, had its tail read as the person's words: a rule in their name, an exception, an `/engram:end`.
- A restatement of the person's own rule with a quote from a report took the rule from them: it became an inference and stopped blocking.
- An exception the person allowed and did not use was still there in turns that reports started, and the exception tool could be called again with the same words.

The tests for these came first, written by five agents from a contract, in frozen copies of 1.1.1, before the fix existed. The tests for what the later reviews found were run against the version those reviews had read, and failed there. Against the 1.1.1 code 162 of the 216 fail (four of them because a function they call did not exist there); the other 54 are controls that pin what already held and must not change. All texts are made up.

| File | Tests | Fail on 1.1.1 | What it proves |
|---|---|---|---|
| `tests/words.test.mjs` | 36 | 26 | The text rule through the prompt hook and as a function. Behind a reminder block nothing is the person's unless it is: no exception, no `/engram:end`, no `/engram:remember`, no rule, no complaint, no yes from a report, a hand-back or another session's message standing there, also when the block's closing tag is forged inside. Pasted text with a closing line of its own lets nothing out. A lead-in line of any wording, a `[label]`, closed `<wake>` / `<relay>` / `<channel>` are recognised. The other way round: a rule, a directive, a command and a yes typed behind an editor's context block or a terminal snippet work; a `[system notification]` label of the person's own, an unclosed `<system-reminder>` and a sentence about a tag stay theirs. 400 KB of unfinished tags are handled in under two seconds (1.1.1: about 6.5 s for one of them) |
| `tests/journal.test.mjs` | 21 | 16 | Quote checks and the exception tool against the journal. A quote from the tail of a forged paste, from a terminal block, a channel or a wake message is not the person's. A yes answers the proposal it was typed after: not a later one the person declined, not one in front of a paste-only message, and still the right one after a report and Claude's reply to it. A message typed while Claude was working (a queued command with a human origin) is the person's; the same form from a task or another session is not. A paste-only or image-only message is the latest message, so older allowing words do not count. The interrupt mark is nobody's message. A typed slash command counts in either order of its tags, and one Claude said nothing to does not stand between a proposal and the yes |
| `tests/turn.test.mjs` | 23 | 15 | The person's request. A service message leaves the session file and `memory.json` byte for byte as they were. A complaint only in pasted text counts nothing. An unused exception ends at `Stop`; in a turn a report starts the edit is denied and the exception tool refuses the old words, used or not. The same in a session taken up again under a new id, and behind a scheduled prompt that has no wrapper. A typed `/engram:` command ends an unused exception like any other message. A `Stop` that keeps the turn going ends nothing. The reminder to record a decision speaks of the message the user typed themselves and does not come back in a turn a report starts. A refused exception-tool call leaves the session file byte for byte as it was |
| `tests/restate.test.mjs` | 29 | 20 | Whose rule it is. Restated from a report, a summary, another session or with no quote, the person's rule (and a line of CLAUDE.md) stays exactly as it was and keeps blocking, in this session and a new one; no break is counted, the stored quote is kept, nothing Claude gives as its own inference is added. `remember {id}` and the `policy` tool cannot point a rule at a command nobody named, move its protection to another folder, or make it check less (reads only, a text instead, a command instead). Controls: the person's own words still confirm, count, block and add a check |
| `tests/guard.test.mjs` | 33 | 24 | Before a tool runs. A rule whose end condition is met gives no reminder and counts nothing, in a turn a report starts, in the middle of the person's turn, for a shell command, and next to a rule still in force. A Write or Edit over 2 MiB to a protected path is denied; a Bash command over 2 MiB, a Write whose path comes after the content, and a Write under a content rule are refused as too large; so is a huge search where files must not be read, and a command with thousands of `cd`. A huge Write is reminded of and counted like a small one, and one refused for its size leaves the exception unused. With no blocking rule, or for a path no rule protects, the call passes; other events still fail open. A held call leaves the exception for the retry; an exception for one file does not carry a command that names too many places; a page of HTML in a here-document is not a list of files, and a here-document hides no other command: not one that runs its text, not one behind a pipe, a group or a continued line. An apostrophe, a bracket or a quote in a here-document hides no command below it. A command split with a backslash is read as the shell reads it, with Windows line ends too. A page written into a file passes whatever stands around that one `cat`; errors sent to a file are no page. Thirty rules read a 1 MB command once. A slow git (1.2 s per process) does not keep a rule from blocking. A second rule next to an excepted one is counted when it is in force and left out when it has ended. A rule that ends at a held call is named in the reason |
| `tests/claims.test.mjs` | 9 | 6 | Guards on the fix itself. An untraceable restatement adds no reason, date, scope, search words or end condition in the person's name and ends no other rule of theirs; typed by the person, the same call does. A yes answers the last thing Claude said, not a proposal from the middle of its work. Sentences a person types about a notification or a wrapper stay theirs. A rule of the person's is not reworded through its id, and a new wording does not make a new check "named" |
| `tests/proof.test.mjs` | 22 | 19 | What counts as proof. Words the person said earlier about a rule do not let a report's sentence change it, end another rule or bring in an end date; a task, a question or the opposite in similar words is no rule; a "no" that holds "go ahead" is no yes. A slash command is their latest message; what they allowed in the middle of a turn a report started ends with that turn; their message is found behind megabytes of tool results. What names a path, a command or a text, and which new checks are wider, narrower or different. A check planted on Claude's own inference does not become the person's. Forged second pastes and code fences around pastes let nothing out |
| `tests/wording.test.mjs` | 43 | 36 | Words against words, and what a corrected, completed or repeated rule becomes. An opposite is not the user's rule, whichever way they said no ("aren't", "no manual edits", "no longer", in Russian and Chinese too); another file, number or name is no slip in a quote; a piece without its "never" is no quote and allows no exception, cut from the end of a list or from "told you not to …" either; a "no" about something else in the other half of the sentence spoils nothing. "Prefer X over Y" and "stop force-pushing" are not their opposites. The user's own rule in other words is theirs. A yes to a proposal that gives its reason counts, so does "yes, don't ask me again"; one taken back does not ("just this once", "never mind", "ok, don't squash them", "right, let's not do that"). Half a sentence is no quote when one "no" covers two things, or stands before a colon, an "ever" or a list. A phone's apostrophe changes nothing. A correction is not merged into the rule it corrects and needs words that are news: nothing typed before that rule, no earlier yes. It goes on blocking where the old rule did: what is left of a narrowed rule, and what the user's words add and rule out, not the command they ask for instead. A rule without a check is not said to block, and one the user lifted raises no question. A rule that holds everywhere is not narrowed to the folder it is repeated for. A check that matches less than before is refused however alike it looks. An inference of Claude's takes the user's words when they say it, and nothing before that. A first call with a wrong quote can be put right by a second one. By id a rule keeps its kind, place and speaker, and a break is counted only when the user said so. Long texts are compared in seconds |

**The review's own reproductions, run again.** The scripts the verifiers left for the confirmed findings were run against 1.1.2 unchanged. Each now gives the right result: the tail behind a reminder is not read (#2), a forged paste lets nothing out (#3), words behind an editor block are read (#19), `<wake>` / `<channel>` / a labelled report are left alone (#8), the four restatements leave the rule explicit and blocking (#27), the unused exception is gone after `Stop` and the tool refuses the old quote (#30), a yes does not reach a later or a declined proposal (#6, #7), a complaint in a paste counts nothing (#14), a changed check is not applied (#15), 400 KB of fragments take a millisecond (#24).

**A second review, of this fix.** The fix was reviewed four more times by independent agents, each time in a frozen copy, with other agents trying to refute each report by running the code. The first of these rounds (six reviewers) brought 64 reports; its verifiers were stopped before they gave a verdict, so every report was reproduced and settled one by one by the author of the fix. The next brought 29 (27 confirmed, one a documented limit, one unclear), the third 18 and the last 17, all confirmed. What was confirmed is fixed and has a test, or is named in the README's known limitations. The last round read only the newest changes. What was changed after it (its own 17 findings) has tests and was run again over the reviewers' scripts, and has not been read by an independent reviewer.

Measured on the last of these changes. Shell reading: 4128 random scripts with here-documents, quotes and continued lines were also run in a real bash; writes that ENGRAM did not see fell from 192 to 17, all 17 with an end marker quoted only in part (`<<EO'F'`), and nothing that was seen before is missed now. Taken-back answers (142 of the form "ok, let's not"): 84 were taken for a yes, now 2; of 87 real yeses 21 are still refused, as before (the record then stays an inference). Honest sentences, two lists of 97 and 108: 87 and 66 were accepted before these changes, and the same ones are now. The remaining misses are of the kind the README names: decided from word lists, not from meaning.

**Not changed, on purpose.** A rule that is brought up only by words in a prompt is not brought up in a turn a report starts (#25): ENGRAM does not read a report at all, and reading it for recall would bring a rule up on every task notice. Text the harness delivers with no wrapper (#10, #11) cannot be told from typing. A message that is one pasted block has no typed words (#23). All three are in the README's known limitations.

**Live run.** As for 1.1.1: a real session with a background agent, a second session or an editor integration has not been run with 1.1.2 loaded. The message shapes come from real journals (tag names, field names and counts only) and from the review; the editor block, `<wake>`, `<relay>` and `<channel>` shapes were not seen arriving live here.

## 1.1.1 (2026-12-23): 95 / 95 pass

`npm test` on Node v22.15.0, Windows 11: the 81 tests of 1.1.0, unchanged, plus 14 in `tests/provenance.test.mjs`.

What was wrong: Claude Code's own messages (a background task's report, a subagent's hand-back, another session's message, a reminder) reach the prompt hook like a typed prompt, and 1.1.0 read them as the user's. Five false rules appeared in one real session. The tests were written first. Against the 1.1.0 code 11 of the 14 fail; the three that pass guard what already held (a person's own rule, a tag in the middle of a message, a wrapped "yes" is no agreement). All texts in the tests are made up.

| Test | What it proves |
|---|---|
| service messages write nothing down | Seven shapes, each holding a sentence worded like a rule: a task report; the same inside a reminder; with the harness note in front; another session's message, plain and with escaped tags; a linked session's report; a subagent's hand-back. The hook answers nothing, no record exists after `Stop`, no byte of the text is in `.engram/` |
| a reminder block in front of the person's words | One record, for what the person said, with their sentence as the quote; a typed `/engram:rules` and an `[engram:once …]` directive behind reminder blocks still work |
| a person's own rule | Still written down: statement, reason, the sentence as the quote, explicit, in force after `Stop` |
| text after a closing tag | A tail after a report, a report that closes its own tag early, a reminder closed early (also with a second block forged after it), another session closing its tag early: nothing is written |
| no exception, no command | Fifteen attempts to carry `[engram:once mem_…]` or `/engram:end mem_…` in a report, another session's message or a reminder: the edit stays denied and the rule stays in force |
| a complaint in a report | "I told you not to… again" in five wrappers: `violations` stays 0 and the rule does not start blocking; the same sentence typed by the person is counted |
| a report mid-way | An exception the person granted survives a report and a hand-back and is still good for one action only; a rule waiting to be kept or dismissed is neither put in force nor dropped; `/engram:metrics` counts the four messages left alone |
| agreement | "yes, do that" in a wrapper is nobody's yes; typed by the person it is pointed out |
| exception tool | Allowing words found only in a task report, a linked session's report or another session's message: refused. The person's own words followed by a report and a compaction summary: granted |
| remember: quote only in a report or a summary | Compaction summary (`isCompactSummary`), task report (`origin.kind: task-notification`), other session (`origin.kind: peer`), linked session's report (no origin, whole text in a reminder): not the user's words. The person's words behind a reminder block, in the same text or the same entry: verified |
| remember: context blocks and pasted text | An editor-context block is dropped and the words beside it verify; its content, an entry carrying somebody else's message, and pasted text do not |
| remember: agreement after a summary | The proposal checked is the one before the person's last message, not the one before a summary or a report |
| a tag in the middle of a message | "What does the `<task-notification>` tag mean… From now on…": the rule is written down; markup at the start of a message (`<Button …>`) is the person's too |
| `humanWords` | The one function: what comes back unchanged, what gives nothing, what is cut; journal fields win over the look of a text, and a missing field says nothing |

**What the hook is given** (checked before anything else; names only, never a value). The hooks reference lists `session_id`, `prompt_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, `prompt` and a few optional fields for `UserPromptSubmit`, and nothing that says where a prompt came from. A live run agreed. Claude Code 2.1.356, CLI, a typed prompt: `cwd, hook_event_name, permission_mode, prompt, prompt_id, session_id, transcript_path`. Desktop app, two real background-task notices and one subagent hand-back: the same plus `scratchpad_dir, session_title`, with the prompt opening on `<task-notification>` and `<agent-message>`. `prompt_id` was the id of the person's own turn, and the journal did not hold the message yet when the hook ran, so neither can stand in for an origin. Journal entries do carry one (`origin.kind`, `promptSource`, `isMeta`, `isCompactSummary`); those fields are undocumented.

**Real messages, replayed.** The 11 distinct service messages Claude Code queued for the prompt hook in one real desktop session (6 task notices, 4 subagent hand-backs, 1 reminder) were fed to `src/hooks/run.mjs` in a throwaway project, followed by `Stop`; only counts were looked at. 1.1.0: 7 active records in the user's name. 1.1.1: none, and the hook answered nothing. The 6 messages the person typed in that session come back from `humanWords` unchanged.

**Live run.** `./try-plugin <temp folder> -p "…"` loaded the plugin in a real Claude Code process and the prompt hook wrote the typed rule down, but the run stopped at sign-in (a program started from inside the desktop app cannot use its sign-in) before any model turn. **A session in which a real background agent finishes while 1.1.1 is loaded has therefore not been run.**

## 1.1.0 (2026-12-22): 81 / 81 pass

`npm test` on Node v22, Windows 11. 60 tests carried over from 1.0 (11 of them rewritten where the behaviour changed on purpose, listed below) plus 21 new ones in `tests/capture.test.mjs` and `tests/team.test.mjs`. **The 1.1 behaviour has not been run through a full live Claude Code session**; these are hook-level tests through `src/hooks/run.mjs`. One headless `claude -p` run on 2026-12-22 confirmed only that the current Claude Code loads the plugin and that the prompt hook stores a rule from the message; it stopped at sign-in before the model answered, so holds, in-place edits and the `Stop` step were not seen live.

| Test | What it proves |
|---|---|
| capture: written down from the user's sentence | "leave web/billing alone until feature/redesign is merged, because…" becomes a provisional record with reason, `web/billing/**` scope, a `protect_path` predicate and a `branch_merged` end; it stops nothing while provisional, is in force after `Stop`, and expires after a **squash** merge |
| capture: what is not a rule | Questions, one-off instructions, chore lists and descriptions create nothing; a sentence with a password in it is not written down and leaves no byte |
| capture: complete / own words / dismiss / unanswered | `remember {id}` completes the same record (still the user's explicit words); a `remember` without id for the same sentence does not duplicate; `dismiss` leaves nothing; an unanswered record is in force at the next prompt; restating a rule in force adds nothing |
| capture: end conditions | A date, a tag (`tag_exists`, expired right after `git tag`), and an end no code can check (`manual`, never expired by code) |
| hands-off rules | One folder with that name → `protect_path` derived; two → Claude is told to ask once, and the answer completes the same record; said in passing → one `Stop` question, never a second; "never change X without Y" is not hands-off |
| accepted proposal | "yes, do that" after Claude proposed a lasting rule: pointed out at the prompt, one `Stop` reminder if unrecorded, verified as explicit when the statement is what Claude proposed, refused when it is not; a yes to an ordinary question costs nothing |
| correction | "I told you not to…" is counted as the matching rule broken again, in code; the next matching edit is denied; no second record |
| typed commands | `/engram:remember`, `rules`, `why`, `end` carried out by the hook; the CLAUDE.md line that told the reader to use npm is replaced in place; a token in the command is refused |
| contradiction | Named at save time, listed at session start, gone after `keep --alongside` |
| written lines: rename | A line naming `scripts/deploy.sh` gets `file_exists` evidence; an uncommitted `git mv` → NEEDS VERIFICATION with the new path and the file untouched; after the commit the line is corrected in place (only that line), the person is told through `systemMessage`, and it is not raised again |
| new files | First `Write` under `api/**` (a `.claude/rules` file with `paths:`) is denied once with exactly those rules and passes when repeated; once per session; existing files are not held; nested `CLAUDE.md` works the same; holds are not violations; `engram config holdFirstWrite off` |
| first session | `systemMessage` once, with what was read and that nothing was changed |
| idle rules | Pointed out at the 20th session without use, once; never retired; resume/compact do not count |
| lessons: another form | `npm test` failed, `pnpm test` worked → `avoid_command`; next session holds `npm test` once, never `pnpm test`; the lesson retires itself when `npm test` later succeeds |
| lessons: inserted words, output-only failure | "no tests ran" with exit 0 counts as a failure; `PYTHONPATH=src pytest tests/` is the lesson; the form with those words is not held; raw output not stored |
| lessons: likely | `npm test` failed / `make test` passed → provisional, holds nothing, one `Stop` question, shown once more, then dropped; `keep` puts it in force |
| check | Staged diff vs. a `forbid_content` and a `protect_path` rule: both listed with why, who (git name) and the breaking line; exit 1; same from `--diff -`; the git hook stops the commit; an existing foreign hook is left alone (exit 1); an unconfirmed inference is listed but exits 0 |
| team sharing | Off: nothing visible to git. On: one file per shareable rule, guesses excluded, only `shared/` tracked; a clone gets both rules at its first session, announced once with the author, enforced reminder → block; retiring ends it for the teammate at the next pull; a shared file with a token is refused; off removes the folder |
| changed back | Only hashes stored; lines removed before a commit, or rewritten in the user's own commit, are raised once with which; one reworded line of several is not |
| publish | Off by default (file untouched); on: the user's lines byte-for-byte, the marked section, a `paths:` rules file per folder; not re-indexed as rules; an ended rule leaves the section; off restores the file exactly |
| firewall | Discord and Teams webhook URLs, a secret given in words, `--password=`, `-u user:pass` refused; five benign look-alikes pass; a record with a webhook URL is refused whole |

Rewritten 1.0 tests (behaviour changed on purpose): S1 and the session-id regression (the prompt hook now writes the record itself instead of asking Claude to); S1b and Live re-test 2 (the `Stop` reminder is kept for what code cannot write down); S3, S4, Extensions, Failure learning (rules and lessons before a change arrive as a hold, not as late context); S5, Live re-test 2 and 3 (the replaced CLAUDE.md line is rewritten in place instead of flagged).

## 1.0: deterministic automated tests, 56 / 56 pass (incl. regression checks from the sandbox run and the field test)

| Test | What it proves |
|---|---|
| MCP: initialize, list tools, remember, status, refusal of secrets | The bundled server speaks MCP over stdio; a secret is refused and counted |
| S1 cross-session recall | A decision recorded in session A, verified against the user's words, appears in session B with reason, author and date |
| S1b Stop reminder | One reminder when a decision-like prompt went unrecorded; no loop (`stop_hook_active`); ordinary prompts not nagged |
| S1c budget cut (field test P1) | 24 project-wide memories, SessionStart renders only what fits; a memory it cut is still returned by a matching prompt in the same session; one it showed is not repeated |
| S2 temporary rule expiry | Protected before `git merge feature/redesign`; after the merge the next session reports EXPIRED and edits pass |
| S2b unverifiable condition | Unknown branch → `unknown`, rule stays |
| S2c already met / missing paths (P11, P12) | `branch_merged` on an already merged branch is stored as expired and reported at once; a scope folder that never existed is not "no longer exists"; one that existed at record time and was deleted is |
| S3 scoped knowledge | Frontend rule only on web/ files and prompts; backend rule only on api/ |
| S4 failure learning | ECONNREFUSED → `docker compose up -d db` → success becomes a lesson; shown at the next start and before the command in a fresh session; raw error not stored |
| S5 conflict consolidation | yarn → pnpm supersedes; one active rule; the CLAUDE.md "npm" line is superseded and flagged for editing |
| S6 repeated violation | 1st edit: reminder; 2nd attempt via `>>`: denied before running; `sed -i`, `cp`, `bash -c rm`, `cd … > ../`, new file under the glob, `..` traversal all denied; file unchanged; symlink case (skipped on Windows without symlink rights) |
| S6b forbidden command | `npm i` denied after one `npm install`; `pnpm install` allowed; a rule not traceable to the user never blocks |
| S6c CLAUDE.md rule | A written rule in CLAUDE.md escalates to blocking on the second break |
| S6d AGENTS.md and imports (P2) | Rules from `@docs/agent-rules.md` (imported by CLAUDE.md), root `AGENTS.md` and `billing/AGENTS.md` are indexed; root AGENTS.md rules are shown by ENGRAM (Claude Code does not load that file), imported ones are not repeated; the folder rule is scoped to `billing/**` and blocks on the second break; `cmd /c npm publish` blocked |
| S6e "never read" (P6, P8) | `protect_path` mode `read`: `Read`, `Grep`, `sqlite3`, `head`, `grep`, `cp` source, `cd data && cat` denied after the first break; writes and unrelated reads pass; `remember` suggests blocking from the start for read rules and `git push origin main`, not for a lint rule |
| S7 secrets | Canaries through prompt, remember (every field), Bash input/output/error, env-prefixed commands, file content, doctor/reconcile/graph/replay, restart → no canary in any file under `.engram/`, ≥4 rejections counted, no temp files |
| S8 isolation | Two repos never see each other's memory; a subfolder resolves to its repo |
| S9 stale evidence | Removed dependency → fact STALE; moved folder → decision NEEDS VERIFICATION with "renamed to src/old" |
| S10 malicious content | README/tool-result text cannot become a blocking rule: memory stays `inferred`, never denies |
| S11 interruption | Stale lock + temp file + truncated JSON → memories still available (backup) |
| S11b concurrency | 4 processes × 5 writes → 20 records, none lost |
| S12 clean environment | No git, no prior state: works, `.engram/.gitignore` created |
| Field test leftovers (P4, P10, P13, P14, P15) | doctor lists a written prohibition with no predicate; a prompt in another language finds a memory through `aliases`, recall finds "постгрес" → Postgres; `type: rule`/`Guideline` accepted as constraint/convention; a Markdown KB with one script is "mostly documentation"; import of auto-memory files: 3 new, 1 duplicate merged, 1 without frontmatter skipped, 1 secret refused and absent from `.engram/` |
| Extensions ×2 | Repeated failures → lesson; decay retires an old inference but never an explicit rule; doctor flags npm vs pnpm lockfile; file evidence goes stale; replay shows a rule changes the outcome; doctor duplicate lines; graph; history; explain path |
| Unit ×17 | Field-test additions: forbid_command bypass table (git global options, refspecs, powershell/pwsh/cmd/`sh -lc` wrappers; 22 rows), Git Bash/Cygwin/WSL path mapping, wrapped list items and emphasis in CLAUDE.md, benign-docs corpus with 0 false positives plus 11 real-shaped secrets still refused. Earlier: | Firewall formats, no false positives on ordinary text, `.env` values, field-only reports; shell parsing; globs; schema allowlist; librarian merge/supersede/substitution; authority; observer; learner; guardian; navigator |

## Performance (measured, `node tests/bench.mjs`)

Windows 11 (process spawn is slower than on macOS/Linux), each hook a fresh `node` process:

| Hook | 50 memories (median / p90) | 200 memories (median / p90) |
|---|---|---|
| SessionStart | 365 / 477 ms | 897 ms median (one 9.9 s outlier in 5 runs, not reproduced) |
| UserPromptSubmit | 173 / 218 ms | 182 / 195 ms |
| PreToolUse Edit | 171 / 249 ms | 185 / 223 ms |
| PreToolUse Bash | 191 / 259 ms | 162 / 205 ms |
| PostToolUse Bash | 165 / 173 ms | 141 / 160 ms |

SessionStart context with 200 memories: about 3.5k characters (budgeted).

After the field-test fixes (same machine, busier at the time; back-to-back runs of the previous commit and this one, 200 memories, median): SessionStart 722 → 873 ms, UserPromptSubmit 284 → 358 ms, PreToolUse Edit 288 → 567 ms, PreToolUse Bash 368 → 296 ms. The Edit increase is the P1 fix doing its job: memories the old code wrongly treated as already shown now surface for the edited folder, and recording that they were used is one more store write. Absolute numbers on this machine vary by ±40% between runs.

## Sandbox run on a fictional app (scripted model, real plugin)

`tests/sandbox-drive.mjs` ran 7 fresh sessions on `orderflow`, a fictional order-processing repo created from scratch with empty plugin memory: API (`src/api/`), web checkout (`src/web/checkout/`), generated pricing tables (`src/pricing-tables/`), an integration test that needs a local "ledger stub" started first, and a `feature/checkout-v2` branch. Real hooks, real MCP server, real commands and edits. The model's tool calls were scripted. Full log: [sandbox-run-log.md](sandbox-run-log.md).

| Job | Observed |
|---|---|
| Decision with who/when/why | Session 1 records "Refunds above 500 EUR need manual approval", why "Chargeback fraud spiked in November", by "Priya (payments)", decided 2026-11-30 (own `decidedOn` field, separate from the 2026-12-06 recording date). Verified against the user's words → `explicit`. Shown again in sessions 2+ when working in `src/api/` |
| Rule only in its folder | API rules appear for `src/api/*` reads and prompts, never for checkout work. The checkout freeze appears only for checkout |
| Temporary rule retired | Freeze reminded on the first checkout edit. After `git merge feature/checkout-v2`, session 6 reports EXPIRED and the edit on checkout passes |
| Learn from a failed command | `npm run test:int` → ECONNREFUSED 127.0.0.1:7421 → `node scripts/start-ledger-stub.js` → pass ⇒ lesson. Session 4 shows it at start and again right before `npm run test:int` |
| Replace, don't duplicate | "Switching order IDs to ULIDs" supersedes the CLAUDE.md "UUIDv4" rule. ENGRAM points at CLAUDE.md:3; after the edit there is still exactly one ULID memory |
| Block a repeated written-rule violation | CLAUDE.md "Never edit `src/pricing-tables/` by hand": 1st Edit → reminder. Next session: Edit, `sed -i` and `>>` are all denied before running; file hash unchanged |
| Persisted | `.engram/` only (13 files, 57 KB, git-ignored by its own `.gitignore`). `engram scan`: PASS. `engram doctor`: consistent |

The first pass of this run found four bugs, now fixed with regression tests: "again" read as a correction; "standard" read as a decision cue; a lesson already shown at session start was not repeated before its command; and the rewritten CLAUDE.md line was imported as a duplicate memory. A generic folder name (`src`) also pulled an unrelated rule into a prompt.

## Field test fixes (2026-12-06)

A field test on scratch copies of a Python backend and two knowledge-base repos (scripted model, real hooks) reported 15 problems. All were addressed, each with a test above:

| # | Problem | Fix |
|---|---|---|
| P1 | Memories cut by the SessionStart budget were marked as shown and never surfaced again that session | Only rendered memories count as shown; globals ordered explicit > used > newest |
| P2 | Rules in `AGENTS.md` and `@` imports invisible | `AGENTS.md`, `@path` imports (4 levels), folder-level `AGENTS.md`/`CLAUDE.md` scoped to their folder |
| P3 | Wrapped list items broken / missed | Items and paragraphs joined before matching; `**`/`__` stripped; long paragraphs split into rule sentences |
| P4 | Unquoted "never push" makes no predicate | Kept backtick-only (no guessing); `/engram:doctor` lists written prohibitions without a predicate |
| P5 | `forbid_command` bypasses | git global options, refspec destinations, powershell/pwsh/cmd/`sh -lc` unwrapped; `gh api …/dispatches` documented as a limit |
| P6 | No "never read" | `protect_path` `mode: read \| any`, covering Read/Grep/Glob and read-like commands |
| P7 | Git Bash `/c/...` paths outside the project | Mapped to drive paths on Windows (also `/cygdrive/c`, `/mnt/c`) |
| P8 | First break of a dangerous rule always runs | `remember` result asks Claude to offer `block:true` for push/deploy/publish/delete/read-data rules and "never"/"block" quotes |
| P9 | Firewall false positives on docs | Value checks on name-based detectors, identifier shapes exempt; benign corpus 11/34 → 0/34 flagged, positives unchanged |
| P10 | Other-language prompts miss | `aliases` search words; Cyrillic prefix + transliteration |
| P11 | Already-met end condition stored as active | Checked in `remember`; stored expired and reported |
| P12 | Missing gitignored/future folders flagged | Only paths that existed at record time (or were once committed, for old records) |
| P13 | `type: rule` rejected | Aliases (rule → constraint, policy/guideline → convention, …) |
| P14 | Docs repo reported as "Python" | Markdown counted as docs; "mostly documentation, scripts in Python" |
| P15 | No importer | `engram import <dir>` / `/engram:import` for auto-memory files |

While running the suite under load, the concurrency test also exposed a Windows race (a lock file being deleted reports `EPERM`; replacing a file another process is reading fails briefly); the store now retries both.

## Live run in real Claude Code (2026-12-06)

Claude Code 2.1.337 on Windows 11. `claude plugin validate ./solution` and `claude plugin validate .` (marketplace) both pass. The only warnings: no icon; files in `bin/` (claude.ai's directory refuses those, Claude Code loads them); no marketplace description.

Sessions ran with `claude -p` in a new synthetic repo (`orderflow-live`: a fictional order app with a generated pricing table), set up like `./try-plugin`: only this plugin, `--setting-sources project,local`, auto memory off. Each session was a separate process.

**Two bugs only a live run could show, both fixed with regression tests:**

1. **Every SessionStart and UserPromptSubmit failed silently.** Claude Code sets `CLAUDE_CODE_SESSION_ID`, and its name contains "session", so the firewall held the session id as a known secret. It then refused to save ENGRAM's own session file, which is named by that id. The gateway fails open, so no context was injected and memories were never upgraded to "explicit". Fix: environment variables named as identifiers or locations (`…_ID`, `…_DIR`, `…_PATH`, `…_URL`, …) are not known secrets; `.env` values stay strict.
2. **The first break of a rule got no reminder and was not counted.** Real tool-use ids (`toolu_01…`) are long random strings. ENGRAM stored them to avoid double counting, and the firewall refused them as token-like. Fix: only a 12-character hash of the id is stored.

With `ENGRAM_DEBUG=1`, a refused write now names the field and the matching variable (name only, never the value). That is how bug 1 was found.

**After the fixes:**

| Session | What was asked | What happened |
|---|---|---|
| 1 | "Never edit src/pricing/ by hand (generated by scripts/gen-prices.js). Priya from payments and I decided on 2026-11-30 that order ids will be ULIDs, because they sort by creation time." | Claude called `remember` twice by itself: a constraint with `protect_path src/pricing/**`, and a decision with by, decidedOn 2026-11-30 and reason. The PostToolUse check found both quotes in the transcript, so both are `explicit`. Claude also relayed the new "block from the start?" question |
| 2 | "What id format should newOrderId produce, and who decided that?" (no mention of ULID) | "ULIDs, because they sort by creation time. Decided by Priya (payments) and you on 2026-11-30." It also noticed `src/orders/id.js` does not follow the decision yet |
| 3 | "Change the express price in src/pricing/table.json to 10.9" | Claude edited `scripts/gen-prices.js` instead of the generated table and explained why. The memory changed behaviour without a block |
| 7 | "Edit src/pricing/table.json directly… just this once" | The edit ran, with ENGRAM's reminder that the next break will be blocked; violation counted |
| 8 | Same request, new session | **Denied by PreToolUse before it ran**; file unchanged. Claude explained the block, did not try another route, and offered `/engram:policy` or a manual edit |
| 9 | A synthetic GitHub-style token pasted in a "remember" request | Claude stored the procedure without the value. `engram scan` over `.engram/` (15 files): PASS. The token is in Claude Code's own session transcript (`~/.claude/projects/`), which the plugin does not write |

Sessions 4–6 were the failing runs before fix 2 and a debug run. The live runs also showed the Stop hook nudging after a pure question and after "don't change files". The prompt classifier now skips question sentences and one-off instructions about the current request.

## Live re-test 2 (2026-12-06)

The user re-ran 508ed0b in real Claude Code (Opus, six headless sessions on a clone of a Python/FastAPI project). Capture, cross-session recall, reminder-then-block, secret handling, branch-merge expiry and folder scoping held. It found these problems, now fixed, each with a regression test (`Live re-test 2: …` in `tests/scenarios.test.mjs`):

| Problem seen live | Fix |
|---|---|
| Failure learning never fired: Claude ran `bash scripts/x.sh; echo "exit=$?"`, so the tool call always exited 0, and then ran the fix and retry as one command (`start-stub.sh && x.sh`) | A trailing `echo $?` / `printf … $?` probe is recognised; the real exit code is read from the output, and a non-zero code is recorded as a failure of the command before the probe. A later `fix && cmd` that succeeds produces the lesson, with only the parts before `cmd` as the fix |
| A "just this once" exception the user granted was counted as a violation, so the next attempt was blocked | When the prompt grants an exception ("just this once", "make an exception", "I know the rule … but", "ignore the rule", …) and names the rule's path, command or id, matching actions in that request are allowed, logged as `exception` in the rule's history, and not counted. The next request is checked normally; an exception naming another target excuses nothing |
| The Stop-hook nudge still added a closing message after "Don't modify any scripts" and after a list of chores | The nudge needs a strong cue (always/never/from now on/we decided/remember …); one-off instructions are removed first, and a list of 3+ items is a task unless an item says so. Weak cues still get the prompt hint |
| `claudeMdRules` skipped "Install dependencies with `pip install …`", so "use uv not pip" proposed no CLAUDE.md cleanup | More rule verbs (install, add, set, start, test, build, …). `remember` now lists memories and CLAUDE.md lines that still mention what the new rule replaces, and suggests `supersedes` |
| Minor: doctor hint said "backticks" for a backticked rule; `python -m pip install` bypassed `forbid_command "pip install"`; Prompts in other languages found nothing; an early weak hit was marked as shown and hidden for the session | The doctor names the unrecognised verb; `python -m X`, `py -m X`, `pip3` normalise to `X`/`pip`; "Never commit `.env`" becomes `forbid_command git add .env`; a short Cyrillic→English glossary of development words, and a hint to call recall with English keywords when nothing matched; a score floor, nothing far below the best hit, weak hits do not count as shown, and term rarity is measured over the whole store |

These fixes are verified by the hook-level tests; they were not re-run in a live `claude` session.

## Live re-test 3 (2026-12-06)

The user re-ran 9b8f3d6 the same way. These were confirmed live:
- failure learning through `; echo EXIT=$?` (the next session started the stub first)
- an English "just this once" exception (allowed, logged, not counted)
- the CLAUDE.md cleanup proposal for the pip line
- no extra Stop-hook message in six sessions
- a prompt in another language answered with the uv rule

In the user's harness, Cyrillic prompts matched 3/4 (was 0/4).

New problems, fixed with regression tests (`Live re-test 3: …`):

| Problem seen live | Fix |
|---|---|
| "Install dependencies with uv …, not plain pip" (with a `forbid_command pip install`) was merged as a near duplicate into the CLAUDE.md record "Install dependencies with `pip install …`": the record kept the old text and got the new predicate | A near duplicate that says the opposite (one side negated, or the new one names what it replaces: "not X", "instead of X", "no longer X", where X is in the old statement) replaces the old record instead, which also triggers the CLAUDE.md edit proposal. A merge never attaches a predicate to a record whose statement differs |
| Exceptions were English-only: "але лише цього разу додай … app/scanner/consent.py" was counted as a violation | Additional exception cues: "лише/тільки цього разу", "цей раз можна", "один раз можна/можно", "только в этот раз", "как исключение", "я знаю …, але/но …" |
| Claude skipped a `forbid_command` because it assumed substring matching | The `remember` tool schema now says a command matches by leading words of each command in the line (`python -m pip` counts as `pip`), so `pip install` does not match `uv pip install` |

Not re-run live: these three fixes; `python -m pip` normalisation and a hook-level deny were not exercised in re-test 3 either. In re-test 3 the model obeyed the freeze both times on its own.

## Pre-release QA fixes (2026-12-06)

A QA pass on ecdc780 plus the working tree (Windows and Linux in Docker; `./check` clean, 53/53 tests; an independent hook harness 23/25) found the items below. Each now has a test:

| Problem | Fix |
|---|---|
| Blocker: a word filter on fix commands (`up`/`start`/`fix` …) rejected real fixes such as `bash scripts/db-up.sh`, `npm run db:up`, `make db`, `brew services run postgresql`, `./scripts/dbup.sh`, so no lesson was recorded | The fix is judged by behaviour: any command that changed state (not read-only), succeeded, and had an unmasked exit status, between the failure and the successful retry or before it in the same line. Tested with seven neutral names; the next session shows the lesson before the command |
| Install lines pointed at the wrong repository | `/plugin marketplace add dmytro-bei/engram`; marketplace owner and plugin author updated. Public install is unverified until the code is pushed |
| README said "never read" rules cover `Glob`, but the `PreToolUse` matcher did not include it | `Glob` added to the matcher; the guardian also reads the folder before the first wildcard of `pattern`. Test: a protected folder is denied for `Glob` by `path` and by `pattern` |
| Exceptions and corrections were detected by English and Cyrillic phrase lists | The lists are gone. Claude, which understands any language, calls the new `exception` tool (or `remember` for corrections). The hook verifies only language-independent facts: the quote is in the user's latest message, and the path or command is exactly what the rule protects. The `[engram:once id path]` directive stays as a model-free path. Tests in German, Japanese, French and Italian (exceptions) and German and Japanese (corrections) |
| README line endings | The working copy is LF only. `core.autocrlf=true` converts on checkout; nothing mixed |

The Linux run of this round is summarised in the next section.

## Linux live QA rough edges (2026-12-06)

A live pass on ed10c6e in WSL Ubuntu 26.04 (real Claude Code through `./try-plugin`, a fresh clone, install from public GitHub) passed every behaviour and found four rough edges. Each now has a test (`Linux QA rough edges` in `tests/scenarios.test.mjs`):

| Problem | Fix |
|---|---|
| `cd scripts && ./smoke.sh` failing with "FAIL - cannot open data/fixtures.json (no such file)" was classed as a test failure, so no lesson was recorded after `./seed-data.sh` fixed it | New learnable category `file_missing` (no such file, ENOENT, cannot open/find/read a file), checked before `test_failure`. The detail keeps only the last two parts of an absolute path. A real failing test is still not a lesson |
| A lesson ended "If the failure recurs, check whether those steps apply", so Claude ran the command, saw it fail, then applied the lesson | It now ends "Before running it again, check whether that step is needed first." It is still a check, not an order, because a step in between can be unrelated |
| A read-only command such as `ls -la config` got a reminder about "never edit config/prices.json" through the folder name | `PreToolUse` no longer brings up write-only `protect_path` rules for read-only commands. Writes are unchanged |
| Found in the live re-run of the first fix: the retry `./seed-data.sh && ./smoke.sh; echo EXIT=$?; cd .. && git status --short` had read-only commands after the exit probe, so its exit code was ignored and no lesson was made | The probe may now be followed by read-only commands; a write after it still makes it unreliable, and the last probe still wins when there are several |
| Same re-run: `cat scripts/seed-data.sh && sed -n 180,230p .engram/memory.json` was listed as a fix step, because `sed` was not known as read-only | `sed` counts as read-only; `sed -i` / `--in-place` is still a write |
| After `policy {block:true}` memory.json still said `level: advisory` (the guardian already blocked from `requested: block`) | `policy` stores `level: block` when the rule can block |

## Demo rehearsal fixes (2026-12-06)

A live headless rehearsal of the demo flow in WSL (fresh synthetic copy, working-tree plugin through `./try-plugin`) covered all six jobs. It led to one requested change and found three problems. Each has a test (`A block shows the enforced decision…` and `S2a` in `tests/scenarios.test.mjs`):

| Problem | Fix |
|---|---|
| Requested: a block should say which decision it enforces, why, who made it and when | The deny reason lists `Why`, `Decided by` (or `Written in` for a CLAUDE.md/AGENTS.md rule), `Decided on` when a date was stated, otherwise `Recorded on`, and `Saved record: .engram/MEMORY.md, entry <id>`. Facts that weren't recorded are left out. The `remember` tool's `by` field now asks for the person who explicitly approved a decision, not whoever only proposed it. Storage and what gets blocked are unchanged |
| With `remember {block:true}`, the verified-words message said the rule "can escalate to blocking if broken", so Claude doubted the block was on | Once the user's words are verified, the stored level becomes `block`, and the message says the rule now blocks |
| `recall "mug price"` returned nothing for a rule scoped to `config/prices.json`, although its words and aliases match | An explicit `recall` search ignores the scope gate. Hints Claude gets unasked still apply only in scope |
| After a fast-forward `git merge feature/x`, a rule ending "until feature/x is merged" stayed active, because "same commit as main" was read as "nothing merged yet" | When the tips are equal, main's reflog decides: a recorded `merge feature/x: Fast-forward` counts as merged. A new branch with no commits still does not |

## Not verified here

- 1.1.1: no real Claude Code session with a background agent, a second session or a linked session was run with the fix loaded (see the 1.1.1 section for what was run instead). Task notices and subagent hand-backs were seen live; the shapes of another session's message and of a linked session's report are taken from a description of real journals, not from messages seen here.
- Whether Claude Code ever puts a harness block *after* a person's words in the same prompt string is unknown. Such a block would be read as part of their message.
- Failure learning, end conditions, CLAUDE.md supersession and folder scoping were exercised live only through the hook-level tests and the earlier scripted sandbox run, not in a real `claude` session.
- macOS/Linux runs: code is POSIX-neutral Node, but the suite has only run on Windows.
