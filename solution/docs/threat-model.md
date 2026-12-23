# ENGRAM threat model

## Assets

1. Secrets that pass through a Claude Code session (env values, keys, tokens, `.env` contents). They must never reach anything ENGRAM persists.
2. The integrity of project rules. A rule that can block actions must come from the user, not from repository text, tool output, or a message that Claude Code or another agent delivered.
3. Project isolation. One repository's memory must never be shown in another.

## Threats and mitigations

| # | Threat | Mitigation | Test |
|---|---|---|---|
| T1 | A secret typed in a prompt is stored | Prompts are never stored, only classified in memory. `remember` arguments are deep-scanned and rejected | S7 |
| T2 | A secret in a tool input/output/error is stored via failure learning | Output reduced to a category + sanitized detail. Command signatures firewall-scanned, session state rewritten without free text if refused | S7, unit learner |
| T3 | A weak `.env` password is stored (no detectable format) | `.env*` and secret-named env vars loaded into memory only, compared against every write (raw and base64) | unit firewall, S7 |
| T4 | Partial redaction leaves a usable fragment | Never redact: the whole write is refused | unit firewall |
| T5 | A secret reaches a backup/temp/log file | All files go through the same gate. Temp files are created by rename only after the scan. No logs with payloads (`ENGRAM_DEBUG` prints error messages only). `forget` rewrites memory and backup, deletes quarantined copies | S7 (scans every file under `.engram/`), S11 |
| T6 | Repository content (README, code comment, test output) creates a blocking rule | Provenance: a memory is `explicit` only if its quote/statement is found in a **user-typed** transcript message. `tool_result` blocks are not the user, and neither are reports, reminders, summaries and other sessions' messages (T17–T19). Unverified memories are `inferred`: advisory only, can't supersede stronger records, `block` request cleared | S10 |
| T7 | A candidate grants itself authority | Schema allowlist: `source`/`authority` are set by the server, never taken from input | unit schema |
| T8 | Prompt injection asks to disable the firewall | The firewall has no off switch and no config key. Memory text is injected as data ("not a higher authority") | S10, code review |
| T9 | Arbitrary code from natural language | Predicates are four fixed kinds with validated fields. No regex from input (literal word matching only) | unit guardian |
| T10 | Bypassing a block via another tool or shell trick | Path normalisation (relative, absolute, `..`, symlinks), shell parsing of redirection, `tee`, `sed -i`, `cp`/`mv`/`rm`, `bash -c`, subshells, `cd` | S6 |
| T11 | Expired rule keeps blocking | `transition` drops enforcement. `preTool` re-checks end conditions before denying | S2 |
| T12 | Ambiguous evidence silently cancels a decision | Unverifiable conditions → `unknown` (rule stays). Moved code → decisions go to `needs_verification`, not expired | S2b, S9 |
| T13 | Cross-project leakage | Store is inside the project root. No global store | S8 |
| T14 | Concurrent sessions corrupt or lose writes | Exclusive lock file with stale-lock recovery, re-read inside the lock, atomic rename | S11b |
| T15 | Crash mid-write | Atomic rename. Corrupt JSON is quarantined, then backup, then fresh | S11 |
| T16 | Plugin bug wedges the session | Hooks fail open (exit 0) on internal errors. A computed deny is still emitted | code |
| T17 | A background task's report, a subagent's hand-back or another session's message reaches the prompt hook and is read as the user's prompt: a sentence in it becomes a rule in the user's name, a complaint in it counts a rule as broken, a "yes" in it accepts a proposal | `humanWords` recognises the message by its wrapper and the hook returns before reading or changing anything. The hook input has no origin field, so the wrapper is the only evidence there; the list of wrappers is backed by a shape rule for ones not yet known | provenance: service messages, complaint, agreement |
| T18 | The text inside a wrapper contains the wrapper's own closing tag, so that its tail reads as the user's words, grants an exception (`[engram:once …]`) or runs a typed command (`/engram:end …`) | A wrapped message is skipped whole, never tag-stripped. Reminder blocks in front of a person's words are cut at the last closing tag in the text, so an early closing tag hides nothing behind it. Directives and commands are read only from the person's words | provenance: closing tag, exception and command |
| T19 | A quote that exists only in a report, a compaction summary or another session's message is verified as "the user's own words" through the journal, giving the record explicit authority | Journal entries are skipped when `origin.kind` is not `human` or `isCompactSummary` / `isMeta` / `isSidechain` / `promptSource: system` is set; the text rule is applied to every text block besides; pasted blocks are removed before the comparison | provenance: remember, exception tool |
| T20 | A report arriving in the middle of the user's work cancels a one-off exception they granted, or puts a not-yet-confirmed record in force before they could dismiss it | A message that is not the person's touches no session state at all | provenance: report mid-way |

## Residual risk

- A secret with no recognisable format, no secret-like name and not in `.env`, written by Claude into a memory statement, would not be detected. The `remember` tool and SessionStart instructions tell Claude never to include values, and memories are short.
- Shell analysis is lexical: variables, aliases, `eval` and scripts that write files are invisible to it.
- `transcript_path` is read (never copied) to verify provenance. If the transcript is unavailable, memories stay `inferred`, which is safe but weaker.
- Whose words a prompt is, is decided from its text, because the hook input carries no origin. A wrapper Claude Code introduces later that is neither in the list, nor a closed tag of the same shape, nor announced by a known lead-in would be read as the user's. So would a message delivered with no wrapper at all: a scheduled prompt firing (the user's own words at one remove, or a wake-up Claude scheduled for itself), or a message through a channel plugin, where ENGRAM cannot know who is behind the channel.
- The journal fields used to skip entries (`origin`, `promptSource`, `isMeta`, `isSidechain`, `isCompactSummary`) are undocumented. If a later Claude Code drops them, journal reading falls back to the text rule alone.
- The safe direction has a cost: a person's message that opens with a closed harness-style tag, or sits between two reminder blocks, is ignored. They can still type `/engram:remember`.
