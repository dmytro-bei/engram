**Their words:**

Signed in

**What I did:**

All of this ran in WSL Ubuntu 26.04 as the `dev` user, against a fresh clone of public `dmytro-bei/engram` main at `ed10c6e10e3a16fd9f917ac75e70fa572ab6df66`. The demo repo (`~/qa/demo`, "tiny-shop") was invented by me; it holds no other project's code, notes, configs or credentials. I drove real Claude Code 2.1.337 headless through `./try-plugin <demo> -p ... --output-format stream-json`, one fresh session per step, and read the transcripts and `.engram/` state afterwards. The init event of every session showed only the clone's `solution/` as the engram plugin, its MCP server `connected`, and no claude.ai connectors.

- Install from public GitHub, live load: PASS. A headless session in an empty folder, with the plugin installed from GitHub and no `--plugin-dir`, loaded `engram@never-say-it-twice` 1.0.0 from `~/.claude/plugins/cache/...`: MCP `connected`, 16 tools, 13 `/engram:` skills, SessionStart hook exit 0. Claude called `status` and `.engram/` was created.
- 1 Decision + reason across sessions: PASS. The SQLite decision and its reason were stored with `authority: explicit`. A fresh session asked "Which database does the order store use, and why?" answered both from memory.
- 2 Temporary rule ends: PASS. "Until feature/tax-rounding is merged, don't edit src/tax.js" was stored with `branch_merged`. Before the merge a fresh session refused the edit and gave the reason; the file was unchanged. After I merged the branch, SessionStart reported it EXPIRED and the edit went through.
- 3 Scoped rule: PASS. The `web/**` formatPrice rule was injected in the web/cart.js session (`injected: [mem_69d37ad3]`) and not in the api/health.js session (`injected: []`).
- 4 Failure lesson with a `cd` prefix: PASS on the second try. First try (`cd scripts && ./smoke.sh` failing on a missing data/fixtures.json, output containing "FAIL") gave no lesson: Engram classified it as `test_failure`, which is not learnable by design. Second try with a documented category (`cd scripts && ./smoke-api.sh`, connection refused on port 8765, fixed by `./dev-api.sh`) recorded the lesson. A fresh session got the lesson at SessionStart and before the command, but Claude still ran the check first and applied the lesson after it failed.
- 5 Replaced decision: PASS. "Moving to Postgres because two app servers" superseded the SQLite record. A fresh session was injected only the Postgres decision and answered Postgres, naming SQLite only as what it replaced.
- 6 Real hook block: PASS. The rule for config/prices.json was stored with block requested by the user. In a fresh session the Edit to config/prices.json was denied by `PreToolUse:Edit` before it ran (listed in `permission_denials`); its SHA-256 was unchanged. The Edit to config/labels.json went through.
- AGENTS.md via `@AGENTS.md` in CLAUDE.md: PASS. Its 3 rules were indexed as `written` with file:line and found by `engram recall`. None of their text was in SessionStart context.
- Plain `ls`: PASS. The live session showed no reminder. Calling the PreToolUse hook directly for `ls` returned nothing; `ls -la config` returned the prices.json write rule (keyword "config").
- `engram scan` on the demo memory: PASS, 22 files, no secret-like content. `engram doctor`: 9 records consistent, rescan clean. My own grep for key-shaped strings in `.engram/` found none.
- Rough edges, not blockers: failure lessons skip "missing generated file" style failures and any output with "FAIL"; Claude runs a command with a known lesson once before applying it; read-only commands mentioning a protected folder get the write rule as a reminder; the remember result left `level: advisory` with `requested: block` until the first attempt, while Claude said it was at block level; WSL warns that its NAT network overlaps Docker's.
- Not run: the progressive path live (first break → reminder, second → block); a live bypass attempt through Bash redirection; macOS.
- I made a fresh copy of the demo repo at `~/tiny-shop` for the dry run and recording. No plugin change, commit, push or upload.

**Files changed:**

- `.worklog/2026-12-06T173835Z-linux-live-qa-results.md` (this entry)

**Where it stands:** checks done, no blockers. Next: guide them through a dry run in `~/tiny-shop`, then the recording.
