---
name: doctor
description: "Run the ENGRAM Memory Doctor: conflicts, stale evidence, invalid rules, dangling links, CLAUDE.md duplicates or outdated lines, secret rescan."
argument-hint: "[--fix]"
allowed-tools: mcp__plugin_engram_engram__doctor, mcp__plugin_engram_engram__recall, mcp__plugin_engram_engram__forget, mcp__plugin_engram_engram__retire, mcp__plugin_engram_engram__remember
---
Call the engram `doctor` tool (fix: true only if "$ARGUMENTS" contains --fix). For each issue, propose the concrete remedy: supersede or forget a memory, or an edit to CLAUDE.md. Propose CLAUDE.md edits as edits the user can accept; never add a line that contradicts an existing one — replace it.
