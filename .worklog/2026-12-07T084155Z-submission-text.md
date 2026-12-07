# Submission form text

**Their words:**
I need a short sumary and full description to fill up submission data and also
Plugin folder
Where .claude-plugin/plugin.json sits in your repo. Leave empty if it's in solution/.

Does your plugin call a model or the network?*
We read every entry before we run it on our account.

**What I did:**
I located the plugin manifest (it is at `solution/.claude-plugin/plugin.json`), read the README and package.json, and searched `src/`, `bin/` and `hooks/` for network or model calls. The only child-process use is local `git` (`src/core/git.mjs`); no fetch, sockets or model SDK. From that I drafted a short summary, a full description, the plugin-folder answer (leave empty) and the network/model answer (no) for the form, in my reply.

**Files changed:**
none (this log entry only)

**Where it stands:**
Done; text is in the reply for them to paste into the form.
