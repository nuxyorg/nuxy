import type { NowPlaying, MediaCommand, MediaControlOptions } from './media'
import type { IpcResult, ThemeDefinition, IconPackDefinition } from './types'
import type {
  NotificationOptions,
  NotificationShowResult,
  NotificationEvent,
} from './notifications'
import type {
  IslandOptions,
  IslandShowResult,
  IslandEvent,
  IslandStatus,
  IslandLive,
} from './island'
import type { DeeplinkPayload } from './deeplink'
import type { ElevateRunRequest, ElevateRunResult, ElevateStatus } from './elevate'

export type { NowPlaying, MediaCommand, MediaControlOptions } from './media'
export { MEDIA_COMMANDS } from './media'

export interface DbHandle {
  exec(sql: string): void
  prepare(sql: string): PreparedStatement
  close(): void
  function(name: string, fn: (...args: unknown[]) => unknown): void
}

export interface PreparedStatement {
  run(...args: unknown[]): void
  get(...args: unknown[]): Record<string, unknown> | undefined
  all(...args: unknown[]): Record<string, unknown>[]
}

export interface DirEntry {
  name: string
  isDir: boolean
}

/** One file of `core.fs.readMany`. */
export interface ReadManyEntry {
  path: string
  /** The file's text, or null when it could not be read (see `error`). */
  content: string | null
  /** Node error code (`ENOENT`, `EACCES`, `EISDIR`, `EINVAL`, …) when `content` is null. */
  error?: string
  /** True when the file was longer than `maxBytes` and only its start was read. */
  truncated?: boolean
}

export interface FileStat {
  isDir: boolean
  size: number
  mtimeMs: number
}

export interface SpawnHandle {
  onData(handler: (chunk: string) => void): void
  onClose(handler: (code: number | null) => void): void
  kill(signal?: string): void
  /** Writes to the child's stdin. Only present when spawned with `{ stdin: true }`. */
  write?(text: string): void
  /** Closes the child's stdin (EOF). Only present when spawned with `{ stdin: true }`. */
  end?(): void
}

export interface SpawnOptions {
  /**
   * Pipe the child's stdin so the handle gets `write` / `end` (an interactive CLI session,
   * or a secret handed over without putting it on the command line). Off by default: the
   * child then reads EOF at once instead of waiting for input.
   */
  stdin?: boolean
}

/** Metadata for an IPC handler invocation (cross-extension caller identity). */
export interface IpcInvokeContext {
  callerExtId?: string
}

export interface CoreContext {
  clipboard: {
    readText: () => Promise<string>
    /**
     * The clipboard text, and whether a password manager marked it secret
     * (`x-kde-passwordManagerHint: secret`, or `org.nspasteboard.ConcealedType`).
     * A secret's `text` is always `''`: it never leaves the main process. Clipboard
     * history and other watchers must read through this, never `readText`.
     */
    readTextInfo: () => Promise<{ text: string; concealed: boolean }>
    writeText: (text: string) => Promise<void>
    readImage: () => Promise<string | null>
    /**
     * A short string that changes when the clipboard image changes, or null when the
     * clipboard holds no image. Far cheaper than `readImage` (no PNG encoding, no data
     * URL): poll this, and call `readImage` only when it changes.
     */
    imageSignature: () => Promise<string | null>
    writeImage: (dataURL: string) => Promise<void>
    writeFiles: (paths: string[]) => Promise<void>
    /** Absolute paths from a file-manager copy, or `[]` when none. macOS/Windows: first file only. */
    readFiles: () => Promise<string[]>
  }
  fs: {
    fileExists: (path: string) => Promise<boolean>
    readDir: (path: string) => Promise<DirEntry[]>
    readFile: (path: string, encoding?: 'utf8') => Promise<string>
    readFileBinary: (path: string) => Promise<Uint8Array>
    /**
     * Reads many small files (`/proc`, `/sys`) in one call, in order. A file that cannot be
     * read gets an `error` instead of failing the call. At most 4096 paths; each file is cut
     * at `maxBytes` (default 64 KiB, at most 1 MiB). Needs the `fs` permission.
     */
    readMany: (paths: string[], opts?: { maxBytes?: number }) => Promise<ReadManyEntry[]>
    /** `mode` (e.g. `0o600`) is applied to new and existing files. */
    writeFile: (path: string, data: string | Uint8Array, opts?: { mode?: number }) => Promise<void>
    mkdir: (path: string, opts?: { recursive?: boolean; mode?: number }) => Promise<void>
    /** Creates a unique `0700` directory `<tmpdir>/<prefix>XXXXXX` and returns its path. */
    mkdtemp: (prefix: string) => Promise<string>
    /** Removes an empty directory. */
    rmdir: (path: string) => Promise<void>
    rename: (src: string, dest: string) => Promise<void>
    rm: (path: string) => Promise<void>
    stat: (path: string) => Promise<FileStat>
    homedir: () => string
    tmpdir: () => string
    /**
     * This extension's own cache directory (`~/.cache/nuxy/ext/<id>`, created
     * on first call). Media files in it (mp4, webm, jpg, png, webp) are
     * served to the frontend as `nuxy-ext://cache/<id>/<file name>`.
     */
    cacheDir: () => Promise<string>
  }
  db: {
    open: (name: string) => DbHandle
    /** Absolute path of the SQLite file `open(name)` uses (in the extension's data dir). */
    path: (name: string) => string
  }
  shell: {
    open: (pathOrUrl: string) => Promise<void>
    exec: (
      cmd: string,
      args: string[],
      opts?: { maxBuffer?: number }
    ) => Promise<{ stdout: string; stderr?: string; code: number }>
    spawn: (cmd: string, args: string[], opts?: SpawnOptions) => SpawnHandle
  }
  media: {
    getNowPlaying: () => Promise<NowPlaying | null>
    /** Sends a transport command. Resolves `false` when no player took it. */
    control: (command: MediaCommand, options?: MediaControlOptions) => Promise<boolean>
    /**
     * Artwork of the playing track (or of `options.source`'s track) as a small
     * square PNG data URL (96 px), ready for `core.island.setLive({ artwork })`.
     */
    getArtwork: (options?: MediaControlOptions) => Promise<string | null>
    /** Every player that reports a track, in bus order (each with its `source`). */
    listPlayers: () => Promise<NowPlaying[]>
  }
  storage: {
    read: <T>(file: string) => Promise<T | null>
    write: <T>(file: string, data: T) => Promise<void>
  }
  /** Desktop notifications. Requires the `notifications` permission. */
  notifications: {
    show: (options: NotificationOptions) => Promise<NotificationShowResult>
    /** Close a notification previously returned by `show`. */
    close: (id: string) => Promise<void>
    /** Subscribe to body clicks / action presses. Returns an unsubscribe function. */
    onAction: (listener: (event: NotificationEvent) => void) => () => void
  }
  /** Dynamic island (panel anchor surface). Requires the `island` permission. */
  island: {
    show: (options: IslandOptions) => Promise<IslandShowResult>
    /** Remove an activity previously returned by `show` (on screen or queued). */
    dismiss: (id: string) => Promise<void>
    /** Set (or clear with `null`) this extension's status row in the dot-click overview. */
    setStatus: (status: IslandStatus | null) => Promise<void>
    /** Set (or clear with `null`) this extension's persistent single-line live activity. */
    setLive: (live: IslandLive | null) => Promise<{ available: boolean }>
    /** Subscribe to island clicks / action presses. Returns an unsubscribe function. */
    onAction: (listener: (event: IslandEvent) => void) => () => void
  }
  /**
   * Admin (root) commands. `run` and `status` need the `elevate` permission; `start` and
   * `stop` (opening / ending a timed admin session) need `elevate.session`.
   * Errors start with an `ElevateErrorCode` (`dismissed: …`), see `elevateErrorCode`.
   */
  elevate: {
    /** Runs as root: through the open admin session, else through pkexec (asks). */
    run: (req: ElevateRunRequest) => Promise<ElevateRunResult>
    status: () => Promise<ElevateStatus>
    /** Asks for the password once; then no asking for `minutes`. Extends an open session. */
    start: (minutes: number) => Promise<ElevateStatus>
    /** Ends the admin session now. */
    stop: () => Promise<ElevateStatus>
  }
  /** Deeplinks addressed to this extension. No permission needed. */
  deeplinks: {
    /**
     * Subscribe to **background** deeplinks: paths listed in the manifest's
     * `deeplinks.background`. They never show the window. The payload is
     * untrusted (`source: 'external'`); a listener must only update state and
     * never start a side effect on its own. Returns an unsubscribe function.
     */
    onBackground: (listener: (payload: DeeplinkPayload) => void) => () => void
  }
  ipc: {
    handle: <T, R>(
      channel: string,
      handler: (payload: T, context?: IpcInvokeContext) => Promise<R>,
      options?: { expose?: 'public' | 'private' }
    ) => void
    broadcast: (channel: string, data: unknown) => void
  }
  registry: {
    registerTool: (config: { name: string; [key: string]: unknown }) => void
    registerProvider: (config: { name: string; [key: string]: unknown }) => void
    registerOrchestrator: (fn: (rawText: string) => void | Promise<void>) => void
    registerTheme: (def: ThemeDefinition) => void
    registerIconPack: (def: IconPackDefinition) => void
    getCallableTools: () => unknown[]
  }
  extensions: {
    invoke: (targetId: string, channel: string, payload?: unknown) => Promise<IpcResult>
  }
  logger: {
    silly: (msg: string, meta?: unknown) => void
    info: (msg: string, meta?: unknown) => void
    warn: (msg: string, meta?: unknown) => void
    error: (msg: string, meta?: unknown) => void
  }
  config: {
    get: () => Promise<unknown>
  }
  /**
   * Localisation context for this extension.
   * Available only when the manifest declares a `locales` block.
   * Always safe to call — returns the key string when no translation is found.
   */
  i18n: {
    /** Resolved BCP 47 locale code (e.g. "tr", "ja-JP"). */
    readonly locale: string
    /** Text direction for the resolved locale. */
    readonly dir: 'ltr' | 'rtl'
    /**
     * Translate a key.
     * - Interpolation: `t('greeting', { name: 'World' })` → `"Hello, World!"`
     * - Plurals:       `t('items', { count: 3 }, 3)`       → `"3 items"`
     */
    t: (key: string, vars?: Record<string, string | number>, count?: number) => string
  }
  settings: {
    /** Read a value from this extension's own settings. No permission required. */
    read: <T = unknown>(key: string) => Promise<T | null>
    /** Write a value to this extension's own settings. No permission required. */
    write: (key: string, value: unknown) => Promise<void>
    /**
     * Read a value from another extension's settings.
     * Requires `settings.read` permission in the manifest.
     */
    readExtension?: <T = unknown>(targetExtId: string, key: string) => Promise<T | null>
    /**
     * Write a value to another extension's settings.
     * Requires `settings.write` permission in the manifest.
     */
    writeExtension?: (targetExtId: string, key: string, value: unknown) => Promise<void>
    /**
     * Read all values from another extension's settings file.
     * Requires `settings.read` permission in the manifest.
     */
    readAllExtension?: (targetExtId: string) => Promise<Record<string, unknown>>
    /**
     * Overwrite all values in another extension's settings file.
     * Requires `settings.write` permission in the manifest.
     */
    writeAllExtension?: (targetExtId: string, values: Record<string, unknown>) => Promise<void>
  }
}

export { createLogger, kernelLogger } from './logger'
export type { Logger, LogLevel } from './logger'
export type {
  ExtensionManifest,
  ExtensionIpcManifest,
  ExtensionBroadcastsManifest,
  ExtensionLocaleConfig,
  ToolWindowDimension,
  ToolWindowSize,
  ExtensionPermission,
  ExtensionRuntimeMeta,
  ExtensionType,
  LoadedExtension,
  IpcResult,
  RegistryEntry,
  ThemeDefinition,
  IconPackDefinition,
  IconPackMeta,
  ExtensionSettingType,
  ExtensionSettingField,
  ExtensionSettingsSchema,
  ExtensionSettingsInfo,
  ExtensionCategory,
  QueryAttachment,
  QueryAttachmentKind,
  ProviderEvalPayload,
} from './types'
export { EXTENSION_CATEGORIES } from './types'
export { HostChannel } from './host-channels'
export type { HostChannelName } from './host-channels'
export type { WorkerToHostMessage, HostToWorkerMessage } from './messages'
export {
  resolveLocale,
  flattenTranslations,
  mergeTranslations,
  interpolate,
  selectPlural,
  getTextDirection,
} from './i18n'
export type { PluralCategory, TextDirection } from './i18n'
export {
  resolveToolElementTag,
  listCompositionProvides,
  listCompositionClaims,
  validateCompositionClaim,
} from './composition'
export type {
  CompositionSlotDeclaration,
  CompositionMountOptions,
  CompositionHandle,
  CoreComposition,
  ToolActivateContext,
  NuxyToolElement,
  CompositionClaimValidation,
  CompositionClaimFailure,
} from './composition'
export type {
  ShellAction,
  ShellBridgeSnapshot,
  OmniBarControlAction,
  CoreShell,
  ResetToolStateOptions,
} from './shell'
export {
  computeEscapeBreadcrumb,
  computeKeyHints,
  computeMenuActions,
  flattenShellActions,
  isShellActionClickable,
} from './shell-actions'
export type { CoreEvents, NuxyRendererEvent, NuxyRendererEventMap } from './events'
export { logCaughtError } from './log-caught'
export { classifyQuery } from './query-context'
export type { QueryType, QueryContext } from './query-context'
export {
  DEEPLINK_OPEN_CHANNEL,
  DEEPLINK_DISPATCH_CHANNEL,
  DEEPLINK_BACKGROUND_EVENT_TYPE,
} from './deeplink'
export type {
  DeeplinkPayload,
  DeeplinkSource,
  ParsedDeeplink,
  ExtensionDeeplinkConfig,
  ExtensionCallerCommand,
  ExtensionCallerConfig,
} from './deeplink'
export { NOTIFICATION_EVENT_TYPE } from './notifications'
export { ELEVATE_MAX_MINUTES, ELEVATE_ERROR_CODES, elevateErrorCode } from './elevate'
export type {
  ElevateStatus,
  ElevateRunRequest,
  ElevateRunResult,
  ElevateErrorCode,
} from './elevate'
export { ISLAND_EVENT_TYPE, ISLAND_LIVE_ID } from './island'
export type {
  IslandPriority,
  IslandAction,
  IslandOptions,
  IslandShowResult,
  IslandEvent,
  IslandStatus,
  IslandLive,
  IslandLiveWord,
  IslandLiveClock,
  IslandLiveAction,
} from './island'
export type {
  NotificationUrgency,
  NotificationAction,
  NotificationOptions,
  NotificationShowResult,
  NotificationEvent,
} from './notifications'
export {
  tokenizeQuery,
  parseTokens,
  hasToken,
  applyToken,
  setToken,
  removeToken,
  valueToken,
  flagToken,
} from './query-tokens'
export type { TokenSpec, QueryToken, ParsedTokens } from './query-tokens'
export { trackHeldKeys, waitForKeyRelease } from './key-release'
export {
  parseNaturalTime,
  parseNaturalTimeAll,
  parseDuration,
  formatDuration,
  formatRemaining,
  foldDiacritics,
} from './natural-time'
export type { NaturalTimeKind, NaturalTimeOptions, NaturalTimeMatch } from './natural-time'
