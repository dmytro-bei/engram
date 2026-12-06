**Their words:**

ive cloned hackaton repo here

never-say-it-twice

https://github.com/proxify-hackathons/never-say-it-twice-starter.git

[pasted: the ENGRAM build brief — role, six jobs, architecture, memory model, secret firewall, policy enforcement, tests, docs and demo requirements, about 1000 lines]

**What I did:**

- I read the challenge README, CLAUDE.md, the check and try-plugin scripts and the manifests. Two helper agents read the official Claude Code hooks and plugins reference pages for me and reported the event names, input fields and output formats; I built the hooks to those formats.
- I built ENGRAM in `solution/` as a zero-dependency Node plugin: hooks (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PostToolUseFailure, Stop), a bundled MCP server with a `remember` tool and inspection tools, 12 skills, a librarian agent, and an `engram` CLI.
- The core pieces: a secret firewall that every write goes through (reject, never redact; also compares against .env and env-var values held in memory only), a per-project store in `.engram/` with locking and atomic writes, dedup/supersede, end conditions (date, branch merged, file, dependency), staleness when code moves, scoped retrieval, failure-to-lesson learning, and progressive blocking of rules that keep getting broken.
- I wrote 33 tests (unit, 12+ end-to-end scenarios that drive the real hook script with hook-shaped JSON, and the MCP server over stdio). All 33 pass on this Windows machine. I measured hook latency with a benchmark script.
- I replaced the root README with product docs (linking the original spec) and wrote architecture, threat model, traceability, test report, demo script and an ADR under `solution/docs/`.
- I renamed the plugin to `engram` in both manifests and set the marketplace owner to the git user name.
- I made two local commits on main. I did not push anything.
- `./check`: no FAIL; WARN that Claude Code is not installed here (so `claude plugin validate` did not run) and, before this entry, no work-log entries.

**Files changed:** README.md, .claude-plugin/marketplace.json, solution/.claude-plugin/plugin.json, solution/.mcp.json, solution/.gitattributes, solution/package.json, solution/bin/engram, solution/hooks/hooks.json, solution/src/** (engine, hooks, mcp, cli, core, cognition, security), solution/skills/*/SKILL.md (12), solution/agents/librarian.md, solution/tests/*, solution/docs/*, this entry.

**Where it stands:** not finished. The plugin is built and its automated tests pass, but it has not run inside a real Claude Code session yet: there is no `claude` CLI on this machine, so `claude plugin validate`, `./try-plugin` and the live behaviour checks still need to happen on the author's macOS/Linux setup. The marketplace owner/repo in the README install command assumes the GitHub user `bey-dmitry` and should be checked before pushing.
