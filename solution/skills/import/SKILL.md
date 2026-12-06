---
name: import
description: "Import existing memories into ENGRAM from a folder of Claude auto-memory files (MEMORY.md index + one .md per fact with name/description/type frontmatter)."
argument-hint: "<folder>"
allowed-tools: mcp__plugin_engram_engram__import, mcp__plugin_engram_engram__recall
---
Call the engram `import` tool with dir set to "$ARGUMENTS" (ask for the folder if it is empty). Frontmatter `type` is mapped (feedback → preference, project/reference/user → fact, incident → lesson, runbook → procedure, trap → anti_pattern); `description` becomes the statement and a `**Why:**` line the reason.

Report the counts, the duplicates it merged and any files it skipped or refused. Imported memories only remind; tell the user that a rule they want enforced must be confirmed in their own words (then it can block).

Rules in `AGENTS.md` or `CLAUDE.md` files (including folder-level ones and `@` imports) need no import: ENGRAM reads them at every session start.
