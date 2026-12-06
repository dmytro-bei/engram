**Their words:**

[screenshot: second take in the recording session: Claude says the SQLite decision is already in memory (mem_c3196fc3), the Engram Stop hook then says nothing was recorded, Claude saves it again (merged, no duplicate); the prices.json rule is saved and switched to block with the policy tool; status line shows "auto mode on"] so we are here and ive stopped the recording bcz your script does not follow me correctly

**What I did:**

- Read their terminal. Cause: this was a second take in the same `~/tiny-shop`, so memory from the first take was still there. My script did not say to reset the repo before a retake.
- Found a real plugin bug this exposed: the Stop hook (`stop()` in `solution/src/engine.mjs`) nudges "nothing was recorded" after a strong decision even when that decision is already stored, so Claude makes an unneeded second `remember` call. It only happens when the decision already exists, so a reset repo avoids it in the video. I did not change the plugin; noted as a bug to fix after the recording.
- Noted that "auto mode on" in the status line skips permission prompts; a fresh start returns to normal checks.
- Asked them to `/exit` so I can reset `~/tiny-shop` before a clean retake.

**Files changed:**

- `.worklog/2026-12-06T183611Z-recording-retake-needs-reset.md` (this entry)

**Where it stands:** recording stopped; waiting for them to exit Claude so I can reset the demo repo and restart the take.
