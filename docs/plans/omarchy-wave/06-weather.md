# 06-weather (`com.nuxy.weather`, category productivity)

## Data

- **API:** Open-Meteo, no key needed.
  - `api.open-meteo.com/v1/forecast?latitude&longitude&current=…&hourly=…&daily=…&timezone=auto`
  - Geocoding: GWeather (locally, as above) or `geocoding-api.open-meteo.com`.
  - The forecast request sends only coordinates.
- **Locations:** `org.gnome.Weather locations` (radian coordinates, converted to degrees), so Istanbul is used automatically. The order and the first entry are taken as is.
- **Cache:** results are kept for 15 minutes in `core.storage`. When offline, the last data is shown with a "stale" tag.
- **Units:** Celsius or Fahrenheit, km/h; follows the locale, and there is a setting.
- **Weather codes:** WMO codes → localized description and icon. New icons: sun, cloud, cloud-rain, cloud-snow, cloud-lightning, fog, moon.

## Surfaces

- **Inline result card:**
  - `hava` / `weather` / `hava ankara` / `ankara hava yarın` → "İstanbul 18° ☁ Partly cloudy · H 21 / L 12".
  - With "yarın" or a day name, the card shows that day.
  - Enter opens the tool on that city.
- **Glance:** "İstanbul 18° ☁".
- **Tool:**
  - **Left:** the saved locations, each with the current temperature, icon and high/low. "Add city" search results come under them.
  - **Right:** the selected location.
    - Current conditions: feels-like, humidity, wind, UV, precipitation chance, sunrise and sunset.
    - **Next 24 hours:** a compact row of temperature and icon every 3 hours.
    - **7 days:** a list of day, icon, low–high bar, and precipitation %. The bar is drawn with CSS.
  - **Query language:** `@hourly @daily` (right panel focus), `@units:c|f`.
  - **Keys:**
    - Enter adds or sets as default.
    - Hold Delete removes.
    - Ctrl+↑/↓ reorders.
    - Ctrl+R refreshes, bypassing the cache.
  - Changes are written back to the GNOME Weather key (setting `syncWithGnomeWeather`, default on).

## Tests

- Parsing the Open-Meteo response from a fixture.
- WMO mapping.
- Radian → degree conversion and gsettings variant parsing.
- Query parsing (city plus day).
- Cache and stale logic.
- The fetch error path.
