**Their words:**

Yes, add it

**What I did:**

- I added a `decidedOn` field to memory records: when a decision was made, as the user stated it. It is separate from `createdAt`, which is when ENGRAM recorded it. A strict YYYY-MM-DD becomes a date, anything else ("Q3 planning") is kept as short text, impossible dates are dropped, and nothing is guessed when no date is given.
- The `remember` MCP tool, the session instructions and the remember skill now ask Claude to pass it, resolving relative dates like "last Monday" against today. Memories now render as "decided 2026-11-30; recorded 2026-12-06", `explain` shows both, and merging keeps the first stated date.
- I added unit tests for the field and extended scenario S1 so the date has to survive into a new session; 33/33 tests pass.
- I recreated the orderflow sandbox from scratch and reran the scripted-model session driver. Priya's refund decision is now stored with by "Priya (payments)", decidedOn 2026-11-30 and recorded 2026-12-06; the other five behaviours still held, and `engram scan` passed.
- I refreshed the sandbox run log, README and test report, and committed locally. Nothing pushed.

**Files changed:** solution/src/core/schema.mjs, solution/src/cognition/librarian.mjs, solution/src/cognition/navigator.mjs, solution/src/engine.mjs, solution/src/mcp/server.mjs, solution/skills/remember/SKILL.md, solution/tests/unit.test.mjs, solution/tests/scenarios.test.mjs, solution/tests/sandbox-drive.mjs, solution/docs/sandbox-run-log.md, solution/docs/test-report.md, README.md, this entry.

**Where it stands:** done. Whether a live model actually fills in `decidedOn` when the user mentions a date has not been checked: there is still no Claude Code CLI on this machine.
