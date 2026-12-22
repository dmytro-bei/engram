---
name: check
description: "Hold the staged changes (or a diff) against the project rules: which rule each change breaks, who said it, and the lines that break it. Can also install it as a git pre-commit hook."
argument-hint: "[install]"
allowed-tools: mcp__plugin_engram_engram__check, Bash(engram check:*), Bash(engram install-git-hook:*)
---
ENGRAM's prompt hook carries this command out itself, in code, and puts the result in this turn's context under "ENGRAM carried out /engram:check itself". If that result is there, show it to the user as it is and stop: do not run it a second time.
Otherwise call the engram `check` tool and show its output as it is (it reads what is staged; pass `diff` to check a unified diff instead). If the user asked to install it ("$ARGUMENTS" is "install"), run `engram install-git-hook` and show its output: an existing pre-commit hook is never overwritten.
