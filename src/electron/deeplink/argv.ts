import { buildQbittorrentAddDeeplink } from './torrent-target.js'

/**
 * Scans a process argv array for a deeplink URL, used for:
 *  - the initial launch argv (cold start via OS "open with")
 *  - `second-instance` event argv (Linux/Windows, since Nuxy is single-instance)
 *  - explicit `--open=nuxy://...` / `--open=magnet:...` flag handling
 *  - bare `magnet:` / http(s) `.torrent` / local `.torrent` paths from MIME handlers
 */
export function findDeeplinkUrlInArgv(argv: string[]): string | undefined {
  for (const arg of argv) {
    if (arg.startsWith('--open=')) {
      const value = arg.slice('--open='.length)
      if (value.startsWith('nuxy://')) return value
      const fromTorrent = buildQbittorrentAddDeeplink(value)
      if (fromTorrent) return fromTorrent
      continue
    }
    if (arg.startsWith('nuxy://')) return arg
    const fromTorrent = buildQbittorrentAddDeeplink(arg)
    if (fromTorrent) return fromTorrent
  }
  return undefined
}

/**
 * Whether `url` is marked as a background deeplink (`bg=1` in the query).
 * Senders of background traffic (e.g. the Beaver browser extension) set it so
 * the launcher and a cold start can tell it apart before any extension is
 * loaded. Dispatch itself relies on the manifest's `deeplinks.background`.
 */
export function isBackgroundDeeplinkUrl(url: string | undefined): boolean {
  if (!url?.startsWith('nuxy://')) return false
  try {
    return new URL(url).searchParams.get('bg') === '1'
  } catch {
    return false
  }
}

/**
 * Whether this process was started only to deliver a background deeplink.
 * Such a cold start must not bring Nuxy up: background traffic never starts
 * the app, so the caller exits right away.
 */
export function isBackgroundOnlyLaunch(argv: string[]): boolean {
  return isBackgroundDeeplinkUrl(findDeeplinkUrlInArgv(argv))
}
