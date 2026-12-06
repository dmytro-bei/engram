# Live re-test 2 fixes

**Their words:**

[pasted: live re-test report of commit 508ed0b in real Claude Code, listing what held and five new problems with suggested fixes, about 15 lines]

**What I did:**

- Fixed all five reported problems in the plugin code:
  - Failure learning: a trailing `echo "exit=$?"` probe is read for the real exit code, and `fix && cmd` produces a lesson.
  - A "just this once" exception the user grants for a named path, command or rule id is logged and not counted as a violation.
  - The Stop nudge only fires on strong cues. One-off instructions and chore lists no longer trigger it.
  - CLAUDE.md lines starting with "Install …" and similar verbs are now picked up, and `remember` points at lines the new rule replaces.
  - Minor items: the doctor hint wording, `python -m pip` normalisation, a Cyrillic glossary plus a recall hint, and retrieval precision (score floor, weak hits not marked shown, term rarity measured over the whole store).
- Added four regression tests. Two failed at first:
  - The lesson listed the retry command itself as a fix step (a real bug, fixed).
  - My weak-hit test was wrong, because SessionStart already shows every memory in a small store. While fixing it I found that a relevant cross-language hit dropped under the floor because term rarity was computed without the memories already shown, and fixed that too.
- Ran the full suite: 48/48 pass. `./check`: no FAIL, 1 WARN (3 uncommitted work-log entries).
- Updated `solution/docs/test-report.md` and `README.md`.
- Committed locally as 9b8f3d6. No push. Work-log entries are not committed.
- I did not re-run these fixes in a live `claude` session.

**Files changed:**

- solution/src/core/shell.mjs
- solution/src/core/util.mjs
- solution/src/engine.mjs
- solution/src/cognition/learner.mjs
- solution/src/cognition/observer.mjs
- solution/src/cognition/navigator.mjs
- solution/tests/scenarios.test.mjs
- solution/docs/test-report.md
- README.md

**Where it stands:** Done and committed locally. The fixes are verified by the hook-level tests, not by a live run. The work-log entries are still uncommitted, waiting for the user's decision.

Me: I asked Codex to remove references to specific languages from this entry. That edit changed the wording only.
