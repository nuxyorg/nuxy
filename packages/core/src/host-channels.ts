/** Kernel host-call channels — shared by worker proxy and main-process handlers. */
export const HostChannel = {
  CLIPBOARD_READ: 'clipboard:readText',
  CLIPBOARD_WRITE: 'clipboard:writeText',
  CLIPBOARD_READ_IMAGE: 'clipboard:readImage',
  CLIPBOARD_WRITE_IMAGE: 'clipboard:writeImage',
  /** Cheap identity of the clipboard image (null when there is none); see `imageSignature`. */
  CLIPBOARD_IMAGE_SIGNATURE: 'clipboard:imageSignature',
  /** Clipboard text plus whether a password manager marked it secret; see `readTextInfo`. */
  CLIPBOARD_READ_TEXT_INFO: 'clipboard:readTextInfo',
  STORAGE_READ: 'storage:read',
  STORAGE_WRITE: 'storage:write',
  MEDIA_GET_NOW_PLAYING: 'media:getNowPlaying',
  MEDIA_CONTROL: 'media:control',
  MEDIA_GET_ARTWORK: 'media:getArtwork',
  MEDIA_LIST_PLAYERS: 'media:listPlayers',
  BROKER_INVOKE: 'broker:invoke',
  CLIPBOARD_WRITE_FILES: 'clipboard:writeFiles',
  /** Absolute paths from a file-manager copy (`text/uri-list` / nautilus clipboard). */
  CLIPBOARD_READ_FILES: 'clipboard:readFiles',
  FS_FILE_EXISTS: 'fs:fileExists',
  FS_CACHE_DIR: 'fs:cacheDir',
  THEME_REGISTER: 'theme:register',
  ICONPACK_REGISTER: 'iconpack:register',
  IPC_BROADCAST: 'ipc:broadcast',
  REGISTRY_GET_CALLABLE_TOOLS: 'registry:getCallableTools',
  NOTIFICATION_SHOW: 'notifications:show',
  NOTIFICATION_CLOSE: 'notifications:close',
  ISLAND_SHOW: 'island:show',
  ISLAND_DISMISS: 'island:dismiss',
  ISLAND_SET_STATUS: 'island:setStatus',
  ISLAND_SET_LIVE: 'island:setLive',
  ELEVATE_RUN: 'elevate:run',
  ELEVATE_STATUS: 'elevate:status',
  ELEVATE_START: 'elevate:start',
  ELEVATE_STOP: 'elevate:stop',
} as const

export type HostChannelName = (typeof HostChannel)[keyof typeof HostChannel]
