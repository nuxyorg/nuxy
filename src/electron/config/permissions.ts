import type { ExtensionManifest, ExtensionPermission, IpcResult } from '@nuxyorg/core'
import { HostChannel } from '@nuxyorg/core'

const HOST_CHANNEL_PERMISSION: Partial<Record<string, ExtensionPermission>> = {
  [HostChannel.CLIPBOARD_READ]: 'clipboard',
  [HostChannel.CLIPBOARD_WRITE]: 'clipboard',
  [HostChannel.CLIPBOARD_WRITE_FILES]: 'clipboard',
  [HostChannel.CLIPBOARD_READ_FILES]: 'clipboard',
  [HostChannel.CLIPBOARD_READ_IMAGE]: 'clipboard',
  [HostChannel.CLIPBOARD_WRITE_IMAGE]: 'clipboard',
  [HostChannel.CLIPBOARD_IMAGE_SIGNATURE]: 'clipboard',
  [HostChannel.CLIPBOARD_READ_TEXT_INFO]: 'clipboard',

  [HostChannel.STORAGE_READ]: 'storage',
  [HostChannel.STORAGE_WRITE]: 'storage',
  [HostChannel.MEDIA_GET_NOW_PLAYING]: 'media',
  [HostChannel.MEDIA_CONTROL]: 'media',
  [HostChannel.MEDIA_GET_ARTWORK]: 'media',
  [HostChannel.MEDIA_LIST_PLAYERS]: 'media',

  [HostChannel.FS_FILE_EXISTS]: 'fs',
  [HostChannel.FS_CACHE_DIR]: 'fs',

  [HostChannel.NOTIFICATION_SHOW]: 'notifications',
  [HostChannel.NOTIFICATION_CLOSE]: 'notifications',

  [HostChannel.ISLAND_SHOW]: 'island',
  [HostChannel.ISLAND_DISMISS]: 'island',
  [HostChannel.ISLAND_SET_STATUS]: 'island',
  [HostChannel.ISLAND_SET_LIVE]: 'island',

  [HostChannel.ELEVATE_RUN]: 'elevate',
  [HostChannel.ELEVATE_STATUS]: 'elevate',
  // Opening a password-free admin window for every `elevate` extension is a separate grant.
  [HostChannel.ELEVATE_START]: 'elevate.session',
  [HostChannel.ELEVATE_STOP]: 'elevate.session',
}

/** Default when manifest omits permissions (backward compatible). */
export function effectivePermissions(manifest: ExtensionManifest): ExtensionPermission[] {
  if (manifest.permissions && manifest.permissions.length > 0) {
    return manifest.permissions
  }
  return ['storage']
}

export function assertHostPermission(
  manifest: ExtensionManifest,
  channel: string
): IpcResult | null {
  const required = HOST_CHANNEL_PERMISSION[channel]
  if (!required) return null

  const granted = effectivePermissions(manifest)
  if (!granted.includes(required)) {
    return {
      success: false,
      error: `Permission denied: ${required}`,
      code: 'PERMISSION_DENIED',
    }
  }
  return null
}
