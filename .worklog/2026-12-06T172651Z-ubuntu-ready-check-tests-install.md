**Their words:**

Done, update ran

**What I did:**

- The WSL update was still installing when I first checked (my call failed with MSI code 1618). Once it finished, WSL was 3.0.5 and Ubuntu (26.04.1 LTS) ran commands. There is a warning that the WSL NAT network overlaps Docker's default network; GitHub and nodejs.org were still reachable.
- Inside Ubuntu, as root: installed Node.js v22.23.5 from nodejs.org (latest-v22.x tarball, SHA-256 checked against SHASUMS256.txt) and created a regular user `dev`. In `/etc/wsl.conf` I made `dev` the default user and set `appendWindowsPath=false`, so the Windows npm isn't found by mistake; I kept a backup of the old file. Git 2.53 was already there.
- As `dev`: installed Claude Code 2.1.337 with the official installer (claude.ai/install.sh), into a fresh `~/.claude` with no plugins of mine.
- Public `main` is still `ed10c6e10e3a16fd9f917ac75e70fa572ab6df66`. In a fresh clone in `~/qa/engram`: `./check` passed every item and exited 0 (plugin valid, 50 files, README 197 lines, 22 entries, no secrets, nothing private). `npm test` in `solution/`: 57/57 pass, 0 fail.
- Clean install from public GitHub: `claude plugin marketplace add dmytro-bei/engram` and `claude plugin install engram@never-say-it-twice` both succeeded. The plugin shows as enabled at user scope, version 1.0.0, git SHA ed10c6e. I have not yet checked that it loads in a live session: that needs them to sign in to Claude inside Ubuntu.
- The plugin, their working copy, and docker-desktop were not touched. Nothing committed or pushed.

**Files changed:**

- `.worklog/2026-12-06T172651Z-ubuntu-ready-check-tests-install.md` (this entry)

**Where it stands:** waiting for them to sign in to Claude in Ubuntu so I can check the installed plugin loads, then run the ./try-plugin behaviours.
