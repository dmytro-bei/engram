**Their words:**

Don’t give me a menu or ask me to confirm routine steps. If the evidence points to one answer, give me that answer and one sentence explaining why. For this demo, the protected file is config/prices.json. Use Engram to remember the rule, but don’t call Explain just to narrate it. If a hook blocks an edit, tell me which file was blocked, why, and whether it stayed unchanged. Ask me only if a missing fact changes the outcome or Claude Code requires permission.

Tool loaded.

**What I did:**

- Recorded their preference (no menus or routine confirmations; one answer plus one sentence; ask only for missing facts or required permissions) in Engram for this repo (`mem_b9a279e0`, stored as their own words) and in my own memory.
- Read their terminal: the demo Claude is still waiting for permission to run Engram's `explain` tool. Told them to choose No, since they don't want Explain used just to narrate.
- Changed the recording plan: start the demo Claude with Engram's `remember` and `policy` tools allowed, and `explain` and the question menu (`AskUserQuestion`) disallowed. The session-2 prompt asks Claude to report which file was blocked, why, and whether it stayed unchanged.

**Files changed:**

- `.worklog/2026-12-06T181642Z-no-menus-demo-flags.md` (this entry)

**Where it stands:** dry run in progress; waiting for them to decline the Explain prompt and finish session 1.
