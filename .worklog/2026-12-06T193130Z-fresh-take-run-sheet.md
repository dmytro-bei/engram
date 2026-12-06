**Their words:**

[pasted: request for one top-to-bottom run sheet for a fresh silent take, with exact commands and English prompts, no options. Before Record: a clean tiny-shop copy with no .engram, the old take untouched, the launcher on public main. Take: decision + rule, exit, live `cat .engram/MEMORY.md`, fresh session recall without naming SQLite, the same two edits with the hook block and label success verified with Read. Mark Record/Stop, under 3 minutes, no diagnostics or optional tools, permission checks intact, no overwriting videos, push, upload or submit — about 20 lines]

**What I did:**

- Checked that public `dmytro-bei/engram` main and the launcher's clone (`~/qa/engram`) are both at `aad0b10`, with a clean tree. `demo-claude` runs that clone through `./try-plugin`.
- Made a clean copy at `~/take2/tiny-shop` by cloning the old demo repo's committed synthetic files, keeping the `feature/tax-rounding` branch and removing the clone's remote link. It has no `.engram`, the price is 8, and the label is "Mug". The old `~/tiny-shop` and its memory file are unchanged.
- Found that Claude Code has not yet trusted the new folder, so the run sheet starts with a warm-up before Record: accept the trust prompt, exit, and remove the `.engram` that the warm-up creates.
- Wrote the run sheet with the same prompts as the last take, plus the live `cat .engram/MEMORY.md` step.

**Files changed:**

- `~/take2/tiny-shop` in WSL (new demo copy, outside the repo)
- `.worklog/2026-12-06T193130Z-fresh-take-run-sheet.md` (this entry)

**Where it stands:** ready for them to do the warm-up and record. Nothing pushed, uploaded or submitted; no video touched.
