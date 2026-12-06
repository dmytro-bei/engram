# Requirements traceability

| Requirement (challenge) | Implementation | Automated test | Demo step |
|---|---|---|---|
| Remember a decision made in passing, with who, when, why; bring it back later | `observer.classifyPrompt` + `userPrompt` nudge → `remember` MCP tool → `librarian.remember`; `postTool` provenance check (`verifyFromUser`, `settleProvenance`); `stop` reminder; `sessionStart` rendering with reason/author/date | S1, S1b, MCP | 1 |
| End a rule when its condition is met | `schema` expiry kinds; `validator.checkExpiry` (`git.branchMerged` met/not_met/unknown); `reconcile` at start, every 2 min, and before any deny | S2, S2b | 4 |
| Notice an instruction gone stale because the code moved | `validator.checkEvidence` (file, string in file, dependency), dead scope paths, `git.renamedTo`; decisions → `needs_verification`, facts → `stale` | S9, Ext (file evidence) | 4 |
| Apply a rule only in its folder / task / moment | scope `paths`/`keywords`/`tools`, `navigator.scoreMemory` gate; `preTool` context for Read/Edit/Write/Bash; scoped memories not dumped at start | S3, unit navigator | 2 |
| Learn from what went wrong | `learner` failure classification, fix detection, `storeLesson`, command trigger; shown at start and before the command | S4, Ext (repeated failure), unit learner | 3 |
| Replace an outdated line, no duplicates, files short | `librarian` exact/near-dup merge, subject supersession, explicit `supersedes`; CLAUDE.md conflict notes (`claudeMdConflicts`); doctor duplicate-line check; generated `MEMORY.md` | S5, unit librarian, Ext (doctor) | 4 |
| Block a rule that keeps being broken | `guardian` predicates + `effectiveLevel`; `preTool` deny before execution; violation counting per tool_use_id; CLAUDE.md rules indexed as `written` | S6, S6b, S6c, unit guardian | 5 |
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
