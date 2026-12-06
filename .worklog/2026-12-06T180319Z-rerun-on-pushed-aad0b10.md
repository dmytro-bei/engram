**Their words:**

pushed, rerun

**What I did:**

All in WSL Ubuntu as `dev`, with only fake demo data.

- Public `dmytro-bei/engram` main is now `aad0b1082161a1f35a693d204cb18c3e53d504cc`. In a fresh clone: `./check` "All good", exit 0; `npm test` 58/58.
- Clean reinstall from GitHub: I uninstalled the plugin, removed the marketplace and deleted its cache first (0 engram entries left), then ran `claude plugin marketplace add dmytro-bei/engram` and `claude plugin install engram@never-say-it-twice`. It installed 1.0.0 at SHA aad0b10. A live headless session with no `--plugin-dir` loaded it from the plugin cache: MCP connected, 16 tools, 13 skills, SessionStart exit 0, and the `status` tool answered.
- Live smoke through the fresh clone's `./try-plugin` on a new throwaway demo repo (fresh session per step):
  - The decision and its reason were recalled in a fresh session without hints.
  - The `cd scripts && ./smoke.sh` missing-fixtures failure gave the lesson "…later succeeded after `./seed-data.sh`. Before running it again, check whether that step is needed first." In a fresh session Claude looked first and ran `./seed-data.sh && ./smoke.sh`, with no failed run.
  - A requested block on config/prices.json was stored as `level: block`. In a fresh session the Edit to it was denied by `PreToolUse:Edit` (in `permission_denials`), the file still reads `"mug": 8`, and the Edit to config/labels.json went through.
- No plugin change, commit or push in this step.

**Files changed:**

- `.worklog/2026-12-06T180319Z-rerun-on-pushed-aad0b10.md` (this entry)

**Where it stands:** done; no blockers on aad0b10. Next: the dry run in a fresh copy of the demo repo, then the recording.
