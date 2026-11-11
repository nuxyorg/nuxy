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
