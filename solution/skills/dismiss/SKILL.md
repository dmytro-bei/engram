---
name: dismiss
description: "Drop something ENGRAM wrote down from a message but that was about the task at hand, not a lasting rule. Nothing of it is kept."
argument-hint: "<id>"
allowed-tools: mcp__plugin_engram_engram__dismiss
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:dismiss itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise call the engram `dismiss` tool with the id in "$ARGUMENTS" and report the result in one line. It only works on records that are not in force yet; for a rule in force use /engram:end.
