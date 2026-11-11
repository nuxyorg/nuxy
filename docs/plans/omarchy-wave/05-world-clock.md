# 05-world-clock (`com.nuxy.world-clock`, category productivity)

## Data

- **City and time zone source:** GWeather through a python helper script (`helpers/gweather.py`, launched with `python3 -I`). It runs `search <text>`, which returns `[{name, country, tz, lat, lon}]` as JSON.
- **Fallback:** if GWeather is unavailable, use the `CITY_TO_TZ` map (ported) plus `Intl.supportedValuesOf('timeZone')`.
- **The user's city list:** read from the `org.gnome.clocks world-clocks` gsettings key, so Tokyo comes over from GNOME Clocks automatically. Changes made in Nuxy are written back to the same key, so the two stay in sync both ways. Setting: `syncWithGnomeClocks` (default on).

## Surfaces

- **Inline result cards** (`providerType: result`, like the calculator):
  - `tokyo` / `tokyo saat` / `saat tokyo` → "Tokyo 21:32 · Wed · +6 hours". Enter copies.
  - `15:00 tokyo` / `3pm istanbul in new york` / `istanbul 15:00 → tokyo` → a time conversion card (source and target).
    - Fixes the old bug: the source city is actually honoured.
    - DST is computed for the target date, using `Intl.formatToParts` against the real date.
  - `saat` / `time` → a compact card with every city on the list.
- **Glance:** the first city on the list, e.g. "Tokyo 21:32".
- **Tool:**
  - **Left:** the list of saved cities, plus local time pinned at the top.
    - Time (1 s tick), day difference ("tomorrow"), offset ("+6 h"), and a day/night icon.
  - **Right:** the selected city in large type (`nuxy-heading`), date, time zone ID, UTC offset, next DST change, and the time of the meeting planner's selected slot.
  - **Meeting planner (the "use the potential" part):**
    - Typing a time in the omnibar (`15:00`, `yarın 10:00`) shows every city's equivalent of that time.
    - Each row is coloured by working hours (09–18 green, 07–09/18–22 orange, otherwise red), using `nuxy-tag` variants.
    - Enter copies "15:00 İstanbul = 21:00 Tokyo = 08:00 New York".
  - **Adding:** free text searches GWeather. A section "Add city" lists the results, and Enter adds one.
  - **Query language:** `@sort:offset|name|added`. Time expressions are understood automatically.
  - **Keys:**
    - Enter adds or copies.
    - Space/Ctrl+A select.
    - Hold Delete removes, on keyup.
    - Ctrl+↑/↓ reorders. Ctrl+arrows are a common convention, so this is not a new one.

## Tests

- Parsing the city time query ("X in Y", "Y'de X", "X → Y").
- Conversion including DST, using a fixed date and `Europe/Istanbul` ↔ `America/New_York` around the March and November changeovers.
- Reading and writing the gsettings variant format (parse and serialize).
- Working-hours colouring.
- The GWeather helper JSON, plus the fallback.
