**Their words:**

ive installed claude cli check plz

**What I did:**

- I found the new CLI at `~/.local/bin/claude.exe` (2.1.337); my shell's PATH was older than the install. `claude plugin validate` passed for the plugin and for the marketplace. The only warnings: no icon, files in `bin/` (claude.ai refuses those; Claude Code loads them), no marketplace description.
- I created a new synthetic repo, `orderflow-live`, next to this repo: a fictional order app with a generated pricing table. I ran real `claude -p` sessions there, set up like `./try-plugin`: only this plugin, auto memory off.
- The first live run found a bug the tests could not. Claude Code sets `CLAUDE_CODE_SESSION_ID`; its name contains "session", so the firewall treated the session id as a secret and refused to save ENGRAM's own session file. As a result, SessionStart and UserPromptSubmit silently did nothing in real Claude Code. I added a debug message that names the matching variable (name only) to confirm this. The fix: identifier- or location-named env vars are not treated as secrets; `.env` values stay strict.
- A later live run found a second bug. Real tool-use ids (`toolu_01…`) were stored as they are and refused as token-like, so the first break of a rule got no reminder and was not counted. The fix: only a short hash of the id is stored.
- The live runs also showed the Stop hook nudging after a question and after "don't change files". The prompt classifier now skips questions and one-off instructions.
- I added regression tests for all of this. 44/44 tests pass.
- After the fixes, I saw the following live:
  - Claude recorded a rule and a decision with who/when/why, and both were verified as the user's words.
  - A new session recalled the decision.
  - Claude followed the pricing rule on its own.
  - A direct edit got a reminder; the same edit in the next session was blocked before it ran.
  - A pasted synthetic token stayed out of `.engram/` (`engram scan` PASS). It is in Claude Code's own transcript, which the plugin does not write.
- I added a live-run section to the test report and updated the README and requirements. I committed locally as 508ed0b. Nothing was pushed.

**Files changed:** solution/src/security/firewall.mjs, solution/src/core/store.mjs, solution/src/engine.mjs, solution/src/cognition/observer.mjs, solution/tests/scenarios.test.mjs, solution/tests/unit.test.mjs, solution/docs/test-report.md, solution/docs/requirements.md, README.md, this entry. Outside the repo: created `orderflow-live` (synthetic test repo).

**Where it stands:** done and committed locally, not pushed. Not tried live: failure learning, end conditions, CLAUDE.md supersession and folder scoping. Those are covered by hook-level tests only. Three work-log entries are not committed yet: the two from earlier and this one. `./check` shows "Claude Code is not installed" only in my old shell; in a new terminal it finds the CLI.
