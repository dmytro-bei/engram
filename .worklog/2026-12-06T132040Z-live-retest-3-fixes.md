# Live re-test 3 fixes

**Their words:**

[pasted: live re-test 3 report of commit 9b8f3d6 in real Claude Code, listing what was confirmed live and three new problems with suggested fixes, about 15 lines]

**What I did:**

- Fixed the three reported problems:
  - A near-duplicate `remember` that negates the old statement, or names what it replaces ("not plain pip", "instead of X"), now supersedes the old record instead of merging into it. This also triggers the CLAUDE.md edit proposal. A merge no longer attaches a new predicate to a record whose statement differs.
  - Added more "just this once" exception phrases.
  - The `remember` tool schema now says `forbid_command` matches the leading words of each command, not substrings, with the `uv pip install` example.
- Added two regression tests. On the first run my own test patch lost a backslash, and `opposes` wrongly read "do not edit" as "replaces edit". I fixed both, so "not" now only counts in forms like ", not X" and "and not X".
- Full suite: 50/50 pass. `./check`: all good.
- Updated the test report and README.
- Committed locally as 0b4ef6c. No push.
- I did not re-run these fixes in a live `claude` session.

**Files changed:**

- solution/src/cognition/librarian.mjs
- solution/src/cognition/observer.mjs
- solution/src/engine.mjs
- solution/src/mcp/server.mjs
- solution/tests/scenarios.test.mjs
- solution/docs/test-report.md
- README.md

**Where it stands:** Done and committed locally. Verified by hook-level tests, not live. This work-log entry is not committed yet.

Me: I asked Codex to remove references to specific languages from this entry. That edit changed the wording only.
