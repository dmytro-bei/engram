---
name: forget
description: "Permanently delete an ENGRAM memory (all copies, history and references)."
argument-hint: "<memory id or description>"
allowed-tools: mcp__plugin_engram_engram__forget, mcp__plugin_engram_engram__recall, mcp__plugin_engram_engram__retire
---
Find the memory the user means ("$ARGUMENTS"): if it is not an id like mem_1a2b3c4d, call `recall` first and confirm which one. Then call the engram `forget` tool with that id and report the result. Deletion is permanent; if the user only wants it to stop applying, offer `retire` instead.
