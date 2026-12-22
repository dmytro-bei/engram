---
name: publish
description: "Also write the rules into CLAUDE.md (a marked section) and .claude/rules/ (one file per folder), for tools and people that read those files. Off unless turned on."
argument-hint: "[on | off | status]"
allowed-tools: Bash(engram publish:*)
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:publish itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise run `engram publish $ARGUMENTS` (no argument shows the status) and show its output as it is.
