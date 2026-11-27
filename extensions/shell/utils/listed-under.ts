import type { ExtensionManifest } from '@nuxyorg/core'

/**
 * Manifest `listedUnder`: an extension that belongs under a hub (e.g. Network Doctor under
 * PC Health) is left out of home, search, provider results and glance while the hub is
 * installed and enabled. It stays openable (hub rows, deeplinks, `openTool`); the hub
 * offers it in the omnibar itself. Only the listed extension can hide itself.
 */
export function withoutListedUnder<T extends { id: string; manifest?: ExtensionManifest }>(
  items: T[],
  installedIds: ReadonlySet<string>
): T[] {
  const hidden = (item: T) => {
    const hub = item.manifest?.listedUnder
    return typeof hub === 'string' && hub !== '' && hub !== item.id && installedIds.has(hub)
  }
  return items.some(hidden) ? items.filter((item) => !hidden(item)) : items
}
