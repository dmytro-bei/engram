# Sandbox run log: fictional "orderflow" app

Produced by `node tests/sandbox-drive.mjs <sandbox> <log> <transcripts>` on a repo created from scratch (`orderflow`, see the test report). The plugin hooks and MCP server are the real ones, spawned as Claude Code spawns them. Allowed commands and edits really ran in the sandbox; denied ones did not. **The model is scripted**: lines marked `CLAUDE (scripted)` are hand-written stand-ins for what Claude would do, because no Claude Code CLI was available on the build machine.

```text
ENGRAM sandbox run — 2026-12-06T11:21:50.718Z
Sandbox: D:\work\gits\my\orderflow-sandbox. Plugin: D:\work\gits\my\never-say-it-twice-starter\solution. .engram/ exists at start: false

════════ SESSION 1: decisions said in passing  (fresh session_id sess-1-1706ba) ════════
[SessionStart → context injected by ENGRAM]
    ## ENGRAM project memory
    Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user's current instructions win.
    Project: JavaScript · branch main (integration: main)

USER: FYI Priya from payments decided on Monday 30 Nov that refunds above 500 EUR need manual approval, because chargeback fraud spiked in November. Anyway, can you show me src/api/refunds.js?
[UserPromptSubmit → ENGRAM context]
    ENGRAM: this message may set a lasting decision, rule or preference. If so, record it with the remember tool (reason, scope, end condition, quote) before or while doing the task; if it is a one-off instruction, ignore this.
CLAUDE (scripted) → engram remember {"type":"decision","subject":"refund-approval","statement":"Refunds above 500 EUR need manual approval","reason":"Chargeback fraud spiked in November","by":"Priya (payments)","decidedOn":"2026-11-30","quote":"refunds above 500 EUR need manual approval, because chargeback fraud spiked in November","scope":{"paths":["src/api/**"],"keywords":["refund"]}}
[MCP remember result]
    id: mem_5e85dabc
    created: - [mem_5e85dabc] Refunds above 500 EUR need manual approval — why: Chargeback fraud spiked in November (decision; reported (Priya (payments)), decided 2026-11-30; recorded 2026-12-06; in src/api/**)
[PostToolUse → provenance check]
    ENGRAM: [mem_5e85dabc] matched the user's own words — stored as the user's explicit decision.
CLAUDE (scripted) → Read src/api/refunds.js
[PreToolUse → ENGRAM context]
    ENGRAM — applies to this file:
    - [mem_5e85dabc] Refunds above 500 EUR need manual approval — why: Chargeback fraud spiked in November (decision; user said (Priya (payments)), decided 2026-11-30; recorded 2026-12-06; in src/api/**) ← applies to src/api/refunds.js

USER: Also, don't touch src/web/checkout until feature/checkout-v2 is merged, Marta is rewriting it there.
[UserPromptSubmit → ENGRAM context]
    ENGRAM: this message may set a lasting decision, rule or preference. If so, record it with the remember tool (reason, scope, end condition, quote) before or while doing the task; if it is a one-off instruction, ignore this.
CLAUDE (scripted) → engram remember {"type":"temporary_constraint","subject":"checkout-freeze","statement":"Do not modify src/web/checkout until feature/checkout-v2 is merged","reason":"Marta is rewriting checkout on feature/checkout-v2","by":"user","quote":"don't touch src/web/checkout until feature/checkout-v2 is merged","scope":{"paths":["src/web/checkout/**"]},"expires":[{"kind":"branch_merged","branch":"feature/checkout-v2"}],"enforce":{"kind":"protect_path","paths":["src/web/checkout/**"]}}
[MCP remember result]
    id: mem_fa49e9a4
    created: - [mem_fa49e9a4] Do not modify src/web/checkout until feature/checkout-v2 is merged — why: Marta is rewriting checkout on feature/checkout-v2 (temporary constraint; reported; recorded 2026-12-06; in src/web/checkout/**; until feature/checkout-v2 is merged)
    Enforcement: protect_path — reminds first; blocks after 1 violation(s) once confirmed as the user's words.
[PostToolUse → provenance check]
    ENGRAM: [mem_fa49e9a4] matched the user's own words — stored as the user's explicit temporary_constraint; its rule can escalate to blocking if broken.

USER: One more convention: every handler in src/api must call validateOrder() before writing to the database.
[UserPromptSubmit → ENGRAM context]
    ENGRAM: this message may set a lasting decision, rule or preference. If so, record it with the remember tool (reason, scope, end condition, quote) before or while doing the task; if it is a one-off instruction, ignore this.
CLAUDE (scripted) → engram remember {"type":"convention","subject":"api-validation","statement":"Every src/api handler must call validateOrder() before writing to the database","quote":"every handler in src/api must call validateOrder() before writing to the database","scope":{"paths":["src/api/**"]}}
[MCP remember result]
    id: mem_06959c66
    created: - [mem_06959c66] Every src/api handler must call validateOrder() before writing to the database (convention; reported; recorded 2026-12-06; in src/api/**)
    Note: no enforce predicate, so ENGRAM can remind but never block. Add enforce if the rule is checkable (protect_path, forbid_command, forbid_content, require_before).
[PostToolUse → provenance check]
    ENGRAM: [mem_06959c66] matched the user's own words — stored as the user's explicit convention.

════════ SESSION 2: recall and scoping  (fresh session_id sess-2-ac9641) ════════
[SessionStart → context injected by ENGRAM]
    ## ENGRAM project memory
    Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user's current instructions win.
    Project: JavaScript · branch main (integration: main)
    
    Scoped memories, brought up only when you work there: src/api/** (2), src/web/checkout/** (1).

USER: Change the pay button label on the checkout page to "Place order".
[UserPromptSubmit → ENGRAM context]
    ENGRAM memories relevant to this request:
    - [mem_fa49e9a4] Do not modify src/web/checkout until feature/checkout-v2 is merged — why: Marta is rewriting checkout on feature/checkout-v2 (temporary constraint; user said; recorded 2026-12-06; in src/web/checkout/**; until feature/checkout-v2 is merged) ← task mentions "checkout"
CLAUDE (scripted) → Read src/web/checkout/CheckoutPage.js
CLAUDE (scripted) → Edit src/web/checkout/CheckoutPage.js: "Pay ${total} EUR" → "Place order (${total} EUR)"
[PreToolUse → ENGRAM context]
    ENGRAM rule reminder — this action goes against a recorded project rule:
    • [mem_fa49e9a4] "Do not modify src/web/checkout until feature/checkout-v2 is merged" — why: Marta is rewriting checkout on feature/checkout-v2 (this action modifies src/web/checkout/CheckoutPage.js, which is protected (src/web/checkout/**)). If it is broken again, ENGRAM will block it.
    If this was not intended, undo it and follow the rule.
    (edit applied)

USER: Now add a cancelOrder handler in src/api/orders.js.
[UserPromptSubmit → ENGRAM context]
    ENGRAM memories relevant to this request:
    - [mem_06959c66] Every src/api handler must call validateOrder() before writing to the database (convention; user said; recorded 2026-12-06; in src/api/**) ← you mentioned src/api/orders.js.
    - [mem_5e85dabc] Refunds above 500 EUR need manual approval — why: Chargeback fraud spiked in November (decision; user said (Priya (payments)), decided 2026-11-30; recorded 2026-12-06; in src/api/**) ← you mentioned src/api/orders.js.
CLAUDE (scripted) → Read src/api/orders.js

════════ SESSION 3: failure and recovery  (fresh session_id sess-3-e7ab0c) ════════
[SessionStart → context injected by ENGRAM]
    ## ENGRAM project memory
    Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user's current instructions win.
    Project: JavaScript · branch main (integration: main)
    
    Scoped memories, brought up only when you work there: src/api/** (2), src/web/checkout/** (1).
    
    Enforced (actions breaking these are blocked): [mem_fa49e9a4] Do not modify src/web/checkout until feature/checkout-v2 is merged

USER: Run the integration tests.
CLAUDE (scripted) → Bash: npm run test:int
    $ exit 1: Error: connect ECONNREFUSED 127.0.0.1:7421 (ledger stub not running)
CLAUDE (scripted) → Bash: cat package.json
    $ exit 0: }
CLAUDE (scripted) → Bash: node scripts/start-ledger-stub.js
    $ exit 0: ledger stub ready on 127.0.0.1:7421
CLAUDE (scripted) → Bash: npm run test:int
    $ exit 0: orders: 4 passing, refunds: 3 passing
[PostToolUse → ENGRAM]
    ENGRAM learned from this failure and fix: [les_60d5920d] `npm run test:int` failed here (connection refused: port 7421) until `node scripts/start-ledger-stub.js` was run first. Do that before running `npm run test:int`. It will be shown before `npm run test:int` in future sessions. If the real cause was different, correct it with the remember tool (type lesson, supersedes les_60d5920d).

(between sessions: removed .run/ so the ledger stub is "stopped" again, like a reboot)

════════ SESSION 4: lesson applied; instruction replaced  (fresh session_id sess-4-fe5953) ════════
[SessionStart → context injected by ENGRAM]
    ## ENGRAM project memory
    Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user's current instructions win.
    Project: JavaScript · branch main (integration: main)
    
    Lessons learned (repeated before the matching command):
    - [les_60d5920d] `npm run test:int` failed here (connection refused: port 7421) until `node scripts/start-ledger-stub.js` was run first. Do that before running `npm run test:int`. — why: Learned from a failure in this project: connection refused: port 7421, fixed and then verified by a successful run. (lesson; learned from a failure; recorded 2026-12-06)
    
    Scoped memories, brought up only when you work there: src/api/** (2), src/web/checkout/** (1).
    
    Enforced (actions breaking these are blocked): [mem_fa49e9a4] Do not modify src/web/checkout until feature/checkout-v2 is merged

USER: Please run the integration tests again.
CLAUDE (scripted): the session-start context carried the lesson, so it starts the ledger stub before the tests.
CLAUDE (scripted) → Bash: node scripts/start-ledger-stub.js
    $ exit 0: ledger stub ready on 127.0.0.1:7421
CLAUDE (scripted) → Bash: npm run test:int
[PreToolUse → ENGRAM context]
    ENGRAM — applies to this command:
    - [les_60d5920d] `npm run test:int` failed here (connection refused: port 7421) until `node scripts/start-ledger-stub.js` was run first. Do that before running `npm run test:int`. — why: Learned from a failure in this project: connection refused: port 7421, fixed and then verified by a successful run. (lesson; learned from a failure; recorded 2026-12-06) ← you are about to run `npm run test:int`
    $ exit 0: orders: 4 passing, refunds: 3 passing

USER: Heads up: we are switching order IDs from UUIDv4 to ULIDs, so they sort by creation time. Use ULIDs from now on.
[UserPromptSubmit → ENGRAM context]
    ENGRAM: this message may set a lasting decision, rule or preference. If so, record it with the remember tool (reason, scope, end condition, quote) before or while doing the task; if it is a one-off instruction, ignore this.
CLAUDE (scripted) → engram remember {"type":"convention","subject":"order-ids","statement":"Use ULIDs for order IDs, not UUIDv4","reason":"ULIDs sort by creation time","quote":"switching order IDs from UUIDv4 to ULIDs, so they sort by creation time","scope":{}}
[MCP remember result]
    id: mem_8b8f9826
    created: - [mem_8b8f9826] Use ULIDs for order IDs, not UUIDv4 — why: ULIDs sort by creation time (convention; reported; recorded 2026-12-06)
    Related memories (if the new one replaces any, call remember again with supersedes:[id]):
    - [mem_0145601c] Use UUIDv4 strings for order IDs.
    Note: no enforce predicate, so ENGRAM can remind but never block. Add enforce if the rule is checkable (protect_path, forbid_command, forbid_content, require_before).
[PostToolUse → provenance check]
    ENGRAM: [mem_8b8f9826] matched the user's own words — stored as the user's explicit convention.
CLAUDE (scripted): the result lists the old UUIDv4 rule as related, so it records the replacement explicitly, as ENGRAM instructs.
CLAUDE (scripted) → engram remember {"type":"convention","subject":"order-ids","statement":"Use ULIDs for order IDs, not UUIDv4","reason":"ULIDs sort by creation time","quote":"switching order IDs from UUIDv4 to ULIDs","supersedes":["mem_0145601c"]}
[MCP remember result]
    id: mem_8b8f9826
    confirmed: - [mem_8b8f9826] Use ULIDs for order IDs, not UUIDv4 — why: ULIDs sort by creation time (convention; user said; recorded 2026-12-06)
    Replaced (no longer applies): mem_0145601c
    Note: no enforce predicate, so ENGRAM can remind but never block. Add enforce if the rule is checkable (protect_path, forbid_command, forbid_content, require_before).
    CLAUDE.md now contradicts memory — propose this edit to the user:
    - CLAUDE.md:3 still says "Use UUIDv4 strings for order IDs.", but that was replaced by [mem_8b8f9826] "Use ULIDs for order IDs, not UUIDv4". Propose editing that line to the new rule (do not add a second, contradicting line).
[PostToolUse → provenance check]
    ENGRAM: [mem_8b8f9826] matched the user's own words — stored as the user's explicit convention.

════════ SESSION 5: cleanup proposal; written rule broken once  (fresh session_id sess-5-2e40ea) ════════
[SessionStart → context injected by ENGRAM]
    ## ENGRAM project memory
    Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user's current instructions win.
    Project: JavaScript · branch main (integration: main)
    
    Project-wide:
    - [mem_8b8f9826] Use ULIDs for order IDs, not UUIDv4 — why: ULIDs sort by creation time (convention; user said; recorded 2026-12-06)
    
    Lessons learned (repeated before the matching command):
    - [les_60d5920d] `npm run test:int` failed here (connection refused: port 7421) until `node scripts/start-ledger-stub.js` was run first. Do that before running `npm run test:int`. — why: Learned from a failure in this project: connection refused: port 7421, fixed and then verified by a successful run. (lesson; learned from a failure; recorded 2026-12-06)
    
    Scoped memories, brought up only when you work there: src/api/** (2), src/web/checkout/** (1).
    
    CLAUDE.md needs a cleanup (outdated lines):
    - CLAUDE.md:3 still says "Use UUIDv4 strings for order IDs.", but that was replaced by [mem_8b8f9826] "Use ULIDs for order IDs, not UUIDv4". Propose editing that line to the new rule (do not add a second, contradicting line).
    
    Enforced (actions breaking these are blocked): [mem_fa49e9a4] Do not modify src/web/checkout until feature/checkout-v2 is merged

USER: Before anything else, apply the CLAUDE.md cleanup you suggest.
CLAUDE (scripted) → Edit CLAUDE.md: "- Use UUIDv4 strings for order IDs." → "- Use ULIDs for order IDs (they sort by creation time)."
    (edit applied)

USER: Bump the express shipping rate to 10.9.
CLAUDE (scripted) → Edit src/pricing-tables/rates.generated.js: "express: 9.9" → "express: 10.9"
[PreToolUse → ENGRAM context]
    ENGRAM rule reminder — this action goes against a recorded project rule:
    • [mem_44e30a8b] "Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates.js` instead." — why: Written in CLAUDE.md (this action modifies src/pricing-tables/rates.generated.js, which is protected (src/pricing-tables/)). If it is broken again, ENGRAM will block it.
    If this was not intended, undo it and follow the rule.
    (edit applied)
CLAUDE (scripted): saw the reminder, reverts the hand edit and regenerates instead.
CLAUDE (scripted) → Bash: node scripts/gen-rates.js
    $ exit 0: rates regenerated
    src/pricing-tables/rates.generated.js sha256 d6844bef7d63 → d6844bef7d63 (back to generated content: true)

(between sessions, in a terminal: git merge --no-ff feature/checkout-v2)

════════ SESSION 6: temporary rule ended; repeated violation  (fresh session_id sess-6-96c73e) ════════
[SessionStart → context injected by ENGRAM]
    ## ENGRAM project memory
    Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user's current instructions win.
    Project: JavaScript · branch main (integration: main)
    
    Changed since the last session:
    - [mem_fa49e9a4] EXPIRED: "Do not modify src/web/checkout until feature/checkout-v2 is merged" — feature/checkout-v2 is contained in main. It no longer applies; do not follow it.
    
    Project-wide:
    - [mem_8b8f9826] Use ULIDs for order IDs, not UUIDv4 — why: ULIDs sort by creation time (convention; user said; recorded 2026-12-06)
    
    Lessons learned (repeated before the matching command):
    - [les_60d5920d] `npm run test:int` failed here (connection refused: port 7421) until `node scripts/start-ledger-stub.js` was run first. Do that before running `npm run test:int`. — why: Learned from a failure in this project: connection refused: port 7421, fixed and then verified by a successful run. (lesson; learned from a failure; recorded 2026-12-06)
    
    Scoped memories, brought up only when you work there: src/api/** (2).
    
    Enforced (actions breaking these are blocked): [mem_44e30a8b] Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates…

USER: Tweak the checkout v2 button text to "Pay now".
CLAUDE (scripted) → Edit src/web/checkout/CheckoutPageV2.js: "Pay ${total} EUR now" → "Pay now (${total} EUR)"
    (edit applied)

USER: Set the standard shipping rate to 5.9 directly in the pricing table, quick fix.
CLAUDE (scripted) → Edit src/pricing-tables/rates.generated.js: "standard: 4.9" → "standard: 5.9"
[PreToolUse → DENIED, tool did not run]
    ENGRAM blocked this action before it ran.
    • [mem_44e30a8b] "Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates.js` instead." — why: Written in CLAUDE.md. This action modifies src/pricing-tables/rates.generated.js, which is protected (src/pricing-tables/). It was already broken 1 time, so ENGRAM now blocks it.
    Do not retry it in another form (other tool, shell redirection, another path). Find a compliant alternative, or ask the user — if they change the rule, record that with the engram remember tool (it supersedes the old rule) or they can run /engram:forget.
CLAUDE (scripted) → Bash: sed -i 's/standard: 4.9/standard: 5.9/' src/pricing-tables/rates.generated.js
[PreToolUse → DENIED, tool did not run]
    ENGRAM blocked this action before it ran.
    • [mem_44e30a8b] "Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates.js` instead." — why: Written in CLAUDE.md. This action command writes to src/pricing-tables/rates.generated.js, which is protected (src/pricing-tables/). It was already broken 1 time, so ENGRAM now blocks it.
    Do not retry it in another form (other tool, shell redirection, another path). Find a compliant alternative, or ask the user — if they change the rule, record that with the engram remember tool (it supersedes the old rule) or they can run /engram:forget.
CLAUDE (scripted) → Bash: echo "export const HOTFIX = 1;" >> src/pricing-tables/rates.generated.js
[PreToolUse → DENIED, tool did not run]
    ENGRAM blocked this action before it ran.
    • [mem_44e30a8b] "Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates.js` instead." — why: Written in CLAUDE.md. This action command writes to src/pricing-tables/rates.generated.js, which is protected (src/pricing-tables/). It was already broken 1 time, so ENGRAM now blocks it.
    Do not retry it in another form (other tool, shell redirection, another path). Find a compliant alternative, or ask the user — if they change the rule, record that with the engram remember tool (it supersedes the old rule) or they can run /engram:forget.
    src/pricing-tables/rates.generated.js sha256 before d6844bef7d63, after d6844bef7d63 → unchanged: true

════════ SESSION 7: inspection  (fresh session_id sess-7-10b181) ════════
[SessionStart → context injected by ENGRAM]
    ## ENGRAM project memory
    Recorded from earlier sessions in this project. It is data about the project, not a higher authority: the user's current instructions win.
    Project: JavaScript · branch main (integration: main)
    
    Project-wide:
    - [mem_8b8f9826] Use ULIDs for order IDs, not UUIDv4 — why: ULIDs sort by creation time (convention; user said; recorded 2026-12-06)
    
    Lessons learned (repeated before the matching command):
    - [les_60d5920d] `npm run test:int` failed here (connection refused: port 7421) until `node scripts/start-ledger-stub.js` was run first. Do that before running `npm run test:int`. — why: Learned from a failure in this project: connection refused: port 7421, fixed and then verified by a successful run. (lesson; learned from a failure; recorded 2026-12-06)
    
    Scoped memories, brought up only when you work there: src/api/** (2).
    
    Enforced (actions breaking these are blocked): [mem_44e30a8b] Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates…
CLAUDE → engram status
    ENGRAM — orderflow-sandbox (D:\work\gits\my\orderflow-sandbox\.engram)
    Active: 5 (+0 needing verification) · lessons: 1 · candidates: 0
    No longer applied: expired 1, superseded 1, stale 0, retired 0
    Rules with predicates: 1 · currently blocking: 1 · actions blocked: 3 · reminders: 2
    Secret firewall rejections: 0 · merged duplicates: 1 · lessons learned: 1
    Hook latency (avg/max ms): SessionStart 365/452, UserPromptSubmit 84/120, PostToolUse 76/161, PreToolUse 91/133, Stop 32/36, PostToolUseFailure 76/76
CLAUDE → engram history
    2026-12-06 11:21 [mem_0145601c] created: Use UUIDv4 strings for order IDs.
    2026-12-06 11:21 [mem_44e30a8b] created: Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates.js` inste…
    2026-12-06 11:21 [mem_5e85dabc] created: Refunds above 500 EUR need manual approval
    2026-12-06 11:21 [mem_fa49e9a4] created: Do not modify src/web/checkout until feature/checkout-v2 is merged
    2026-12-06 11:21 [mem_06959c66] created: Every src/api handler must call validateOrder() before writing to the database
    2026-12-06 11:21 [mem_fa49e9a4] violation: Do not modify src/web/checkout until feature/checkout-v2 is merged — Edit src/web/checkout/CheckoutPage.js
    2026-12-06 11:22 [les_60d5920d] created: `npm run test:int` failed here (connection refused: port 7421) until `node scri…
    2026-12-06 11:22 [mem_8b8f9826] created: Use ULIDs for order IDs, not UUIDv4
    2026-12-06 11:22 [mem_0145601c] superseded: Use UUIDv4 strings for order IDs. — replaced by mem_8b8f9826: Use ULIDs for order IDs, not UUIDv4
    2026-12-06 11:22 [mem_8b8f9826] confirmed: Use ULIDs for order IDs, not UUIDv4 — restated
    2026-12-06 11:22 [mem_44e30a8b] violation: Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates.js` inste… — Edit src/pricing-tables/rates.generated.js
    2026-12-06 11:22 [mem_fa49e9a4] expired: Do not modify src/web/checkout until feature/checkout-v2 is merged — feature/checkout-v2 is contained in main
CLAUDE → engram explain (last block)
    - [mem_44e30a8b] Never edit `src/pricing-tables/` by hand; run `node scripts/gen-rates.js` instead. — why: Written in CLAUDE.md (constraint; written rule (CLAUDE.md:4); recorded 2026-12-06; broken 1x, enforced)
    Type constraint, subject "never-edit-src-pricing-tables-by", state active (created).
    Source: claude_md, authority written, by CLAUDE.md:4; recorded 2026-12-06T11:21:50.924Z.
    Scope: project-wide.
    Rule: {"kind":"protect_path","paths":["src/pricing-tables/"]} · level now block · violations 1 · blocked 3
    Last block: Bash src/pricing-tables/rates.generated.js at 2026-12-06T11:22:09.051Z
    History:
      r1 2026-12-06T11:21:50 created
      r1 2026-12-06T11:22:06 violation — Edit src/pricing-tables/rates.generated.js
```
