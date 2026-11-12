// cspell:words gobject gweather GWEATHER libgweather unicodedata
import type { City } from '../types.ts'
import { cityKey } from './cities.ts'

/**
 * GWeather helper, run as `python3 -I -c GWEATHER_SCRIPT <command> [args…]`.
 * Arguments are passed positionally (never interpolated into the source).
 *
 * - `all`             → every city in the GWeather world database
 * - `search <text>`   → cities whose (localized or English) name contains `text`
 *
 * Prints a JSON array of `{name, country, tz, lat, lon, code, coords, parentCoords}`
 * (`coords`/`parentCoords` in radians, as GNOME stores them; may be null).
 * Exit code 3 when GWeather (gi / libgweather-4) is not available.
 */
export const GWEATHER_SCRIPT = String.raw`
import sys, json, unicodedata
try:
    import gi
    gi.require_version('GWeather', '4.0')
    from gi.repository import GWeather
except Exception as e:
    sys.stderr.write('gweather unavailable: %s' % e)
    sys.exit(3)

def fold(s):
    s = (s or '').replace('ı', 'i').replace('İ', 'i')
    return ''.join(c for c in unicodedata.normalize('NFKD', s) if not unicodedata.combining(c)).lower()

def pair(v):
    return [v[0][0], v[0][1]] if v else None

def info(loc):
    try:
        ser = loc.serialize().unpack()
        inner = ser[1]
        code, coords, parent = inner[1], pair(inner[3]), pair(inner[4])
    except Exception:
        code, coords, parent = loc.get_code(), None, None
    lat, lon = loc.get_coords() if loc.has_coords() else (None, None)
    return {'name': loc.get_name(), 'english': loc.get_english_name(),
            'country': loc.get_country_name(), 'tz': loc.get_timezone_str(),
            'lat': lat, 'lon': lon, 'code': code, 'coords': coords, 'parentCoords': parent}

cmd = sys.argv[1] if len(sys.argv) > 1 else 'all'
query = fold(sys.argv[2]) if len(sys.argv) > 2 else ''
out = []

def walk(loc):
    child = loc.next_child(None)
    while child is not None:
        if child.get_level() == GWeather.LocationLevel.CITY:
            if cmd != 'search' or query in fold(child.get_name()) or query in fold(child.get_english_name()):
                if child.get_timezone_str():
                    out.append(info(child))
        else:
            walk(child)
        child = loc.next_child(child)

walk(GWeather.Location.get_world())
if cmd == 'search':
    out.sort(key=lambda c: (fold(c['name']) != query, not fold(c['name']).startswith(query), c['name']))
    out = out[:50]
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`

export const GWEATHER_UNAVAILABLE_EXIT = 3

/** Packages that provide GWeather for the helper (Arch names), for the install hint. */
/** Package Manager query: a comma-separated list shows every package. */
export const GWEATHER_PACKAGES = 'libgweather-4, python-gobject'

interface RawCity {
  name?: unknown
  english?: unknown
  country?: unknown
  tz?: unknown
  lat?: unknown
  lon?: unknown
  code?: unknown
  coords?: unknown
  parentCoords?: unknown
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function pair(v: unknown): [number, number] | null {
  return Array.isArray(v) && typeof v[0] === 'number' && typeof v[1] === 'number'
    ? [v[0], v[1]]
    : null
}

/** Parses the helper's stdout. Invalid rows (no name/zone) are dropped; bad JSON → `null`. */
export function parseGWeatherOutput(stdout: string): City[] | null {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!Array.isArray(raw)) return null
  const out: City[] = []
  for (const r of raw as RawCity[]) {
    if (!r || typeof r.name !== 'string' || typeof r.tz !== 'string' || !r.name || !r.tz) continue
    const code = typeof r.code === 'string' && r.code ? r.code : undefined
    out.push({
      id: cityKey({ name: r.name, tz: r.tz, code }),
      name: r.name,
      country: typeof r.country === 'string' ? r.country : undefined,
      tz: r.tz,
      lat: num(r.lat),
      lon: num(r.lon),
      code,
      coords: pair(r.coords),
      parentCoords: pair(r.parentCoords),
      source: 'gweather',
    })
  }
  return out
}

/** Great-circle distance proxy between two radian coordinate pairs. */
function angularDistance(a: [number, number], b: [number, number]): number {
  const s =
    Math.sin(a[0]) * Math.sin(b[0]) + Math.cos(a[0]) * Math.cos(b[0]) * Math.cos(a[1] - b[1])
  return Math.acos(Math.min(1, Math.max(-1, s)))
}

const DEG = Math.PI / 180

/**
 * Finds the catalog city for a GNOME Clocks entry: same station code and name,
 * then same code, then same name, then the nearest city to its coordinates.
 */
export function matchGnomeLocation(
  entry: { name: string; code: string; coords: [number, number] | null },
  catalog: City[]
): City | null {
  const byCodeName = catalog.find((c) => c.code === entry.code && c.name === entry.name)
  if (byCodeName) return byCodeName
  const byCode = entry.code ? catalog.find((c) => c.code === entry.code) : undefined
  if (byCode) return byCode
  const byName = catalog.find((c) => c.name === entry.name)
  if (byName) return byName
  if (!entry.coords) return null
  let best: City | null = null
  let bestD = Infinity
  for (const c of catalog) {
    const p: [number, number] | null =
      c.coords ?? (c.lat !== undefined && c.lon !== undefined ? [c.lat * DEG, c.lon * DEG] : null)
    if (!p) continue
    const d = angularDistance(p, entry.coords)
    if (d < bestD) {
      bestD = d
      best = c
    }
  }
  return best
}
