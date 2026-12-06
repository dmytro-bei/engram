# ENGRAM threat model

## Assets

1. Secrets that pass through a Claude Code session (env values, keys, tokens, `.env` contents). They must never reach anything ENGRAM persists.
2. The integrity of project rules. A rule that can block actions must come from the user, not from repository text or tool output.
3. Project isolation. One repository's memory must never be shown in another.

## Threats and mitigations

| # | Threat | Mitigation | Test |
|---|---|---|---|
| T1 | A secret typed in a prompt is stored | Prompts are never stored, only classified in memory. `remember` arguments are deep-scanned and rejected | S7 |
| T2 | A secret in a tool input/output/error is stored via failure learning | Output reduced to a category + sanitized detail. Command signatures firewall-scanned, session state rewritten without free text if refused | S7, unit learner |
| T3 | A weak `.env` password is stored (no detectable format) | `.env*` and secret-named env vars loaded into memory only, compared against every write (raw and base64) | unit firewall, S7 |
| T4 | Partial redaction leaves a usable fragment | Never redact: the whole write is refused | unit firewall |
| T5 | A secret reaches a backup/temp/log file | All files go through the same gate. Temp files are created by rename only after the scan. No logs with payloads (`ENGRAM_DEBUG` prints error messages only). `forget` rewrites memory and backup, deletes quarantined copies | S7 (scans every file under `.engram/`), S11 |
| T6 | Repository content (README, code comment, test output) creates a blocking rule | Provenance: a memory is `explicit` only if its quote/statement is found in a **user-typed** transcript message. `tool_result` blocks are not the user. Unverified memories are `inferred`: advisory only, can't supersede stronger records, `block` request cleared | S10 |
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

## Residual risk

- A secret with no recognisable format, no secret-like name and not in `.env`, written by Claude into a memory statement, would not be detected. The `remember` tool and SessionStart instructions tell Claude never to include values, and memories are short.
- Shell analysis is lexical: variables, aliases, `eval` and scripts that write files are invisible to it.
- `transcript_path` is read (never copied) to verify provenance. If the transcript is unavailable, memories stay `inferred`, which is safe but weaker.
