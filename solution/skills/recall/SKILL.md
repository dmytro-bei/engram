---
name: recall
description: "Search ENGRAM project memory, or list everything it applies to a file or folder."
argument-hint: "[query or path]"
allowed-tools: mcp__plugin_engram_engram__recall
---
Call the engram `recall` tool. If "$ARGUMENTS" looks like a file or folder path, pass it as `path`; otherwise pass it as `query` (empty lists all active memories). Show the result; explain briefly why each item matched.
