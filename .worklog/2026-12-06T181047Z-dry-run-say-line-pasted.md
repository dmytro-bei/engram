**Their words:**

[screenshot: Claude asking "Which generated file should be blocked from hand edits?" with options config/prices.json (recommended), data/fixtures.json, config/labels.json]

**What I did:**

- Read their terminal: the decision was saved ("the order store stays in SQLite… because the shop runs on one small VM"). Then the spoken line "Next, a rule: one file is generated…" was pasted into Claude instead of the prompt, so Claude looked around and asked which file to protect.
- Told them to press Esc, paste the real rule prompt naming config/prices.json, then `/exit`. From now on the steps say plainly which lines are to be spoken and which go into Claude.
- Noted that the start screen shows only "Opus 5.5 · Claude Team" (model and plan type), not a name or email.

**Files changed:**

- `.worklog/2026-12-06T181047Z-dry-run-say-line-pasted.md` (this entry)

**Where it stands:** dry run in progress; waiting for the rule to be recorded and session 1 closed.
