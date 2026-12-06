**Their words:**

After the blocked price edit and the allowed label edit, use Read to verify both files. Then tell me in two short sentences what Engram blocked, why, and what changed. Don’t run tests or bundle extra shell commands during the recording. If a Bash step is genuinely needed, give it a description that says exactly what it proves, like “Confirm the price stayed unchanged and the label became Big Mug.” Leave Claude Code’s permission checks as they are.

Tool loaded.

**What I did:**

- Rewrote `~/bin/demo-claude` in WSL: it now only runs `~/qa/engram/try-plugin .` with Engram's explain tool and Claude's question menu turned off. I removed accept-edits mode and every pre-allowed tool and Bash command, so Claude Code's permission prompts appear as normal.
- Put their verification rules into the session-2 edit prompt: Read both files after the edits, report in two short sentences what was blocked, why and what changed, and run no tests or shell commands.
- Recorded the preference in Engram for this repo (`mem_b916af4d`, stored as their own words).
- `~/tiny-shop` is still the clean copy made for the recording.

**Files changed:**

- `.worklog/2026-12-06T182803Z-recording-verify-with-read.md` (this entry)

**Where it stands:** ready to record; waiting for them to start the recorder.
