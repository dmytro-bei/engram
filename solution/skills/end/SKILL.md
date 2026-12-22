---
name: end
description: "End a rule: it stops applying and stays in history (use /engram:forget to delete it for good)."
argument-hint: "<rule id or a few words of it>"
allowed-tools: mcp__plugin_engram_engram__retire, mcp__plugin_engram_engram__recall
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:end itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise find the rule the user means ("$ARGUMENTS"): if it is not an id, call `recall` first and confirm which one when more than one fits. Then call the engram `retire` tool with that id and report the result in one line.
