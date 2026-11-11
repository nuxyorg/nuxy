// cspell:words GWEATHER gweather libgweather unicodedata
/**
 * City search through libgweather (the database GNOME Weather uses), run as an
 * isolated Python helper: `python3 -I -c SCRIPT -- <query>`. The query is a
 * positional argument, never interpolated into the script.
 */
import type { WeatherLocation } from '../types.ts'
import { locationId } from './format.ts'

export const GWEATHER_SCRIPT = `
import sys, json, unicodedata
import gi
gi.require_version('GWeather', '4.0')
from gi.repository import GWeather

def fold(s):
    s = (s or '').replace('\\u0131', 'i').replace('\\u0130', 'i')
    return ''.join(c for c in unicodedata.normalize('NFD', s.lower()) if unicodedata.category(c) != 'Mn')

q = fold(sys.argv[-1]).strip()
found = []
def walk(loc):
    child = loc.next_child(None)
    while child is not None and len(found) < 40:
        if child.get_level() == GWeather.LocationLevel.CITY:
            names = (fold(child.get_name()), fold(child.get_english_name()))
            if q and any(n.startswith(q) for n in names):
                found.append(child)
        else:
            walk(child)
        child = loc.next_child(child)
walk(GWeather.Location.get_world())
found.sort(key=lambda c: (fold(c.get_name()) != q, len(c.get_name() or '')))
out = []
for c in found[:8]:
    lat, lon = c.get_coords()
    out.append({'name': c.get_name(), 'country': c.get_country_name() or '', 'lat': lat, 'lon': lon,
                'tz': c.get_timezone_str() or '', 'variant': c.serialize().print_(True)})
print(json.dumps(out, ensure_ascii=False))
`

export function gweatherArgs(query: string): string[] {
  return ['-I', '-c', GWEATHER_SCRIPT, '--', query]
}

interface RawCity {
  name?: unknown
  country?: unknown
  lat?: unknown
  lon?: unknown
  tz?: unknown
  variant?: unknown
}

export function parseGWeatherOutput(stdout: string): WeatherLocation[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: WeatherLocation[] = []
  for (const c of parsed as RawCity[]) {
    if (typeof c.name !== 'string' || typeof c.lat !== 'number' || typeof c.lon !== 'number') {
      continue
    }
    out.push({
      id: locationId(c.lat, c.lon),
      name: c.name,
      lat: c.lat,
      lon: c.lon,
      ...(typeof c.country === 'string' && c.country ? { country: c.country } : {}),
      ...(typeof c.tz === 'string' && c.tz ? { timezone: c.tz } : {}),
      ...(typeof c.variant === 'string' && c.variant ? { variant: c.variant } : {}),
    })
  }
  return out
}
