<!-- cspell:words dolar localised sterlin -->

# Calculator

> Evaluates arithmetic expressions inline as you type in the omnibar.

**Type:** `provider`
**Version:** 1.0.0
**ID:** `com.nuxy.calculator`
**Permissions:** `network`, `storage` (currency rates)

---

## Overview

Calculator is a `provider`-type extension that runs silently in the background. Whenever the omnibar contains a valid arithmetic expression, the result appears immediately below the query without navigating away from the shell. Evaluation is performed with a custom safe parser — no `eval` is used — so there is no risk of code injection. The extension is also callable by other extensions such as AI Orchestrator, which routes math queries to it automatically.

---

## Extension Type

### `provider`

Runs inline inside the shell — provides a result or suggestion without the user navigating away. The calculator shows the computed result directly under the query as the user types.

---

## Usage

### Activation

Calculator is always active. Simply type a math expression into the omnibar from any context — the result appears immediately.

Supported operators: `+`, `-`, `*`, `/`, parentheses `( )`, and decimal numbers.

### Examples

**Example 1 — Basic arithmetic:**
Type `42 * 7` → `= 294` appears below the query.

**Example 2 — Division with parentheses:**
Type `(100 + 50) / 3` → `= 50` appears instantly.

### Unit conversion

Type a value, a unit, `to` / `in` / `into` / `->` / `→` and a target unit: `100 km to mi` → `= 62.13711922 mi` (subtitle `100 km → mi`). The target unit is required, so queries like `5m tea` or `100 km` are left to other providers.

| Category    | Units                                              |
| ----------- | -------------------------------------------------- |
| Length      | `m`, `km`, `cm`, `mm`, `mi`, `ft`, `in`, `yd`      |
| Weight      | `g`, `kg`, `mg`, `lb`, `oz`                        |
| Temperature | `c`, `f`, `k` (negative values work: `-40 c to f`) |
| Area        | `m2`, `km2`, `cm2`, `ft2`, `mi2`, `acre`           |
| Volume      | `l`, `ml`, `cl`, `gal`, `fl oz`, `pt`              |
| Speed       | `m/s`, `km/h`, `mph`, `kn`                         |
| Time        | `ms`, `s`, `min`, `h`, `day`, `wk`                 |
| Data        | `B`, `kB`, `MB`, `GB`, `TB`, `KiB`, `MiB`, `GiB`   |

Full names and plurals also work (`miles per hour`, `square feet`, `fluid ounces`), case-insensitively. A decimal comma is accepted (`1,5 kg to lb`); a comma before exactly three digits is a thousands separator (`1,000 m to km` = 1 km).

**Example 3 — Used via AI Orchestrator:**
Type `what is 2 to the power of 8` in natural language — the AI Orchestrator routes the math to the Calculator's `eval` channel and returns `= 256`.

---

## Currency Conversion

> **Status: phase 1 implemented** (`currency.ts`, `rates.ts`; see [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md) §9). Still planned: **⇧Enter** (reverse conversion and 30-day range), crypto (phase 2), and currency names in the locale files (the aliases currently live in the `CURRENCIES` table in `currency.ts`).

Currency conversion belongs here rather than in a separate extension. `100 usd to try` uses exactly the syntax of the existing unit conversion (`100 km to mi`, `units.ts`), and two providers answering the same query would compete in the results.

### Queries

| Query                                         | Result                                                                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `100 usd to try`, `100 usd in tl`, `100$ → ₺` | `= 5 059,00 TRY` · subtitle `1 USD = 50.59 TRY · ECB, 23 Nov`                                                                       |
| `50€ in dollars`, `50 eur usd`                | Symbols (`$ € £ ¥ ₺ ₽ ₹ ₩`), ISO codes, and localised names/aliases (`tl`, `lira`, `dolar`, `euro`, `sterlin`, `yen`, `円`, `ドル`) |
| `1,5k usd to eur`                             | `k` / `m` suffixes; `,` / `.` decimals as the existing number parser                                                                |
| `usd try`                                     | The rate alone, for one unit                                                                                                        |

- **Ambiguous symbols** follow the user's locale, with the alternatives offered as extra rows: `$` means USD unless the locale suggests CAD, AUD and so on; `¥` is JPY in `ja` and otherwise asks.
- **Arithmetic is not mixed** with currencies in phase 1 (`100 usd + 20 eur` stays unanswered).

### Rates

- **Sources, both keyless:**
  - **Primary:** [Frankfurter](https://frankfurter.dev) (`https://api.frankfurter.dev/v1/latest?from=USD`). European Central Bank reference rates, about 30 major currencies (TRY included), published on ECB working days around 16:00 CET. Open source.
  - **Fallback** for currencies the ECB does not publish: [ExchangeRate-API open access](https://www.exchangerate-api.com/docs/free) (`https://open.er-api.com/v6/latest/USD`, 160+ currencies, daily). Its terms require an attribution link, shown in the result subtitle when it supplied the rate.
- **Cache:** rates are fetched **only when a currency query is typed** (never in the background) and cached in `storage` for 6 hours. The ECB publishes once a day, so more frequent fetching gains nothing.
- **Offline:** the last cached rates are used, and the subtitle shows their date ("rates from 21 Nov, offline").
- **Crypto** (`1 btc to usd`) is phase 2, via a keyless source (e.g. CoinGecko's public `simple/price`). Its prices move by the minute, so the cache lasts 5 minutes, and a crypto conversion is labelled as such.

### Result

- **Rows:**
  - The converted amount, formatted with the user's locale and the target currency's minor units (JPY has 0 decimals, KWD has 3).
  - A subtitle with the unit rate, the source and the date.
  - Enter copies the number without grouping separators, so it can be pasted into a calculation.
- **⇧Enter** shows the reverse conversion and the rate's 30-day range from Frankfurter's time series, when available.

### Changes this needs

| Area                | Change                                                                                                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manifest            | `permissions`: `network` (fetch), `storage` (rate cache)                                                                                                                                      |
| `currency.ts` (new) | Currency table (ISO 4217 code, symbols, minor units, aliases per language), query parser (shares the number and `to`/`in`/`→` grammar with `units.ts`), conversion through a USD or EUR pivot |
| `rates.ts` (new)    | Fetch with a 3 s timeout, source fallback, 6 h cache, offline fallback                                                                                                                        |
| `backend.ts`        | `eval` tries units first, then currency, then arithmetic; a currency query awaits rates (cached → instant)                                                                                    |
| Locales             | Currency names and aliases in en / tr / ja                                                                                                                                                    |

### Tests to write first

- **Parser:** every alias and symbol, locale-dependent `$` and `¥`, `k` / `m` suffixes, both decimal styles. Unit queries (`100 km to mi`) must not be taken as currency.
- **Conversion:** pivoting (TRY → JPY through EUR), minor units in formatting.
- **`rates.ts`:**
  - Primary success, primary down → fallback, both down → cache, no cache → a clear "rates unavailable" row.
  - The cache expires after 6 h.
  - No fetch for non-currency queries (spy on `fetch`).

---

## Permissions

| Permission | Why                                                              |
| ---------- | ---------------------------------------------------------------- |
| `network`  | Fetch exchange rates, only when a currency query is typed        |
| `storage`  | Cache the rates for 6 hours and serve the last ones when offline |

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |

To add a new locale, create `locales/<code>.json` and add the code to `locales.supported` in `manifest.json`.

---

## Platform & Environment

| Platform        | Supported | Notes |
| --------------- | --------- | ----- |
| Linux (X11)     | Yes       |       |
| Linux (Wayland) | Yes       |       |
| macOS           | Yes       |       |

All platforms supported by Nuxy.

---

## Cross-Extension Integration

### This extension can be called by other extensions

`capabilities.callable: true` — other extensions can invoke the calculator directly:

```ts
const result = await core.extensions.invoke('com.nuxy.calculator', 'eval', { text: '2 + 2' })
```

**Exposed IPC channels:**

| Channel | Payload            | Returns                                                                            | Description                                                                                                  |
| ------- | ------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `eval`  | `{ text: string }` | `{ items: Array<{ id: string, title: string, subtitle: string, value: number }> }` | Evaluate an arithmetic expression; returns an empty `items` array if the expression is invalid or incomplete |

---

## Manifest Reference

```json
{
  "id": "com.nuxy.calculator",
  "name": "Calculator",
  "version": "1.0.0",
  "type": "provider",
  "icon": "calculator",
  "providerType": "result",
  "permissions": ["network", "storage"],
  "capabilities": {
    "callable": true,
    "caller": false
  },
  "entry": {
    "backend": "backend.ts"
  },
  "locales": {
    "default": "en",
    "supported": ["en", "tr"]
  }
}
```
