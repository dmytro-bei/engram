# Pre-release QA fixes

**Their words:**

[pasted: pre-release QA report on ecdc780 plus the uncommitted working tree. It lists a failure-learning blocker, the wrong install source, a missing Glob hook matcher, phrase-list exception/correction detection, and line endings, with "done means" criteria. About 50 lines]

**What I did:**

- Reviewed the uncommitted working-tree changes the user had Codex make, then built on them.
- Failure learning: removed the word filter on fix commands. A fix now counts if it changed state, succeeded, and its exit status was not masked. Added tests with seven neutral fix names (db-up.sh, npm run db:up, make db, brew services run postgresql, run-db.sh, dbup.sh, prepare.mjs) and an inline `make db && …` case. Each checks that the next session shows the lesson before the command. Changed the Codex test that expected an "unrelated" step to learn nothing, because the QA report asks for any state-changing step to count. It now checks read-only steps and masked exits instead.
- Install source: README and marketplace now name `dmytro-bei/engram`. I also changed the plugin author in `solution/.claude-plugin/plugin.json` to match.
- Glob: added it to the PreToolUse matcher, made the guardian resolve a Glob pattern to its folder, and added a test.
- Language independence: removed the English and Cyrillic exception phrase lists and the negative-word list. Added an `exception` MCP tool. Claude calls it in any language; a PostToolUse hook checks only that the quote is in the user's latest message and that the path or command is what the rule protects. The `[engram:once]` directive stays. Prompt, deny and warn texts now tell Claude about the tool, and corrections are routed through `remember`. Replaced the phrase-based tests with tool-path tests in German, Japanese, French and Italian, plus correction tests in German and Japanese.
- Line endings: README is LF only (no mixing). There is no root `.gitattributes`; `core.autocrlf=true` handles it.
- My test patches lost backslashes twice; I fixed them with the Edit tool. One test assumption was wrong (the rule blocks after 1 violation), and I fixed the test.
- Tests: 56/56 on Windows, and 56/56 on Linux in the local `node:22-bookworm` image with networking off. `./check`: no FAIL, 1 WARN (uncommitted work-log entries).
- Updated README and the test report. Committed locally as 88bb65d, including the earlier Codex working-tree changes. No push.
- Not done: no live `claude` run of these changes, and no public install test (nothing is pushed).

**Files changed:**

- solution/src/cognition/learner.mjs
- solution/src/cognition/guardian.mjs
- solution/src/cognition/observer.mjs
- solution/src/engine.mjs
- solution/src/mcp/server.mjs
- solution/hooks/hooks.json
- solution/.claude-plugin/plugin.json
- .claude-plugin/marketplace.json
- solution/tests/scenarios.test.mjs
- solution/docs/test-report.md
- README.md

**Where it stands:** Done and committed locally; nothing is pushed. These are not committed:
- the edited retest-2 entry
- three work-log entries, including this one

Me: I ran Codex as an independent QA reviewer, and it also made a few fixes in parallel. Claude Code reviewed and refined those changes before committing them in 88bb65d. The local test suite and ./check passed; this revision was not retested in a live Claude Code session.
