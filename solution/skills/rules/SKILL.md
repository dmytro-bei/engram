---
name: rules
description: "List the rules ENGRAM holds for this project in plain words: each with why, who said it and when, where it applies, when it ends and how it is enforced."
argument-hint: "[path]"
allowed-tools: mcp__plugin_engram_engram__rules
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:rules itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise call the engram `rules` tool (with `path` "$ARGUMENTS" if a file or folder was given) and show its output as it is.
