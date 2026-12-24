# Requirements traceability

| Requirement (challenge) | Implementation | Automated test | Demo step |
|---|---|---|---|
| Remember a decision made in passing, with who, when, why; bring it back later | `scribe.lastingIn`/`draft` in `userPrompt` (stored in code as a provisional record) → activated in `stop` / completed by `remember {id}` / `dismiss`; agreements: `observer.proposalIn` + `verifyFromUser` against Claude's proposal; `postTool` provenance check; `sessionStart` rendering with reason/author/date | S1, S1b, capture (5 tests), accepted proposal, typed commands, MCP | 1 |
| End a rule when its condition is met | `schema` expiry kinds (`date`, `branch_merged`, `tag_exists`, `file_*`, `dependency_*`, `manual`); `validator.checkExpiry` (`git.branchMerged` incl. squash/cherry-pick, `git.tagExists`); `reconcile` at start, every 2 min, right after `git merge`/`tag`/`rm`/`mv`, and before any deny | S2, S2b, capture (end conditions, squash merge) | 4 |
| Notice an instruction gone stale because the code moved | `validator.checkEvidence` (file, string in file, dependency), dead scope paths, `validator.whereNow` (`git.renamedTo`, `git.movedUncommitted`); `file_exists` evidence for every file a written line names (`namedFiles`); `followRenames` corrects the line after a committed rename | S9, Ext (file evidence), written lines (rename) | 4 |
| Apply a rule only in its folder / task / moment | scope `paths`/`keywords`/`tools`, `navigator.scoreMemory` gate; `preTool` context on reads and a **hold** before the first change (`guardian.holdMessage`), incl. the first write of a new file under a folder `CLAUDE.md` or a `paths:` rules file; `scribe.handsOffTarget` derives the folder or asks once | S3, new files, hands-off rules, unit navigator | 2 |
| Learn from what went wrong | `learner` failure classification (`outputFailure` for exit-0 failures), fix detection (`resolveEpisode`), failed form → working form (`resolveAlternative`, `avoid_command`), likely lessons (provisional); shown at start and held once before the command | S4, lessons (3 tests), Ext (repeated failure), unit learner | 3 |
| Replace an outdated line, no duplicates, files short | `librarian` exact/near-dup merge, subject supersession, explicit `supersedes`, `autoSupersede` ("use X, not Y"), `contradictions`; `applyInstructionEdits` → `instructions.replaceRule` rewrites the replaced line in the same turn; doctor duplicate-line check; generated `MEMORY.md` | S5, Live re-test 2/3, typed commands, contradiction, unit librarian | 4 |
| Block a rule that keeps being broken | `guardian` predicates + `effectiveLevel`; `preTool` deny before execution; violation counting per tool_use_id; deterministic correction (`librarian.ruleMeant`); CLAUDE.md rules indexed as `written`; `check.checkDiff` + git pre-commit hook | S6, S6b, S6c, correction, check, unit guardian | 5 |
| Never keep a secret | `firewall` + single write gate in `store`; known-value comparison; no raw content stored | S7, unit firewall, MCP | 6 |
| Plugin in `solution/`, installable from the marketplace | `.claude-plugin/marketplace.json` → `./solution`; `solution/.claude-plugin/plugin.json` | `./check` (plugin validate needs the `claude` CLI) | — |
| No network calls / documented | none in code; README "Network calls" | code review | — |
| Project isolation | store under project root | S8 | — |
| Interrupted sessions / concurrency | atomic writes, lock, backup | S11, S11b | — |
| Malicious repo content | provenance from user-typed messages only; authority rules | S10 | — |
| Works with no personal setup | no dependencies, no keys, plugin-relative paths | S12 (+ try-plugin, manual) | all |

## Backlog (ordered by score impact) and status

| # | Item | Status |
|---|---|---|
| 1 | Secret firewall + single write gate | done |
| 2 | Hook gateway, store, schema | done |
| 3 | Capture + provenance + recall (job 1) | done |
| 4 | Enforcement (job 6) | done |
| 5 | Scoped retrieval (job 3) | done |
| 6 | Expiry + staleness (job 2) | done |
| 7 | Dedup/supersede + CLAUDE.md conflicts (job 5) | done |
| 8 | Failure learning (job 4) | done |
| 9 | Skills, MCP tools, CLI | done |
| 10 | Extensions (replay, doctor, history, graph, twin, metrics, decay) | done |
| 11 | Live Claude Code behavioural run via `try-plugin` | **done** 2026-12-06: `claude plugin validate` passes; live `claude -p` sessions verified capture, cross-session recall, reminder → block, secret kept out (see test report) |
| 12 | Optional: embeddings for semantic recall | not planned (zero-dependency goal) |
| 13 | Judges' gaps (1.0): script named in CLAUDE.md not followed on rename; replaced line kept loading; "yes, do that" not captured; new file got its rules late; hands-off rule without a path | done 2026-12-22 (1.1.0), each with a hook-level test |
| 14 | Capture in code, typed commands, holds, command-pair lessons, commit check, team sharing, changed-back lines, published views (ideas from the *precedent* entry, written anew) | done 2026-12-22 (1.1.0) |
| 15 | Live Claude Code run of the 1.1 features | **not done** |
| 16 | Only a person's words are the user's: task reports, subagent hand-backs, other sessions' messages, reminders and compaction summaries record nothing and change no turn state | done 2026-12-23 (1.1.1), 13 hook-level tests and one unit test of `humanWords`; a live session with a real background agent: **not done** |
| 17 | The defects an independent review confirmed in 1.1.1 (32 of 42 reports): words behind a reminder block, forged pasted text, editor context in front of typed words, a yes tied to the wrong proposal, a message typed while Claude works, a restatement taking a rule from the user, a changed check nobody named, an exception outliving its request, expired rules still reminding, inputs over 2 MB; and what four further reviews found in the fix itself | done 2026-12-24 (1.1.2), 216 tests in eight files; a live session: **not done** |
