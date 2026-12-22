# ENGRAM

A Claude Code plugin: project memory kept by hooks, an MCP server and a CLI. The plugin is `solution/`; this repo is also its marketplace (`.claude-plugin/marketplace.json`, plugin `engram`). `./try-plugin <folder>` runs it against another project without installing it.

- Zero dependencies: Node standard library only, plain ES modules (`.mjs`), Node 18.17 or newer. Do not add a package, a build step or TypeScript. Why: it must work right after `/plugin install`, offline, with nothing to build (`solution/docs/decisions/0001-runtime-and-storage.md`).
- Run the tests with `cd solution && npm test` before every commit, and `./check` before a push. A new behaviour gets a hook-level test in `solution/tests/` that drives `src/hooks/run.mjs` the way Claude Code does.
- Everything written under a project's `.engram/` goes through `safeWriteJson` or `safeWriteText` in `solution/src/core/store.mjs`. A value that looks like a secret refuses the whole write; it is never cut out or masked.
- `solution/src/core/instructions.mjs` is the only code that edits a user's `CLAUDE.md`, `AGENTS.md` or `.claude/rules/`. It changes one line in place, or the span between the `engram:start` and `engram:end` markers, and nothing else.
- ENGRAM never calls a model and never opens a network connection. Git is used for local read-only queries only: no `fetch`, `commit`, `add` or `push` from plugin code.
- Test fixtures never contain a real-looking token in one piece: build it from parts (`['ghp_', '…'].join('')`), or `./check` fails the repo.
- When behaviour changes, update `README.md` and `solution/docs/` in the same commit, and bump `version` in both `solution/.claude-plugin/plugin.json` and `solution/package.json`.
- Push to the `engram` remote (`dmytro-bei/engram`). `origin` is the hackathon starter: never push there.
