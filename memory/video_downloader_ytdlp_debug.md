---
name: video-downloader-ytdlp-debug
description: Temporary yt-dlp full-output file dump in MediaJobs for diagnosing download/mux issues
metadata:
  type: project
---

When Video Downloader hits opaque yt-dlp failures (audio gaps, missing tracks, merge/mux oddities), a short-lived debug dump next to the download folder works well.

**Pattern (do not leave committed):** in `extensions/video-downloader/media-jobs.ts` around the `core.shell.spawn(deps.ytdlp, step.args)` path:

1. Buffer every `onData` chunk plus the argv line (`$ yt-dlp …`).
2. On `onClose`, append `[exit ${code}]` and `core.fs.writeFile` to  
   `${deps.dir}/.nuxy-debug-${job.id}-step${job.stepIndex}.log`.
3. Reproduce the bad download, read the log, then **remove** the dump before committing.

**Why:** Progress parsing only keeps destination/progress lines; the full stderr/stdout is what shows format selection, warnings, and postprocessor errors.

**How to apply:** Re-add this temporary instrumentation when debugging yt-dlp behavior; never ship it in main.
