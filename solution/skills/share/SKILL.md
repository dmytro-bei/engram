---
name: share
description: "Share project rules with the team through git: one committed file per rule under .engram/shared/. Off unless turned on."
argument-hint: "[on | off | status]"
allowed-tools: Bash(engram share:*)
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:share itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise run `engram share $ARGUMENTS` (no argument shows the status) and show its output as it is. Do not commit anything yourself unless the user asks.
