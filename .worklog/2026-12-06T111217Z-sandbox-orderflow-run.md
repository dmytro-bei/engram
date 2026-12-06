**Their words:**

Create a separate synthetic test repository for a fictional order-processing app. Do not access or copy any files from other projects. Start with empty plugin memory. Invent all names, paths, data, and scenarios from scratch.

Test the plugin across fresh Claude Code sessions: capture a decision with who made it, when, and why; apply a rule only in the relevant folder; retire a temporary rule once its condition is met; learn from a failed command; replace an outdated instruction instead of duplicating it; and block a repeated violation of an explicit written rule. Use only harmless local actions. Show what the plugin actually persisted and where. Do not preload expected memory or manually edit the hackathon work log.

**What I did:**

- I checked for a Claude Code CLI on this machine: there is none, so real model-driven Claude Code sessions could not run here.
- I created a new repo, `orderflow-sandbox`, next to the hackathon repo, from a generator script. Every name, file and scenario was invented: an orders/refunds API, a web checkout, generated pricing tables, a fake "ledger stub" (a marker file), and a `feature/checkout-v2` branch. It started with no `.engram/` folder.
- I wrote `solution/tests/sandbox-drive.mjs`. It runs 7 sessions, each with a fresh session id, through the plugin's real hook script and MCP server. Allowed commands and edits really run in the sandbox; denied ones don't. The model's side (prompts, and which tools "Claude" calls with what arguments) is scripted by me and labelled as such in the log.
- The first run showed all six behaviours but also found four bugs. I fixed them and added regression tests: "again" was read as a correction; "standard" was read as a decision; a lesson was not repeated right before its command; a rewritten CLAUDE.md line became a duplicate memory. I also stopped a generic folder name (`src`) from pulling in an unrelated rule.
- I deleted and recreated the sandbox, then reran. All six behaviours held, `engram scan` passed, `engram doctor` was clean, and 33/33 tests pass.
- I showed what was persisted (`.engram/` in the sandbox: memory.json, its backup, MEMORY.md, metrics, twin, session files). I saved the run log, with local paths replaced, to `solution/docs/sandbox-run-log.md` and updated the test report.
- This entry is the new file the repo's CLAUDE.md requires after each reply; I did not edit any earlier entry.

**Files changed:** solution/src/cognition/observer.mjs, solution/src/cognition/navigator.mjs, solution/src/engine.mjs, solution/tests/unit.test.mjs, solution/tests/scenarios.test.mjs, solution/tests/sandbox-drive.mjs, solution/docs/test-report.md, solution/docs/sandbox-run-log.md, this entry. Outside the repo: the new orderflow-sandbox folder.

**Where it stands:** done as far as this machine allows. The plugin's mechanics were tested on the sandbox. A live run with a real model (`./try-plugin` on the sandbox) still needs a machine with Claude Code signed in. "When" a decision was made is only kept as free text in `by` plus the record date; there is no separate field for it yet.
