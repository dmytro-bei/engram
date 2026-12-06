---
name: explain
description: "Explain why ENGRAM blocked an action, why a memory exists or expired, or what applies to a file or command."
argument-hint: "[memory id | path | command]"
allowed-tools: mcp__plugin_engram_engram__explain
---
Call the engram `explain` tool. No arguments: explain the last blocked action. A memory id (mem_… / les_…): pass `id`. A path: pass `path`. A shell command: pass `command`. Arguments: "$ARGUMENTS". Summarise the answer in plain words: provenance, scope, end condition, enforcement level, history.
