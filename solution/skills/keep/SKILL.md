---
name: keep
description: "Keep something ENGRAM wrote down but has not put in force yet (a likely lesson, a rule from this turn), or say that two contradicting rules both stand."
argument-hint: "<id> [--alongside <other id>]"
allowed-tools: mcp__plugin_engram_engram__keep
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:keep itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise call the engram `keep` tool with `id` (and `alongside` when the user says two contradicting rules both stand: "$ARGUMENTS") and report the result in one line.
