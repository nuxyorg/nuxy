export type PackageHelper = 'yay' | 'paru' | 'pacman'

/** What the `update` channel updates: the system (repos + AUR), firmware, or Flatpak apps. */
export type UpdateKind = 'system' | 'firmware' | 'flatpak'

export interface UpdatePayload {
  kind?: UpdateKind
}

export interface UpdateSelectedPayload {
  targets?: PackageTarget[]
}

/** The shell opens `toolId` with `query` when an execute channel returns this. */
export interface OpenToolResult {
  toolId: string
  query: string
}

export interface ProviderItem {
  id: string
  title: string
  /** Short form of `title` for the compact status-bar glance (e.g. `21°`). */
  glanceShort?: string
  subtitle?: string
  icon?: string
  execute?: { channel: string; payload: unknown }
  confidence?: number
}

export interface PackageInfo {
  repo: string
  name: string
  version: string
  description: string
  installed: boolean
}

/** One repository's offer of a package. */
export interface PackageSource {
  repo: string
  version: string
  installed: boolean
}

/** A package name with every repository that provides it (e.g. extra + cachyos-extra-znver4). */
export interface PackageGroup {
  name: string
  description: string
  /** True when any source is installed. */
  installed: boolean
  sources: PackageSource[]
}

export type InfoFieldId =
  | 'version'
  | 'installReason'
  | 'installDate'
  | 'groups'
  | 'requiredBy'
  | 'url'
  | 'licenses'
  | 'depends'
  | 'optionalDeps'
  | 'downloadSize'
  | 'installedSize'
  | 'packager'
  | 'maintainer'
  | 'votes'
  | 'popularity'
  | 'buildDate'
  | 'lastModified'
  | 'aurUrl'
  | 'outOfDate'

export interface InfoField {
  id: InfoFieldId
  value: string
}

export interface InfoPayload {
  name?: string
  repo?: string
}

export interface InfoResult {
  fields: InfoField[]
}

export interface SearchPayload {
  query?: string
}

export interface SearchResult {
  helper: PackageHelper | null
  packages: PackageGroup[]
}

export interface InstallPayload {
  name?: string
  /** Repository the package was listed in (e.g. "extra", "aur"). */
  repo?: string
}

/** An installed package (from `pacman -Qi`, enriched with repo/orphan/category data). */
export interface InstalledPackage {
  name: string
  version: string
  description: string
  /** Sync repo whose version is installed, or "aur" for foreign packages. */
  repo: string
  foreign: boolean
  /** Installed explicitly (vs. as a dependency). */
  explicit: boolean
  /** Dependency no longer required by anything (`pacman -Qdt`). */
  orphan: boolean
  /** Epoch ms. */
  installDate: number
  /** Bytes. */
  installedSize: number
  groups: string[]
  /** freedesktop categories from the package's .desktop files. */
  categories: string[]
  requiredBy: string[]
  /** Display fields for the details panel. */
  fields: InfoField[]
}

export interface UpdateInfo {
  current: string
  latest: string
}

/** A row of the list: a search result group, or an installed package (`local`). */
export interface PackageRow extends PackageGroup {
  local?: InstalledPackage
  update?: UpdateInfo
}

export interface InstalledResult {
  packages: InstalledPackage[]
}

export interface UpdatesResult {
  updates: Record<string, UpdateInfo>
}

export interface PackageTarget {
  name: string
  repo?: string
}

export interface InstallManyPayload {
  targets?: PackageTarget[]
}

export interface RemovePayload {
  names?: string[]
}

export interface Facet {
  value: string
  count: number
}

export interface Facets {
  repos: Facet[]
  groups: Facet[]
  categories: Facet[]
}
