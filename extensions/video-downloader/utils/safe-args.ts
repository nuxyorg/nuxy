/**
 * Allowlist for the user's extra yt-dlp arguments (the `extraArgs` setting).
 *
 * The setting lives in a file anyone running as this user can edit, and yt-dlp
 * options are powerful: `--exec` runs commands, `--config-locations` and
 * `--plugin-dirs` load code, `-o`/`-P`/`--cookies` write files anywhere. Only
 * options known to be harmless are passed through; anything else — including
 * options added in later yt-dlp releases — is refused until listed here.
 */

/** Options without a value. */
const FLAGS = new Set([
  '-4',
  '--force-ipv4',
  '-6',
  '--force-ipv6',
  '--no-playlist',
  '--yes-playlist',
  '--no-check-certificates',
  '--prefer-insecure',
  '--legacy-server-connect',
  '--geo-bypass',
  '--no-geo-bypass',
  '--prefer-free-formats',
  '--no-prefer-free-formats',
  '--check-formats',
  '--no-check-formats',
  '--embed-subs',
  '--no-embed-subs',
  '--embed-thumbnail',
  '--no-embed-thumbnail',
  '--embed-metadata',
  '--add-metadata',
  '--no-embed-metadata',
  '--embed-chapters',
  '--no-embed-chapters',
  '--write-subs',
  '--no-write-subs',
  '--write-auto-subs',
  '--no-write-auto-subs',
  '--no-cache-dir',
  '-i',
  '--ignore-errors',
  '--abort-on-error',
  '--no-abort-on-error',
  '--restrict-filenames',
  '--no-restrict-filenames',
  '--windows-filenames',
  '--no-windows-filenames',
  '--no-mtime',
  '--mtime',
  '--no-overwrites',
  '--force-overwrites',
  '--no-force-overwrites',
  '--hls-use-mpegts',
  '--no-hls-use-mpegts',
  '--live-from-start',
  '--no-live-from-start',
  '--skip-unavailable-fragments',
  '--abort-on-unavailable-fragments',
  '--no-sponsorblock',
  '--no-cookies-from-browser',
  '--mark-watched',
  '--no-mark-watched',
])

/** Options that take exactly one value. */
const VALUED = new Set([
  '--proxy',
  '--source-address',
  '--geo-verification-proxy',
  '--xff',
  '--impersonate',
  '--cookies-from-browser',
  '--user-agent',
  '--referer',
  '--add-header',
  '-r',
  '--limit-rate',
  '--throttled-rate',
  '-R',
  '--retries',
  '--fragment-retries',
  '--extractor-retries',
  '--file-access-retries',
  '--retry-sleep',
  '--socket-timeout',
  '--sleep-requests',
  '--sleep-interval',
  '--min-sleep-interval',
  '--max-sleep-interval',
  '--sleep-subtitles',
  '-N',
  '--concurrent-fragments',
  '--http-chunk-size',
  '--buffer-size',
  '--sub-langs',
  '--sub-format',
  '--convert-subs',
  '--merge-output-format',
  '--remux-video',
  '--recode-video',
  '--audio-format',
  '--audio-quality',
  '-S',
  '--format-sort',
  '--extractor-args',
  '--age-limit',
  '--max-filesize',
  '--min-filesize',
  '--wait-for-video',
  '-u',
  '--username',
  '-p',
  '--password',
  '-2',
  '--twofactor',
  '--video-password',
  '--ap-mso',
  '--ap-username',
  '--ap-password',
  '--sponsorblock-mark',
  '--sponsorblock-remove',
])

export type ExtraArgsCheck = { ok: true } | { ok: false; arg: string }

/** Whether every token is an allowed option (with its value); else the first offending one. */
export function checkExtraArgs(args: readonly string[]): ExtraArgsCheck {
  for (let i = 0; i < args.length; i++) {
    const token = args[i]
    // `--` or a bare value would make yt-dlp treat what follows as more URLs.
    if (token === '--' || !token.startsWith('-')) return { ok: false, arg: token }

    const eq = token.startsWith('--') ? token.indexOf('=') : -1
    const name = eq >= 0 ? token.slice(0, eq) : token

    if (FLAGS.has(name)) {
      if (eq >= 0) return { ok: false, arg: name }
      continue
    }
    if (VALUED.has(name)) {
      if (eq >= 0) continue
      const value = args[i + 1]
      // A value that looks like an option could hide one (`--proxy --exec`).
      if (value === undefined || value.startsWith('-')) return { ok: false, arg: name }
      i++
      continue
    }
    return { ok: false, arg: name }
  }
  return { ok: true }
}
