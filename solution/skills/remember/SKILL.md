---
name: remember
description: "Explicitly record a project decision, rule, preference or lesson in ENGRAM (normally this happens automatically)."
argument-hint: "<what to remember>"
allowed-tools: mcp__plugin_engram_engram__remember
---
The user wants this remembered: "$ARGUMENTS".
Call the engram `remember` tool with source "user", quote = the user's words above, a one-line imperative `statement`, `reason` if they gave one, `by` and `decidedOn` (YYYY-MM-DD, resolving relative dates against today) if they said who and when, the right `type`, a `subject` key (reuse an existing one if this replaces an earlier memory — call `recall` first if unsure), `scope.paths` if it only applies to part of the repo, `expires` if it has an end condition, and `enforce` if it is checkable (`protect_path` with `mode: "read"` for "never read/open" rules). If they did not write in English, add 3-5 `aliases` in their language. If they asked for the rule to be enforced or blocked right away, pass `block: true`; if the result warns that the first break may already do the damage, ask them whether to block from the start. Report what was stored, merged or replaced. Never include secret values.
