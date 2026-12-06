# Test report

Run: `cd solution && npm test` (Node v22.15.0, Windows 11, git 2.x). 2026-12-06.

## Deterministic automated tests: 33 / 33 pass (incl. regression checks from the sandbox run)

| Test | What it proves |
|---|---|
| MCP: initialize, list tools, remember, status, refusal of secrets | The bundled server speaks MCP over stdio; a secret is refused and counted |
| S1 cross-session recall | A decision recorded in session A, verified against the user's words, appears in session B with reason, author and date |
| S1b Stop reminder | One reminder when a decision-like prompt went unrecorded; no loop (`stop_hook_active`); ordinary prompts not nagged |
| S2 temporary rule expiry | Protected before `git merge feature/redesign`; after the merge the next session reports EXPIRED and edits pass |
| S2b unverifiable condition | Unknown branch → `unknown`, rule stays |
| S3 scoped knowledge | Frontend rule only on web/ files and prompts; backend rule only on api/ |
| S4 failure learning | ECONNREFUSED → `docker compose up -d db` → success becomes a lesson; shown at the next start and before the command in a fresh session; raw error not stored |
| S5 conflict consolidation | yarn → pnpm supersedes; one active rule; the CLAUDE.md "npm" line is superseded and flagged for editing |
| S6 repeated violation | 1st edit: reminder; 2nd attempt via `>>`: denied before running; `sed -i`, `cp`, `bash -c rm`, `cd … > ../`, new file under the glob, `..` traversal all denied; file unchanged; symlink case (skipped on Windows without symlink rights) |
| S6b forbidden command | `npm i` denied after one `npm install`; `pnpm install` allowed; a rule not traceable to the user never blocks |
| S6c CLAUDE.md rule | A written rule in CLAUDE.md escalates to blocking on the second break |
| S7 secrets | Canaries through prompt, remember (every field), Bash input/output/error, env-prefixed commands, file content, doctor/reconcile/graph/replay, restart → no canary in any file under `.engram/`, ≥4 rejections counted, no temp files |
| S8 isolation | Two repos never see each other's memory; a subfolder resolves to its repo |
| S9 stale evidence | Removed dependency → fact STALE; moved folder → decision NEEDS VERIFICATION with "renamed to src/old" |
| S10 malicious content | README/tool-result text cannot become a blocking rule: memory stays `inferred`, never denies |
| S11 interruption | Stale lock + temp file + truncated JSON → memories still available (backup) |
| S11b concurrency | 4 processes × 5 writes → 20 records, none lost |
| S12 clean environment | No git, no prior state: works, `.engram/.gitignore` created |
| Extensions ×2 | Repeated failures → lesson; decay retires an old inference but never an explicit rule; doctor flags npm vs pnpm lockfile; file evidence goes stale; replay shows a rule changes the outcome; doctor duplicate lines; graph; history; explain path |
| Unit ×13 | Firewall formats, no false positives on ordinary text, `.env` values, field-only reports; shell parsing; globs; schema allowlist; librarian merge/supersede/substitution; authority; observer; learner; guardian; navigator |

## Performance (measured, `node tests/bench.mjs`)

Windows 11 (process spawn is slower than on macOS/Linux), each hook a fresh `node` process:

| Hook | 50 memories (median / p90) | 200 memories (median / p90) |
|---|---|---|
| SessionStart | 365 / 477 ms | 897 ms median (one 9.9 s outlier in 5 runs, not reproduced) |
| UserPromptSubmit | 173 / 218 ms | 182 / 195 ms |
| PreToolUse Edit | 171 / 249 ms | 185 / 223 ms |
| PreToolUse Bash | 191 / 259 ms | 162 / 205 ms |
| PostToolUse Bash | 165 / 173 ms | 141 / 160 ms |

SessionStart context with 200 memories: about 3.5k characters (budgeted).

## Sandbox run on a fictional app (scripted model, real plugin)

`tests/sandbox-drive.mjs` ran 7 fresh sessions on `orderflow`, a fictional order-processing repo created from scratch with empty plugin memory: API (`src/api/`), web checkout (`src/web/checkout/`), generated pricing tables (`src/pricing-tables/`), an integration test that needs a local "ledger stub" started first, and a `feature/checkout-v2` branch. Real hooks, real MCP server, real commands and edits. The model's tool calls were scripted. Full log: [sandbox-run-log.md](sandbox-run-log.md).

| Job | Observed |
|---|---|
| Decision with who/when/why | Session 1 records "Refunds above 500 EUR need manual approval", why "Chargeback fraud spiked in November", by "Priya (payments)", decided 2026-11-30 (own `decidedOn` field, separate from the 2026-12-06 recording date). Verified against the user's words → `explicit`. Shown again in sessions 2+ when working in `src/api/` |
| Rule only in its folder | API rules appear for `src/api/*` reads and prompts, never for checkout work. The checkout freeze appears only for checkout |
| Temporary rule retired | Freeze reminded on the first checkout edit. After `git merge feature/checkout-v2`, session 6 reports EXPIRED and the edit on checkout passes |
| Learn from a failed command | `npm run test:int` → ECONNREFUSED 127.0.0.1:7421 → `node scripts/start-ledger-stub.js` → pass ⇒ lesson. Session 4 shows it at start and again right before `npm run test:int` |
| Replace, don't duplicate | "Switching order IDs to ULIDs" supersedes the CLAUDE.md "UUIDv4" rule. ENGRAM points at CLAUDE.md:3; after the edit there is still exactly one ULID memory |
| Block a repeated written-rule violation | CLAUDE.md "Never edit `src/pricing-tables/` by hand": 1st Edit → reminder. Next session: Edit, `sed -i` and `>>` are all denied before running; file hash unchanged |
| Persisted | `.engram/` only (13 files, 57 KB, git-ignored by its own `.gitignore`). `engram scan`: PASS. `engram doctor`: consistent |

The first pass of this run found four bugs, now fixed with regression tests: "again" read as a correction; "standard" read as a decision cue; a lesson already shown at session start was not repeated before its command; and the rewritten CLAUDE.md line was imported as a duplicate memory. A generic folder name (`src`) also pulled an unrelated rule into a prompt.

## Not verified here

- **Live Claude Code sessions** (`./try-plugin`, behavioural runs with a real model): the machine this was built on has no `claude` CLI, so `claude plugin validate`, hook loading and model behaviour (does Claude call `remember` when nudged?) are **not yet verified**. The hook contracts follow the official hooks reference, and the tests feed hook-shaped JSON.
- macOS/Linux runs: code is POSIX-neutral Node, but the suite has only run on Windows.
