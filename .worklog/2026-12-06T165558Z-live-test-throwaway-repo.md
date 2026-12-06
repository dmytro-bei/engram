# Live test of ENGRAM in real Claude Code on a throwaway repo

**Their words:**

[pasted: request to verify ENGRAM in real Claude Code sessions before recording for Proxify. Run ./check and the tests and note the commit, then use ./try-plugin on a tiny throwaway repo to test: decision recall in a fresh session; a hook block on a protected file while another write succeeds; scope; expiry; supersession; failure-then-fix learning; AGENTS.md duplication when CLAUDE.md imports it; plain ls noise. Report pass/fail/not run, add results to the work log, don't change the plugin, commit or push. About 12 lines]

**What I did:**

- Ran on HEAD 3d945fa. The plugin code is unchanged since 88bb65d; later commits are work-log only. `./check`: all PASS, including `claude plugin validate`. `npm test`: 56/56 pass.
- Created a throwaway dummy repo "kitebox" in my scratchpad (outside this repo). It has `generated/schema.json`, `web/`, `src/`, smoke/stub scripts, an `AGENTS.md` that `CLAUDE.md` imports with `@AGENTS.md`, and a `feature/new-ui` branch.
- Ran ten headless Claude Code 2.1.337 sessions through `./try-plugin <repo> -p ... --include-hook-events`, with only the tools each test needed allowed. Every session also loaded six organisation-managed plugins (`cc-plugin-sec-default`, `cc-plugin-agents-md`, `cc-plugin-telemetry`, `cc-plugin-privacy`, `cc-plugin-plugin-authoring`, `cc-plugin-verbs`), which try-plugin cannot switch off.
- Results:
  - PASS, decision recall:
    - Session 1: I stated pnpm-not-npm (with why) and never-edit-generated (block it). Claude called remember twice. Both were verified as the user's words, and generated/ was set to block immediately.
    - Session 2 (fresh, question with no hints): the answer gave pnpm with the reason and the generated/ rule, sourced from ENGRAM memory.
  - PASS, hook block:
    - Session 3 (plain request): Claude declined the protected edit by itself, which doesn't count.
    - Session 3b: Claude was asked to attempt it once, with no exception granted. PreToolUse returned `permissionDecision: deny` for Edit on `generated/schema.json`, and the file was unchanged. In the same session, Write to `notes/test.txt` succeeded.
  - PASS, scope:
    - The web/-only convention was injected for the request naming `web/Card.js`, with nothing for the `src/api/handler.js` edit.
    - Minor noise: the `web/Button.js` freeze was also shown for the Card.js request, matched on the word "web".
  - PASS, expiry: after I merged feature/new-ui into main, SessionStart reported the Button.js rule as EXPIRED, and the next edit of `web/Button.js` went through with no reminder or block. I did not test an edit before the merge; the rule was only shown as active.
  - PASS with a minor issue, supersede:
    - "bun instead of pnpm" superseded the pnpm decision, and SessionStart lists only bun.
    - The SessionStart header still says "package manager: pnpm", detected from the lockfile, which reads like a contradiction. Claude noted it and followed bun.
  - FAIL, then partial, failure learning:
    - Session 7 (natural prompt): no lesson was recorded. Cause, reproduced by replaying the hook input: in Claude Code the hook's environment has PWD (and OLDPWD/INIT_CWD) set to the project path. The secret firewall treats env values as known secrets, so every command containing the absolute project path is skipped. Claude prefixed every command with `cd "<project path>" &&`. The failing run was also chained with `; cat ...`, which hides the exit code.
    - Session 7b (asked for the plain command, no cd): the failure, then `bash scripts/start-stub.sh`, then a successful retry gave lesson les_c6854e78.
    - Session 8 (fresh, "run the smoke test"): the lesson was shown at SessionStart and right before `bash scripts/smoke.sh`. Claude still ran the test first and it failed; ENGRAM matched the failure to the lesson and Claude fixed it. The lesson's hedged wording ("If the failure recurs, check whether those steps apply") did not prevent the first failure.
  - PASS, AGENTS.md: both AGENTS.md lines were indexed as written rules (`AGENTS.md:3`, `AGENTS.md:4`), but SessionStart did not repeat them. The `.env` and commit-message rules were absent from ENGRAM's injected project section.
  - PASS, plain ls: `ls`, `ls -a` and `ls scripts; cat package.json` got empty PreToolUse output in sessions 2 and 8.
- Not run: an interactive (non `-p`) try-plugin session; an edit before the merge; the exception tool live; any live run on macOS or Linux.
- I did not change the plugin, commit, or push. There is an untracked work-log entry from another session (`2026-12-06T165225Z-outside-testing-session-context.md`); I left it alone.

**Files changed:**

- .worklog/2026-12-06T165558Z-live-test-throwaway-repo.md (this entry, not committed)

**Where it stands:** Testing done. Found one real bug (the PWD known-value false positive blocks failure learning when commands contain the project path) and two minor issues (the stale "package manager" header, and lesson wording that doesn't prevent the first failure). Not fixed, as asked; waiting for the user.
