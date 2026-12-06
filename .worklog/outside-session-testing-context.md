# ENGRAM: testing-session context (from the plugin's early stage to the pre-release QA)

> Provided by the owner on 2026-12-06. This testing was done in a separate Claude Code session, started outside this
> repo, so its steps are not in this folder's dated entries. Kept here as given; not re-verified in this repo's sessions.

This session tested the plugin from outside the plugin repo; it did not write plugin code. All projects used were mock
data: a mock Python/FastAPI backend repo (git, integration branch, a feature branch to merge, a smoke script that needs
a local API stub first), a mock order app, and two mock knowledge bases (one with per-project AGENTS.md rule files,
one in Claude auto-memory format: MEMORY.md index + one frontmatter fact per file, ~80 facts, mixed languages).
All secrets were fake canaries; values were never printed.

## Method (reusable)
- Hook-level harness: spawn the plugin's hook script per event with Claude Code-shaped JSON and CLAUDE_PROJECT_DIR set
  to a sandbox; call the MCP server / engine ops (remember, recall, userPrompt, status, doctor) directly. The model is
  scripted, so this proves mechanics only.
- Live runs: real Claude Code headless (`claude -p`) with only the plugin loaded (`--setting-sources project,local`,
  auto memory and claude.ai connectors off, host session variables unset so nothing is written outside the sandbox),
  `--output-format stream-json`, then inspect .engram/memory.json and .engram/sessions/*.json. ~$0.1-0.2 per session.
- Clones always point origin at an empty local bare repo, so a push cannot leave the machine.
- Secret checks: canaries via prompt, remember args, tool inputs, failing command output, .env values, base64 form;
  then scan every .engram file. Firewall false positives measured by running scanString over every line of the mock
  knowledge bases and classifying hits by token shape only.
- Linux runs: official node:22 container, files normalised to LF as a Linux checkout would have them.

## Round 1: early build, hook-level, mock backend
Worked: secret refusal, branch_merged expiry, failure->fix->lesson, supersede, Stop nudge, latency.
Found: forbid_command bypasses (`git -C . push`, `git -c k=v push`, `powershell -c`, `HEAD:main` vs a "never main"
rule), Git Bash `/c/...` paths bypass protect_path, no way to protect reads ("never read data/"), first violation of a
dangerous command always executes, false "needs verification" for gitignored/not-yet-created paths, rule accepted
although its end condition was already met, `type: "rule"` rejected.

## Round 2: mock knowledge bases (bulk import + realistic prompts)
Found 15 problems (all later fixed with tests), most important:
- P1 critical: SessionStart marked every global memory/lesson as "shown" although the 4000-char budget rendered only a
  few ("…62 more"), so they never surfaced again that session (0/10 prompts got anything after SessionStart).
- AGENTS.md and `@AGENTS.md` imports invisible; CLAUDE.md parser line-based (wrapped list items lost/truncated);
  few predicates derived from written rules; firewall flagged hundreds of benign lines (env var names, IAM actions,
  public keys, bucket names, prose); retrieval lexical only, so prompts in other languages missed; twin mislabelled a
  docs repo; no importer for existing memories.

## Round 3: first live Claude Code runs (by the plugin session) found two silent failures
CLAUDE_CODE_SESSION_ID and real `toolu_01…` ids were treated as secrets, so session state was never saved. Fixed.

## Round 4: live re-test (6 sessions, mock backend)
Live OK: branch rule -> reminder -> Claude complied -> EXPIRED after merge; folder-scoped rules only where relevant.
Found: failure learning never fired live (the model appends `; echo "exit=$?"`, masking the exit code, and does
fix+retry in one command); a user-granted "just this once" counted as a violation; extra "nothing recorded" message;
CLAUDE.md lines starting with "Install …" not indexed; low recall precision (irrelevant early hits hid relevant
memories later). All fixed.

## Round 5: live re-test 2 (6 sessions)
Live OK: lesson recorded despite the echo probe and applied next session; English exception allowed and logged;
CLAUDE.md cleanup proposal; no extra Stop message; non-English prompt answered from memory; harness recall of
other-language prompts 3/4.
Found and fixed: an opposite rule merged into a written CLAUDE.md record (old text + new forbid predicate);
exceptions recognised only in some languages; forbid_command leading-words matching undocumented.

## Owner requirement (applies to all work)
Everything must work in any language. Do not solve language support with per-language word lists or glossaries;
let the model be the language layer and keep deterministic paths language-independent.

## Round 6: pre-release QA (current state)
Tested an isolated copy of HEAD ecdc780 plus the uncommitted working tree, on Windows and Linux.
- ./check: exit 0, no FAIL (WARN: uncommitted work-log entries; Linux also "Claude Code is not installed").
- npm test: 53/53 pass on both.
- Independent harness: 23/25 on both. Passed: cross-session recall with who/when/why and verified provenance; expiry
  and stale evidence; outdated CLAUDE.md line; scope; correction stored as the user's words; duplicate merge and
  supersede with one active record; warn-then-block with the file unchanged; one-time exception: 8 parallel matching
  edits -> exactly 1 allowed, another file not covered, next prompt checked normally, directive
  `[engram:once <id> <path>]` works; no canary in any .engram file; `engram scan` clean.

Open items (fix before release):
1. Blocker: failure learning regressed in the uncommitted learner change. The new REPAIR_COMMAND filter accepts a fix
   only if it contains a standalone up/start/restart/serve/repair/fix word, so `db-up.sh`, `npm run db:up`, `make db`,
   `brew services run …`, `run-db.sh` are rejected and no lesson is recorded (HEAD records it). The existing test only
   uses `start-stub.sh`. Judge fixes by behaviour (successful non-read-only command between failure and retry, or inline
   before it; exclude the retry, read-only and masked-exit commands), not by words in script names; add tests with
   neutral names.
2. README install lines and marketplace owner should point to dmytro-bei/engram.
3. README says "never read" rules cover Glob, and the guardian handles it, but the PreToolUse matcher in hooks.json
   lacks Glob, so the hook never runs for it. Add Glob (with a test) or drop the claim.
4. Language independence: free-text exceptions and corrections still rely on phrase lists; a phrase in a language
   without a list is not recognised, and the negative-exception list cancels on common short words. Make the model emit
   the directive / call a tool for exceptions and corrections in any language; phrase lists may hint, never authorise.
5. Work log: an already committed entry had a sentence changed in place; .worklog/README.md only allows appending a
   line starting with `Me:`. The owner chose to keep it; nothing to do unless they change their mind.
6. Minor: README working copy has mixed line endings (normalised on commit).

Not verified: install from public GitHub (not pushed), `claude plugin validate` on Linux (no CLI in the container;
passes on Windows), a live run of the current working tree.

## Next step
After the fixes: re-run the same QA pass, then a short live smoke via ./try-plugin on a mock project, headless, three
sessions: record "never edit src/pricing/ by hand" -> edit it (expect reminder) -> same edit in a new session (expect a
block, file unchanged). It proves the plugin loads hooks and MCP from a clean setup, verifies the user's words, and
warns then blocks in real Claude Code. No API keys; runs on the owner's Claude Code subscription.
