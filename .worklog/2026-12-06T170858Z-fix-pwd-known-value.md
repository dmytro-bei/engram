# Fix: PWD treated as a secret blocked failure learning

**Their words:**

Yes, fix it here

**What I did:**

- The Stop hook then nudged me to record a decision. I judged it a false positive (the user's earlier message was a one-off test request) and recorded nothing.
- Changed `solution/src/security/firewall.mjs`:
  - Environment variables named `...PWD`/`...CWD` are no longer loaded as known secret values.
  - Neither is any environment value that is an absolute filesystem path (drive path, `/…`, `~/…`, UNC).
  - `.env` file values stay strict.
- Added the regression test "Live-test regression: PWD = project path does not stop failure learning…". It sets PWD/OLDPWD/INIT_CWD and a socket path to the project folder, then runs `cd "<project>" && bash scripts/smoke.sh` (fail), the stub (`… start-stub.sh`), and the smoke test again (pass). It expects a lesson, and checks that a real token in the environment is still refused.
  - My first version passed even without the fix, because PWD used backslashes and the command forward slashes. After matching the form, it fails without the fix and passes with it.
- Full suite: 57/57 pass. `./check`: no FAIL, 1 WARN (uncommitted work-log entries).
- Live re-check: rebuilt the throwaway kitebox repo with empty memory and repeated the natural prompt that failed before ("Run bash scripts/smoke.sh. If it fails, … fix it … run it again"). Claude again prefixed every command with `cd "<repo>" &&`. This time ENGRAM recorded the failure and, after `bash scripts/start-stub.sh && bash scripts/smoke.sh`, learned lesson les_be4043f2.
- Not committed, not pushed (the user has not asked for that). Untracked work-log files from another session are also in `.worklog/` (`2026-12-06T170002Z-outside-testing-context.md` and `outside-session-testing-context.md`). I did not create them and left them alone.

**Files changed:**

- solution/src/security/firewall.mjs
- solution/tests/scenarios.test.mjs
- .worklog/2026-12-06T170858Z-fix-pwd-known-value.md (this entry)

**Where it stands:** The fix is done and verified by tests and one live run. It is uncommitted, waiting for the user's decision on committing and pushing. Still open, not fixed:
- the stale "package manager" header in SessionStart
- lesson wording too soft to prevent the first failure
- the Stop-hook false positive described above
