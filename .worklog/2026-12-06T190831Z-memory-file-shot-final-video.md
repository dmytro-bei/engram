**Their words:**

[pasted: request to add a 5–8 s shot of the real .engram/MEMORY.md from the same tiny-shop run right after the SQLite recall, with a caption like "Saved locally in .engram/MEMORY.md" in the existing style; keep the rest; use the real entry, no secrets or unrelated data; export as a new D:\films\engram-demo-final.mp4 without overwriting; check readability, under 3 minutes, plays to the end; report path, duration, timestamp; no upload or submission — about 9 lines]

**What I did:**

- Found `~/tiny-shop/.engram/MEMORY.md` in WSL, written by Engram at 19:46:30 during the recorded take (same run; the session ids match the video). It holds only invented demo entries: three AGENTS.md rules, the prices.json rule and the SQLite decision `mem_79c00251` with its reason. No secrets.
- Rendered a 7 s still in the video's layout. The file's exact bytes are read from disk with ffmpeg's drawtext. Long lines are wrapped to fit, and nothing is retyped. The path bar reads `~/tiny-shop/.engram/MEMORY.md`, and the SQLite entry is highlighted in green. The caption is "Saved locally in .engram/MEMORY.md", and the footer marks it as a still shot of the file. A SHA-256 check confirmed the file was unchanged by the render.
- Spliced it in between the recall answer and step 5. The rest of the captioned take is as before. My first export failed on a pixel-aspect mismatch and left an empty `engram-demo-final.mp4`. I deleted that empty file, fixed the mismatch and exported again.
- Checks: 93.5 s, 1920×1080, 2805 frames. A full decode reached the end without errors. I viewed frames before, during and after the shot and the last frame: the shot text is readable, and the block and label edit are unchanged. The original recording and `engram-demo-captioned.mp4` are untouched.

**Files changed:**

- `[removed]\engram-demo-final.mp4` (new, outside the repo)
- `.worklog/2026-12-06T190831Z-memory-file-shot-final-video.md` (this entry)

**Where it stands:** done. The final video is 1:33, and the new shot runs 1:03–1:10. Nothing uploaded or submitted. Work-log entries since 2026-12-06T175920Z are not committed.
