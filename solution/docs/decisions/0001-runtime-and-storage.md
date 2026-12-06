# ADR 0001: zero-dependency Node.js, JSON store per project

Status: accepted, 2026-12-06

## Context

The plugin must work right after `/plugin install` on an evaluator's macOS or Linux machine, with no personal setup, no API keys and no services. Hooks run as fresh processes on every event, so startup cost matters. The brief suggested TypeScript, Zod, SQLite/FTS5, Graphology and the MCP SDK.

## Decision

- **Plain JavaScript ES modules on Node ≥ 18.17, standard library only.** No `npm install` step, nothing to compile, nothing native. Judges can read the source as it runs.
- **One JSON document per project** (`<project>/.engram/memory.json`), written atomically under a lock file, with a backup copy. Expected size: tens to a few hundred records, so a full read per hook takes a few ms.
- **Hand-written schema validation** (allowlist + limits) instead of Zod.
- **Lexical + scope ranking** instead of FTS5/embeddings.
- **A hand-written MCP stdio server** (JSON-RPC, three methods) instead of the SDK.
- **No model calls from the plugin.** The running Claude session does the semantic extraction through the `remember` tool.

## Consequences

- `+` Install is instant and works offline. Nothing can fail to build. Supply-chain surface is zero.
- `+` Every persisted byte flows through one function, which makes the secret gate easy to audit.
- `−` No semantic similarity: near-duplicates are found by token and bigram overlap; recall from prompts depends on shared words. Path scope and command triggers do not.
- `−` JSON does not scale to very large stores; a decay rule and the context budget keep it small. SQLite (`node:sqlite`) would be the upgrade path once it is stable in the Node versions evaluators run.
- `−` Requires Node on `PATH`. Claude Code's native installer does not ship one. Documented as a requirement.
