---
name: policy
description: "Change how an ENGRAM rule is enforced: give it a checkable predicate, make it block now (only when the user asks), or reset it to reminders."
argument-hint: "<memory id> [block|advisory]"
allowed-tools: mcp__plugin_engram_engram__policy, mcp__plugin_engram_engram__explain
---
Arguments: "$ARGUMENTS". Call the engram `policy` tool. "block" -> block: true; "advisory" -> block: false. If the rule has no predicate yet, choose one of protect_path{paths}, forbid_command{commands}, forbid_content{contains, paths}, require_before{command, prerequisite} that matches the rule exactly. Only rules confirmed as the user's own words can block.
