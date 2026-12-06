**Their words:**

@"[removed]\record 2026-12-06 194741.mp4"

can you trim the beginning and the end to there only valuable info?

**What I did:**

- Looked through the silent take (878×964, 111.6 s, no usable audio) frame by frame and matched each step to a time.
- Wrote ASS captions: a title, a one-line tagline and a footer ("Invented demo repo · only Engram loaded (./try-plugin) · real time, no voice"), five numbered steps, each with one short line, and green ✓ results as they happen: decision saved, rule set to block, SQLite and its reason recalled after restart, prices.json edit blocked by the hook, labels.json edit allowed, Read confirms price still 8 and label "Big Mug".
- Rendered with ffmpeg in WSL to a 1920×1080 file: the recording on the left, captions on the right. The original file is unchanged.
- For the trim, I cut the first 9.5 s (empty prompt and start-up) and the last ~15 s (still screen after the summary). Then I removed the intro caption that would no longer show.
- My first trimmed render had broken characters (✓ and · garbled) because a PowerShell text replace read the file in the wrong encoding. I rewrote the caption file as UTF-8 and rendered it again. Then I viewed frames at 0, 40 and 85 s: the characters are correct, the text is readable, and no credentials, personal paths or notifications show up. Only the invented demo repo, "Claude Team" and a session id are visible.

**Files changed:**

- `[removed]\engram-demo-captioned.mp4` (new video, outside the repo)
- `.worklog/2026-12-06T185650Z-captioned-trimmed-video.md` (this entry)

**Where it stands:** the captioned, trimmed video is done (1:26, 1920×1080, about 3.5 MB, no audio). Waiting for them to watch it and upload; nothing uploaded or submitted by me. The work-log entries since 2026-12-06T175920Z are not committed.
