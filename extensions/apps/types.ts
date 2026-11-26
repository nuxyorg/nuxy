export type AppSource = 'system' | 'user' | 'flatpak' | 'snap'

export interface DesktopApp {
  id: string
  name: string
  genericName: string | null
  categories: string[]
  icon: string | null
  desktopPath: string
  source: AppSource
  /** Flatpak application id when known (`X-Flatpak=` or inferred). */
  flatpakId: string | null
}

export interface CatalogCache {
  scannedAt: number
  apps: DesktopApp[]
}

export interface RecentEntry {
  id: string
  at: number
}

export interface StoredApps {
  favorites: string[]
  recents: RecentEntry[]
}

export interface ListedApp extends DesktopApp {
  favorite: boolean
  recentAt: number | null
}

/** Sidebar row: favourites, all apps, or one XDG category name. */
export type AppsSection = 'favorites' | 'all' | (string & {})

export interface ListResult {
  apps: ListedApp[]
  categories: string[]
  /** Active sidebar section. */
  section: AppsSection
}

export interface ListPayload {
  query?: string
  /** `favorites` | `all` | XDG category name. */
  section?: AppsSection | null
  /** Rescan the `.desktop` dirs instead of serving the stored catalog. */
  refresh?: boolean
  /**
   * Background rescan (focus / periodic sync): keeps resolved icons of unchanged apps
   * and skips the catalog write when nothing changed. Manual refresh re-resolves all icons.
   */
  soft?: boolean
}

export interface LaunchPayload {
  id: string
}

export interface FavoritePayload {
  id: string
}

export interface UninstallPayload {
  id: string
}

export interface IconsPayload {
  /** Desktop app ids to resolve. */
  ids: string[]
}

/** id → data URL (only ids that resolved). */
export type IconsResult = Record<string, string>

export type UninstallKind = 'pacman' | 'flatpak'

export interface UninstallPlan {
  kind: UninstallKind
  /** Pacman package name or Flatpak app id. */
  target: string
}

export interface IpcChannels {
  list: (payload?: ListPayload) => ListResult
  refresh: (payload?: ListPayload) => ListResult
  categories: () => string[]
  launch: (payload: LaunchPayload) => void
  toggleFavorite: (payload: FavoritePayload) => StoredApps
  uninstall: (payload: UninstallPayload) => void
  getIcons: (payload: IconsPayload) => IconsResult
}
