// cspell:words gweather
export type CitySource = 'gweather' | 'builtin'

/** A city (or zone alias) the user can look up or save. */
export interface City {
  /** Stable key: `code|name` for GWeather cities, `tz|name` for built-in ones. */
  id: string
  name: string
  country?: string
  /** IANA time zone id. */
  tz: string
  /** Degrees. */
  lat?: number
  lon?: number
  /** Weather station (ICAO) code, needed to write the city back to GNOME Clocks. */
  code?: string
  /** GNOME location variant coordinates (radians). */
  coords?: [number, number] | null
  parentCoords?: [number, number] | null
  source: CitySource
}

export interface SavedCity extends City {
  /** Epoch ms when the city was added (for `@sort:added`). */
  addedAt: number
}

/** One `location` entry of `org.gnome.clocks world-clocks`. */
export interface GnomeClockLocation {
  name: string
  code: string
  isCity: boolean
  /** Radians. */
  coords: [number, number] | null
  parentCoords: [number, number] | null
}

export interface ListResult {
  cities: SavedCity[]
  localTz: string
  /** GWeather catalog available (else the built-in fallback list is used). */
  gweather: boolean
  /** GNOME Clocks key readable, and whether two-way sync is on. */
  gnome: { available: boolean; sync: boolean }
  /** null → locale default. */
  hour12: boolean | null
}

export interface SearchResult {
  cities: City[]
}

export interface EvalPayload {
  text?: string
  glance?: boolean
}

export interface EvalItem {
  id: string
  title: string
  /** Short form of `title` for the compact status-bar glance (e.g. `21°`). */
  glanceShort?: string
  subtitle?: string
  value?: string
  icon?: string
  confidence?: number
  /** Omnibar query for the shell's Shift+Enter "open in tool" on this card. */
  toolQuery?: string
}

export interface EvalResult {
  items: EvalItem[]
}

export type SortKey = 'offset' | 'name' | 'added'

export type WorkClass = 'work' | 'edge' | 'off'
