/**
 * A yt-dlp `--newline` progress line: percent, then optional size and speed.
 * Fragmented downloads (HLS/DASH) print an estimated size as `of ~ 12.34MiB`.
 */
export const PROGRESS_RE =
  /\[download]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+)(Ki|Mi|Gi)B)?(?:\s+at\s+([\d.]+)(Ki|Mi|Gi)B\/s)?/
