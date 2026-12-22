---
name: remember
description: "Explicitly record a project decision, rule, preference or lesson in ENGRAM (normally this happens automatically)."
argument-hint: "<what to remember>"
allowed-tools: mcp__plugin_engram_engram__remember, mcp__plugin_engram_engram__recall
---
The user wants this remembered: "$ARGUMENTS".
ENGRAM's prompt hook has normally stored it already, in code, and says so in this turn's context ("ENGRAM carried out /engram:remember itself", with the record's id). If so, do not create a second record. Report what was stored in one line, and only if you can add something the words did not settle (a clearer one-line `statement`, `by` and `decidedOn` if they said who and when, `scope.paths`, `expires`, an `enforce` predicate, `aliases` in their language) call the engram `remember` tool once with `id` set to that record's id and just those fields.
If there is no such note, call the engram `remember` tool with source "user", quote = the user's words above, a one-line imperative `statement`, `reason` if they gave one, `by` and `decidedOn` (YYYY-MM-DD, resolving relative dates against today) if they said who and when, the right `type`, a `subject` key (reuse an existing one if this replaces an earlier memory — call `recall` first if unsure), `scope.paths` if it only applies to part of the repo, `expires` if it has an end condition, and `enforce` if it is checkable (`protect_path` with `mode: "read"` for "never read/open" rules). If they did not write in English, add 3-5 `aliases` in their language.
If they asked for the rule to be enforced or blocked right away, pass `block: true`; if the result warns that the first break may already do the damage, ask them whether to block from the start. If the result says it is a hands-off rule whose folder the words do not settle, ask the user once which folder it covers and complete the record with `id` and `enforce`. Never include secret values.
