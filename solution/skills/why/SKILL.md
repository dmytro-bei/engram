---
name: why
description: "Say why a rule exists: the user's own words, who said it and when, what it replaced, and how it is enforced."
argument-hint: "<rule id or a few words of it>"
allowed-tools: mcp__plugin_engram_engram__explain, mcp__plugin_engram_engram__recall
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:why itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise find the rule the user means ("$ARGUMENTS"): if it is not an id like mem_1a2b3c4d, call `recall` first. Then call the engram `explain` tool with that id and show its output as it is.
