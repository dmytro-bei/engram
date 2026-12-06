**Their words:**

[pasted: request to test the current dmytro-bei/engram main in a fresh Ubuntu WSL checkout (./check, full tests, clean install from public GitHub, six behaviours via ./try-plugin, AGENTS.md import, plain ls, secret scan), log the results, then guide a dry run and a recording under three minutes and list the Proxify submission links and checklist; no plugin changes, commits, pushes or uploads on my own; about 30 lines]

**What I did:**

- Checked WSL: only `docker-desktop` was registered (WSL 2.2.4). No Ubuntu distro.
- Ran `wsl --install -d Ubuntu --no-launch`. It said Ubuntu was already installed (the Store package was there but no distro was registered). Then I ran `ubuntu.exe install --root`, which reported success, and `Ubuntu` now shows in `wsl -l -v`.
- Every command inside Ubuntu fails with `Wsl/Service/E_UNEXPECTED`, even after `wsl --terminate Ubuntu`. I did not run `wsl --shutdown` or `wsl --update`, because they restart the WSL VM and stop Docker Desktop's backend, and the update may need admin. I asked them to run it.
- No checkout, ./check, tests, install check or behaviour tests have run yet. Nothing in the plugin repo or their working copy changed.

**Files changed:**

- `.worklog/2026-12-06T171726Z-wsl-ubuntu-setup-blocked.md` (this entry)

**Where it stands:** blocked. Waiting for them to update WSL and restart its VM so Ubuntu can run commands.
