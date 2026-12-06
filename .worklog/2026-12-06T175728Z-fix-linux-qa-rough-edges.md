**Their words:**

Fix rough edges first

**What I did:**

- Fixed the four rough edges from the Linux live QA in the plugin, each with a test (`Linux QA rough edges` in `solution/tests/scenarios.test.mjs`):
  - A failure like "FAIL - cannot open data/fixtures.json (no such file)" is now a learnable `file_missing` failure instead of a test failure. Only the last two parts of an absolute path are kept. A real failing test is still not a lesson.
  - Lessons now end "Before running it again, check whether that step is needed first." instead of "If the failure recurs, check whether those steps apply."
  - `PreToolUse` no longer brings up write-only `protect_path` rules for read-only commands (`ls -la config`).
  - `policy {block:true}` now stores `level: block` when the rule can block, matching what the guardian already did.
- My first live re-run in WSL found two more problems, which I also fixed with tests: an `echo EXIT=$?` probe followed by read-only commands (`; cd .. && git status --short`) lost its exit code, so no lesson was made; and `sed -n …` counted as a fix step because `sed` was not known as read-only (`sed -i` is still a write).
- Updated README.md (failure categories, lesson wording, probe rule) and added a section to `solution/docs/test-report.md`.
- Checks: `npm test` 58/58 on Windows and on Linux (a copy of the working tree in WSL); `./check` no FAIL on both (only WARN: uncommitted work-log entries).
- Live in WSL with real Claude Code through `./try-plugin` (working-tree copy, fresh demo repo): the missing-fixtures failure with a `cd` prefix gave a clean lesson naming only `./seed-data.sh`. In a fresh session Claude checked `data/`, ran `./seed-data.sh` first, and the smoke test passed with no failed run. A requested block showed `level: block` right away. The PreToolUse hook returned nothing for `ls` and `ls -la config`.
- Left as is: a lesson keyed on `smoke.sh` is also shown before a different command whose name starts with `smoke` (`smoke-api.sh`), through keyword matching. The fixes are not on GitHub: public main is still ed10c6e. Nothing committed or pushed.

**Files changed:**

- `README.md`
- `solution/docs/test-report.md`
- `solution/src/cognition/learner.mjs`
- `solution/src/core/shell.mjs`
- `solution/src/engine.mjs`
- `solution/tests/scenarios.test.mjs`
- `.worklog/2026-12-06T175728Z-fix-linux-qa-rough-edges.md` (this entry)

**Where it stands:** fixes done and verified on Windows and Linux; uncommitted. Waiting for them to decide on committing and pushing to dmytro-bei/engram, after which the GitHub install check and the dry run should use the new SHA.
