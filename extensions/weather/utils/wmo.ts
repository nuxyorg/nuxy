// cspell:words Meteo
/**
 * WMO weather interpretation codes (as used by Open-Meteo) → locale key and icon.
 * Descriptions live under `wmo.<key>` in the locale files.
 */

export interface WmoInfo {
  /** Locale key under `wmo.` */
  key: string
  /** icons-default icon name */
  icon: string
}

const TABLE: Record<number, [key: string, icon: string]> = {
  0: ['clear', 'sun'],
  1: ['mainlyClear', 'sun'],
  2: ['partlyCloudy', 'cloud-sun'],
  3: ['overcast', 'cloud'],
  45: ['fog', 'fog'],
  48: ['rimeFog', 'fog'],
  51: ['drizzleLight', 'cloud-rain'],
  53: ['drizzleModerate', 'cloud-rain'],
  55: ['drizzleDense', 'cloud-rain'],
  56: ['freezingDrizzleLight', 'cloud-rain'],
  57: ['freezingDrizzleDense', 'cloud-rain'],
  61: ['rainSlight', 'cloud-rain'],
  63: ['rainModerate', 'cloud-rain'],
  65: ['rainHeavy', 'cloud-rain'],
  66: ['freezingRainLight', 'cloud-rain'],
  67: ['freezingRainHeavy', 'cloud-rain'],
  71: ['snowSlight', 'cloud-snow'],
  73: ['snowModerate', 'cloud-snow'],
  75: ['snowHeavy', 'cloud-snow'],
  77: ['snowGrains', 'cloud-snow'],
  80: ['showersSlight', 'cloud-rain'],
  81: ['showersModerate', 'cloud-rain'],
  82: ['showersViolent', 'cloud-rain'],
  85: ['snowShowersSlight', 'cloud-snow'],
  86: ['snowShowersHeavy', 'cloud-snow'],
  95: ['thunderstorm', 'cloud-lightning'],
  96: ['thunderstormHailSlight', 'cloud-lightning'],
  99: ['thunderstormHailHeavy', 'cloud-lightning'],
}

const NIGHT_ICONS: Record<string, string> = { sun: 'moon', 'cloud-sun': 'cloud-moon' }

/** Every description key (without `unknown`). */
export const WMO_KEYS: readonly string[] = Object.values(TABLE).map(([key]) => key)

export function wmoInfo(code: number, isDay: boolean): WmoInfo {
  const entry = TABLE[code]
  if (!entry) return { key: 'unknown', icon: 'cloud' }
  const [key, icon] = entry
  return { key, icon: isDay ? icon : (NIGHT_ICONS[icon] ?? icon) }
}
