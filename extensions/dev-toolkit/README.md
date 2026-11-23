<!-- cspell:words colour colouring FIPS keypresses localised recognises rwxr -->

# Dev Toolkit

> Paste anything — JSON, a JWT, Base64, a timestamp, a URL, a cron line, a CIDR block — and it is recognised, decoded, formatted or converted at once. Locally: nothing you paste ever leaves the machine.

> **Status: planned.** Only this README exists. See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0 (planned)
**ID:** `com.nuxy.dev-toolkit`
**Permissions:** None

---

## Overview

Developers keep a dozen bookmarks for small conversions: a JSON formatter, a JWT decoder, a Base64 tool, an epoch converter, a cron explainer, a subnet calculator. Two problems:

- **Every one is a context switch.** A new tab, a search, a paste, a copy.
- **Many of those sites log what is pasted.** Pasting a production access token into a random JWT site is a real leak.

Dev Toolkit does all of it inside Nuxy, offline. You paste. It detects **what** it is and shows every conversion that makes sense for that kind, one row each, Enter to copy. You can **chain** steps: decode Base64, then format the JSON that came out, then pick a field from it. It keeps no history of inputs, so tokens and secrets do not end up on disk.

---

## Extension Type

### `tool`

The full view. The query is the input. The list shows the conversions for the detected kind(s). The right panel shows the selected result in full: formatted JSON with syntax colouring, decoded token parts, a cron calendar.

### `provider`

For input it recognises **with high confidence**, the omnibar shows a one-line answer without opening the tool:

| Pasted                | Inline answer                                     |
| --------------------- | ------------------------------------------------- |
| `1795469312`          | `2026-11-24 10:15:12 · 3 hours ago`               |
| `eyJhbGciOi…` (a JWT) | `JWT · RS256 · sub user_42 · expired 2 days ago`  |
| `*/15 9-17 * * 1-5`   | `Every 15 minutes, 09:00–17:59, Monday to Friday` |
| `10.20.0.0/22`        | `10.20.0.0 – 10.20.3.255 · 1022 hosts`            |
| `0x1F4`               | `500`                                             |

Low-confidence kinds (plain text that happens to be valid Base64) never show inline. They appear only in the tool, so the provider never clutters ordinary searches.

---

## Usage

### Activation

Select **Dev Toolkit** and paste, or paste into the omnibar and choose the inline answer (⇧Enter opens it in the tool).

### Recognised kinds and conversions

| Kind                   | Detected when                                                                | Conversions                                                                                                                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **JSON**               | Parses as an object or array                                                 | Pretty (2 / 4 / tab), minify, sort keys, validate (error with line, column and a caret excerpt), JSON → YAML, JSON → TypeScript type, escape as a string literal, **path query** (see below)            |
| **JWT**                | `xxx.yyy.zzz`, Base64URL header with `alg`                                   | Header and payload as pretty JSON; `iat` / `nbf` / `exp` as local dates with "expires in" / "expired". The signature is **not** verified, and the view says so in a warning row; `alg: none` is flagged |
| **Base64 / Base64URL** | Valid alphabet and padding, decodes to valid UTF-8 or a known file signature | Decode to text; binary shows hex plus the file type when known (PNG, PDF, gzip, ZIP)                                                                                                                    |
| **URL / query string** | Has a scheme, or `%xx` escapes, or `a=1&b=2`                                 | Decode / encode; a full URL split into scheme, user, host, port, path, fragment, and one row per query parameter (decoded)                                                                              |
| **Unix time**          | 9–10 digits (s) or 12–13 digits (ms), within 1970–2100                       | Local, UTC, ISO 8601, RFC 2822, relative; day of week                                                                                                                                                   |
| **Date**               | ISO 8601, RFC 2822, `2026-11-24 10:15`                                       | Unix s and ms, other zones (from settings), relative                                                                                                                                                    |
| **Duration**           | `PT1H30M`, `90m`, `5400s`, `1:30:00`                                         | Other forms, total seconds / ms                                                                                                                                                                         |
| **Number**             | Decimal, `0x…`, `0b…`, `0o…`                                                 | Hex, binary, octal, decimal, bytes (`1048576` → `1 MiB / 1.05 MB`)                                                                                                                                      |
| **UUID / ULID**        | Canonical form                                                               | Version and variant; v1 / v6 / v7 / ULID → embedded timestamp                                                                                                                                           |
| **Cron**               | 5 or 6 fields of cron syntax                                                 | Plain-language explanation, the next 5 run times (local), field-by-field breakdown, warnings (e.g. both day-of-month and day-of-week set → "either" semantics)                                          |
| **CIDR / IP**          | `a.b.c.d/n`, IPv6 `/n`, plain IP                                             | Network, broadcast, first and last host, host count, mask, wildcard, private / public / reserved, whether two given addresses share the subnet                                                          |
| **chmod**              | `755`, `rwxr-xr-x`, `u+x`                                                    | Octal ↔ symbolic, who can do what                                                                                                                                                                       |
| **HTTP status**        | `404`, `HTTP 418`                                                            | Name, meaning, typical cause (from a built-in table)                                                                                                                                                    |
| **Hex colour**         | `#ff8800`                                                                    | Hands over to Color Tool when installed                                                                                                                                                                 |
| **Text** (fallback)    | Anything                                                                     | Base64, Base64URL, URL-encode, HTML entities, escape as JS / JSON / shell string, hashes (MD5, SHA-1, SHA-256, SHA-512), case (camel, snake, kebab, title), character / byte / line count, slug         |
| _(empty query)_        | —                                                                            | **Generate:** UUID v4, UUID v7, ULID, random token (hex / Base64URL, 32 bytes), password (configurable), the current Unix time                                                                          |

### Detection

`utils/detect.ts` scores every kind from 0 to 1 and the list is ordered by score:

- **JSON:** 0.99 when it parses.
- **JWT:** 0.98 when the header decodes and has `alg`.
- **Unix time:** 0.9 only within the plausible range.
- **Base64:** 0.6, and 0.3 for short or ambiguous strings such as `test`.
- **Text:** always present at 0.1, as a fallback.

A kind scoring under 0.8 never appears inline in the omnibar. Ambiguous input shows a section per kind, so both the Base64 view and the text view of `MTIz` are one keypress away.

### Chaining

`⇧ Enter` puts the selected result back into the omnibar as the new input, and a breadcrumb records the steps (`Base64 → JSON → .data.user`). `Backspace` on an empty selection goes back one step. This turns "decode, then format, then extract" into three keypresses.

### JSON path query

When the input is JSON, typing `|` after it filters it with a small, safe subset of jq paths: `| .data.items[0].name`, `| .users[].email`, `| keys`, `| length`. No functions and no code execution. The path parser is ~150 lines and fully tested.

### Keyboard Shortcuts

| Key                                           | Action                                                      |
| --------------------------------------------- | ----------------------------------------------------------- |
| `↑` `↓`                                       | Move through conversions (hold to repeat)                   |
| `Enter`                                       | Copy the selected result                                    |
| `⇧` `Enter`                                   | Use the result as the next input (chain)                    |
| `Backspace` (no text selected in the omnibar) | Back one chain step                                         |
| `Ctrl` `G`                                    | Generate again (UUIDs, tokens, passwords)                   |
| `Ctrl` `S`                                    | Swap direction (encode ↔ decode) for reversible conversions |

### Examples

**Example 1:** paste an access token. The view shows header `{"alg":"RS256","kid":"…"}`, the payload with `exp` → "expired 2 days ago", and a warning row "signature not verified".

**Example 2:** paste a one-line API response, `⇧ Enter` on "Pretty", then type `| .data.items[].id`. Enter copies the list of ids.

**Example 3:** `0 3 * * 1` → "At 03:00 on Monday", next runs listed.

**Example 4:** empty query, `↓` to "UUID v7", Enter. A fresh time-ordered UUID is on the clipboard.

---

## Settings

| Key               | Type   | Default | Description                                              |
| ----------------- | ------ | ------- | -------------------------------------------------------- |
| `jsonIndent`      | select | `2`     | `2`, `4` or tab                                          |
| `extraTimezones`  | text   | `UTC`   | Extra zones shown for dates (comma-separated IANA names) |
| `passwordLength`  | select | `24`    | Length of generated passwords                            |
| `passwordSymbols` | toggle | `true`  | Include symbols in generated passwords                   |
| `inlineAnswers`   | toggle | `true`  | Show high-confidence answers directly in the omnibar     |

---

## Permissions

None. Everything runs locally:

- `TextEncoder` / `TextDecoder` for text.
- `crypto.subtle` for SHA hashes, and `crypto.getRandomValues` for tokens and passwords.
- A small MD5 implementation, because `crypto.subtle` has no MD5.

---

## Privacy & Safety

- **No network.** There is no `network` permission, so the kernel blocks `fetch` for this extension.
- **No input history.** Inputs are never written to storage. Only settings persist.
- **JWT:** decoded, never verified (verification needs the key). The UI says so, so a decoded token is never mistaken for a trusted one.
- **Generated secrets** use `crypto.getRandomValues`, never `Math.random`.

---

## Performance

- **Detection runs on every keystroke** and must finish in under 5 ms for typical input. Expensive conversions (YAML, TypeScript types, hashes of big input) run only for the selected row.
- **Inputs over 1 MB** are not converted live. A row offers "Convert (Enter)", so typing stays responsive. JSON over 5 MB shows only validate and minify.
- **The provider path** runs the same pure detection in the backend worker, well under the 300 ms budget.

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

The cron explanation and relative times are localised (Intl `RelativeTimeFormat`, plus a phrase table per language for cron).

---

## Platform & Environment

All platforms supported by Nuxy. Pure TypeScript, no system programs.

---

## Cross-Extension Integration

- **Color Tool:** a hex colour is handed over (`openTool('com.nuxy.color-tool', '#ff8800')`).
- **Calculator:** keeps arithmetic. Dev Toolkit does not answer `2+2`.

---

## Architecture

```
dev-toolkit/
  backend.ts (provider eval only)  controller.ts  frontend.ts  nuxy-tool-dev-toolkit.ts  types.ts
  utils/
    detect.ts        input → Array<{ kind, score }>
    kinds/           one file per kind: json.ts, jwt.ts, base64.ts, url.ts, time.ts, duration.ts,
                     number.ts, uuid.ts, cron.ts, cidr.ts, chmod.ts, http-status.ts, text.ts, generate.ts
    json-path.ts     the safe jq subset
    json-to-yaml.ts  json-to-ts.ts
    md5.ts
    chain.ts         breadcrumb state
```

- **One interface per kind:** `{ kind, detect(input): number, conversions(input, ctx): Conversion[] }`, where `Conversion { id, label, run(): string | Promise<string>, inline?: boolean }`. Adding a kind is one file and one test file.
- **Frontend-heavy:** conversions run in the frontend for zero-latency typing. The backend runs `detect` plus the inline conversion for `eval`. The same modules are imported in both.

---

## Implementation Phases

| Phase | Scope                                                                                       | Done when                                                     |
| ----- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 1     | JSON, JWT, Base64, URL, Unix time, number, text, generate; detection; provider; copy        | Pasting each sample kind ranks it first                       |
| 2     | Chaining, JSON path query, cron, CIDR, UUID / ULID timestamps, duration, chmod, HTTP status | The chain example (Base64 → JSON → path) works with keys only |
| 3     | JSON → TypeScript, JSON → YAML, password generator settings, hex colour handover            | —                                                             |

---

## Test Plan

- **Detection table:** ≥ 60 inputs → expected kind order, including traps:
  - `1234567890` is both a number and a Unix time; time ranks first.
  - `test` is valid Base64 but should rank low.
  - `{"a":1` is invalid JSON and gets a validation error row.
- **Per kind:**
  - Base64URL without padding, emoji in Base64.
  - JWT with `alg: none` and an `exp` in the past.
  - Cron: `@daily`, `0 0 31 2 *` (never runs), DST transitions in the next runs.
  - IPv6 CIDR, a `/32` single host.
  - JSON error positions in multi-line input.
- **`json-path`:** valid paths, missing keys, out-of-range indices, and rejection of anything outside the subset.
- **Hashes:** against known test vectors (RFC 1321, FIPS 180).
- **Privacy:** storage is never written with input content (spy on `core.storage.write`).
- **Provider:** high-confidence only, under the time budget with 1 MB input.

---

## Open Questions

- **QR codes:** generate one from text, and decode one from an image pasted as an attachment (`providerAccepts: ["image"]`)? Useful, but it needs a QR encoder and decoder (≈ 30 kB). Phase 3 candidate.
- **Diff:** a two-input diff needs a second input field, which the single omnibar does not offer. Skip unless the omnibar gets a multi-input mode.

---

## Manifest Reference (planned)

```json
{
  "id": "com.nuxy.dev-toolkit",
  "name": "Dev Toolkit",
  "version": "0.1.0",
  "type": "tool",
  "category": "developer",
  "icon": "code",
  "permissions": [],
  "capabilities": { "callable": true, "caller": false },
  "ipc": {
    "public": ["eval"],
    "samples": { "eval": { "text": "1795469312" } }
  },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-dev-toolkit",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
