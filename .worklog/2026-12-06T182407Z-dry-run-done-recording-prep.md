**Their words:**

done

**What I did:**

- Checked the dry run result in WSL: the config/prices.json rule is `level: block`, `blocked: 1`; config/prices.json has the same SHA-256 as before (`"mug": 8`); only config/labels.json changed ("Big Mug"). Together with the earlier recall answer, the dry run passed.
- Reset `~/tiny-shop` to a clean copy of the invented demo repo (same path, so folder trust is kept), and created `~/bin/demo-claude` in Ubuntu: it runs `~/qa/engram/try-plugin .` (plugin at aad0b10) with edits auto-accepted, Engram's remember/policy tools and a few read-only commands plus `npm test` allowed, and Engram's explain tool and Claude's question menu off.
- Gave them the first recording step: open the terminal, reload the shell, set the short prompt, start the screen recorder.

**Files changed:**

- `.worklog/2026-12-06T182407Z-dry-run-done-recording-prep.md` (this entry)

**Where it stands:** dry run passed; recording about to start.
