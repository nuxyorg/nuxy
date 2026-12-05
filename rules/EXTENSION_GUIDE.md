# Nuxy Extension Development Guide

> **AI agents building or reviewing extensions MUST follow every rule in this document.**

---

## Table of Contents

1. [File Structure](#1-file-structure)
2. [Manifest Rules](#2-manifest-rules)
3. [Extension Settings](#3-extension-settings)
4. [Backend Rules](#4-backend-rules)
5. [Frontend Rules](#5-frontend-rules)
6. [Localisation (i18n)](#6-localisation-i18n)
7. [TypeScript Rules](#7-typescript-rules)
8. [Core API Reference](#8-core-api-reference)
9. [Testing Requirements](#9-testing-requirements)
10. [Anti-Patterns](#10-anti-patterns)
11. [Checklist](#11-checklist)

---

## 1. File Structure

```
extensions/
  my-extension/
    manifest.json        # required
    backend.ts           # required for tool/provider/orchestrator; optional for helper
    frontend.ts          # entry point — thin import OR inline LitElement (@customElement)
    controller.ts        # optional — state, IPC, keyboard actions
    viewmodel.ts         # optional — helper/theme lifecycle (see gradient)
    types.ts             # extension-specific interfaces
    settings.json        # optional — settings schema (rendered by Settings extension)
    package.json         # optional — extension-local npm deps
    preload.ts           # optional — runs in Electron preload at startup
    locales/             # optional — when manifest declares locales
      en.json
      tr.json
    utils/               # pure helpers (.ts), no window.UI
    tests/               # all test files
      backend.test.ts
      nuxy-tool-<name>.test.ts
      e2e.spec.ts
    dist/                # build artifacts (gitignored)
    types/               # alternative to types.ts (export via types/index.ts)
      index.ts
    data/                # optional — committed generated data (.ts modules) and its curated inputs
    scripts/             # optional — Node scripts that regenerate data/ (never loaded at runtime)
```

**Reference — `extensions/nyaa/` (typical Lit tool):**

```
extensions/nyaa/
  manifest.json
  backend.ts
  frontend.ts          # @customElement('nuxy-tool-nyaa') + render() inline
  controller.ts        # search state, IPC, keyboard actions
  types.ts
  settings.json
  locales/en.json, tr.json, ja.json
  utils/parse.ts
  tests/backend.test.ts, nuxy-tool-nyaa.test.ts, e2e.spec.ts
```

Nyaa does **not** use a separate `nuxy-tool-nyaa.ts` — the element lives in `frontend.ts`. Notes follows the same pattern. Shell is the exception: it imports many `nuxy-*.ts` subcomponents from a large `frontend.ts`.

- Extensions live strictly inside their own folder. No file may reference paths outside it.
- Relative imports within the extension folder are allowed. The protocol server transpiles each `.ts` file on demand via `nuxy-ext://`.
- Permitted subfolders: `utils/`, `tests/`, `dist/`, `types/`, `locales/`, `data/`, `scripts/`. No `styles/`, `components/`, or `hooks/` directories — styling uses theme tokens; UI uses `window.UI`.
- `*-dom.ts` and `h()` rendering are **removed** — use Lit `html\`\``templates in the element (or`frontend.ts`).
- `tests/` holds all test files for the extension: backend unit tests, frontend element tests, and the e2e spec. Do not scatter test files at the extension root.
- `dist/` holds build artifacts (e.g. compiled `frontend.js` for extensions with their own build step). Add `dist/` to `.gitignore` for bundled extensions.
- `types/` replaces the single `types.ts` when an extension has many type modules. It must export everything through `types/index.ts` so consumers always import from `./types/index.ts` (or `./types.ts` for simple extensions — both are valid).
- `data/` holds large committed data the extension ships (word lists, Unicode tables). The backend loader only transpiles `.ts`, so store it as `.ts` modules that export strings (parsed with `JSON.parse` on first use); JSON inputs that only a script reads may stay `.json`. Keep it offline: the extension must work without fetching it at runtime. Example: `extensions/symbols/data/`.
- `scripts/` holds Node scripts that regenerate `data/` (for example from Unicode or CLDR downloads). They run on a developer machine, never inside Nuxy, so they may use `fs` and the network; nothing at runtime imports them.
- `preload.ts` runs directly in the main window's Electron preload context. It must contain the background listeners (like clipboard watchers), default settings initializers, and other early setup tasks.
- `backend.ts` must export a named `register` function (`export function register(core: CoreContext): void`).
- All extension-specific types belong in `types.ts` or `types/index.ts` inside the extension folder — not in shared packages.
- The protocol server transpiles `.ts` files at runtime via `typescript.transpileModule`; no separate build step is needed for source files.

---

## 2. Manifest Rules

```json
{
  "id": "com.nuxy.<name>",
  "name": "Human Readable Name",
  "version": "1.0.0",
  "type": "tool",
  "permissions": ["storage"],
  "capabilities": {
    "callable": true,
    "caller": false
  },
  "behavior": {
    "suppressBlurHide": true
  },
  "entry": {
    "preload": "preload.js",
    "backend": "backend.js",
    "frontend": "frontend.js",
    "element": "nuxy-tool-<name>"
  }
}
```

### Permitted types

`tool` | `provider` | `orchestrator` | `helper` | `theme` | `iconpack` | `uikit`

### Permissions

Only declare what you actually use. Available values:

| Permission        | Grants access to                                                          |
| ----------------- | ------------------------------------------------------------------------- |
| `storage`         | `core.storage.*`                                                          |
| `clipboard`       | `core.clipboard.*`                                                        |
| `network`         | outbound HTTP/fetch                                                       |
| `notifications`   | system notifications                                                      |
| `island`          | `core.island.*`                                                           |
| `media`           | `core.media.*`                                                            |
| `elevate`         | `core.elevate.run` / `status` (root commands; see §4.12)                  |
| `elevate.session` | `core.elevate.start` / `stop` (opens a timed password-free admin session) |

Using a `core.*` API without declaring the matching permission is a bug. The kernel will reject it at runtime with `PERMISSION_DENIED`.

### Category (home grouping)

Every `tool` should declare `"category"`. The shell's home page (empty omnibar) lists one row per category; Enter or → drills into that category's tools (Omarchy-style). Categories appear in this order:

`system` | `productivity` | `media` | `ai` | `developer` | `search` | `utilities`

```json
{ "type": "tool", "category": "media" }
```

- A missing or unknown value puts the tool under `utilities`.
- Categories only affect the home page. While the user types, all tools are ranked in one flat list.
- Users can additionally pin, reorder and hide tools from home through the home Ctrl+K menu (stored by the shell, not by your extension).

### Home glance (`providerGlance`)

A provider can contribute one short segment to the compact "glance" row at the top of the home page (e.g. `14:32 · İstanbul 18° · Next: 15:00 Meeting`). Declare it in the manifest:

```json
{ "providerGlance": true }
```

With an empty query the shell calls your `eval` channel with `{ text: '', glance: true }` (`ProviderEvalPayload`) and expects at most **one** item:

```ts
core.ipc.handle('eval', async (payload: ProviderEvalPayload) => {
  if (payload.glance) {
    return { items: [{ id: EXT_ID, title: '14:32', subtitle: 'Europe/Istanbul' }] }
  }
  // …normal query handling
})
```

- Keep it short (a few words) and cheap: each provider gets **300 ms**, slower answers are dropped from the row.
- Only the first item is used. `title` is the visible text; `subtitle` becomes the tooltip.
- Enter/click on the segment runs the item's `execute` (`{ channel, payload }`) on your extension, like any provider item. Without `execute` the shell opens your tool (when the extension is also a tool).
- Return `{ items: [] }` when there is nothing worth showing; the segment is skipped. The whole row can be turned off by the user (shell setting "Glance row").

### Image attachments (`providerAccepts`)

The user can paste an image into the omnibar (Ctrl+V of a screenshot, an image file copied in a file manager), drop an image file on it, or pick "Use as attachment" for a typed image path. The kernel stores it under `~/.cache/nuxy/attachments/<sha1>.<ext>` (max 20 MB, removed after 24 h) and the shell shows it as a chip left of the input (Backspace on empty text selects it, a second Backspace removes it; Esc clears the text first, then the chip).

A provider that can do something with an image declares it:

```json
{ "providerAccepts": ["image"] }
```

- While an attachment is present, **only** providers whose `providerAccepts` covers its kind are evaluated. Other providers and the tool list are hidden, and your section is shown first.
- Your `eval` channel then receives `ProviderEvalPayload` with `attachments` (`QueryAttachment[]`), **also when `text` is empty**. Providers without `providerAccepts` never receive `attachments`.

```ts
import type { ProviderEvalPayload } from '@nuxyorg/core'

core.ipc.handle('eval', async (payload: ProviderEvalPayload) => {
  const image = payload.attachments?.find((a) => a.kind === 'image')
  if (image) {
    // image.path (absolute), image.mime, image.width, image.height, image.size, image.sha1
    return {
      items: [
        {
          id: EXT_ID,
          title: t('actions.describe'),
          execute: { channel: 'describe', payload: { path: image.path } },
        },
      ],
    }
  }
  // …normal text handling
})
```

- Read the file through `core.fs` with its `path`; never trust the original file name (there is none: the stored name is `<sha1>.<ext>`). Copy it if you need it for longer than 24 h.
- To display it in a frontend, use `nuxy-ext://attachments/<sha1>.<ext>` (the file name of `path`); `file://` URLs do not load in the renderer.
- **Tools:** when a tool is opened while an attachment is present (e.g. from an `execute` that returns `{ toolId }`), the shell sets `attachments` on the tool element (`NuxyToolElement.attachments`), like `committedQuery`. Declare it as a Lit property (`@property({ attribute: false }) declare attachments: QueryAttachment[]`); it may arrive just after the element is connected. It is cleared when the user returns to the shell.

### Provider items: `execute`, cards and rows

Every item a provider returns from `eval` is a `ListItem`. The fields the shell acts on:

| Field                   | Effect                                                                                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `execute`               | `{ channel, payload }` invoked on **the provider that returned the item** when the user presses Enter or clicks it (also on result cards). The item `id` no longer has to equal your extension id. |
| `value`                 | Without `execute`, Enter/click copies `value` to the clipboard.                                                                                                                                    |
| `icon`                  | Icon name, shown on rows and on result cards (e.g. a weather condition).                                                                                                                           |
| `display`               | `'card'` or `'row'`: overrides the manifest `providerType` for this item, so one provider can return a result card **and** action rows (e.g. a calendar agenda card + an "Add to calendar" row).   |
| `openTool`, `toolQuery` | Shift+Enter on the item opens `openTool` (default: your own tool) with `toolQuery` as the omnibar text. The footer shows a "⇧↵ to open in tool" hint when this is available.                       |

The `execute` handler's return value decides what happens next:

```ts
core.ipc.handle(
  'create',
  async (p) => {
    await save(p)
    return { hide: true } // fire-and-forget action: close the launcher
  },
  { expose: 'public' }
)

core.ipc.handle('open', async () => ({ toolId: EXT_ID, query: '' }), { expose: 'public' })
```

- `{ toolId, query? }` opens that tool with `query` in the omnibar.
- `{ hide: true }` hides the window (e.g. "remind me in 10 min", "turn Wi-Fi off").
- Anything else leaves the shell as it is.

Give items unique `id`s when you return several with the same `execute.channel`; identical items (same provider, id, channel and payload) are de-duplicated.

### Capabilities

- `callable: true` — other extensions may invoke this one via `core.extensions.invoke`
- `caller: true` — this extension calls other extensions. Only set when necessary.

### Deeplinks

An extension reachable as `nuxy://<id>/<path>?<query>` must declare every path it handles:

```json
{ "deeplinks": { "schemes": ["add", "extension/:extId"] } }
```

- The kernel rejects any non-empty path that matches no scheme (`scheme-not-allowed`). `nuxy://<id>` alone only opens the tool and never carries a query.
- `:name` matches exactly one non-empty segment; literal segments are case-sensitive.
- Declare only what you handle. A deeplink's path and query are untrusted input, and an `external` one (see `deeplinkSource`, §5.11) must never start a side effect without the user confirming.
- When you add a deeplink a bundled extension produces, add it to `src/electron/deeplink/bundled-schemes.test.ts`.
- Deeplinks longer than 64 KB are rejected.

**Background deeplinks.** Paths listed in `deeplinks.background` (each must also be in `schemes`) never show the window and never reach the frontend. The kernel delivers them to the backend worker, at most 5 per second per extension:

```json
{ "deeplinks": { "schemes": ["media", "tab-closed"], "background": ["media", "tab-closed"] } }
```

```ts
const off = core.deeplinks.onBackground((payload) => {
  // payload = { extensionId, path: 'media', query: { … }, source: 'external' }
  // Validate everything; only update state. Never start a download, a process or a message here.
})
```

- No permission needed; register the listener once in `register()`. Deeplinks arriving while the worker is not running are dropped.
- Senders add `bg=1` to the query so a link never starts Nuxy when it is not running.
- Never log the query above `silly`: background traffic often carries secrets.

### Behavior

Configure optional shell/runtime integration behaviors:

- `onComplete`: `"hide"` | `"stay"` — action to take when the tool completes.
- `suppressBlurHide`: `true` | `false` — if `true`, the shell will not auto-hide/close when focus is lost (blur), e.g., when opening a native file picker dialogue or sub-window. Used in `com.nuxy.file-transfer`.
- `windowSize`: `{ "width"?: "auto" | number, "height"?: "auto" | number }` — shell size while the tool is active. `"auto"` fits the tool's content: the shell measures it whenever the tool's DOM changes and animates width (CSS transition), height and position (springs) while staying anchored to `windowPosition` (centered by default). Numbers are fixed pixels. Both are capped by `windowWidth` / `windowMaxHeight` (auto has a 360×120 minimum); an omitted dimension uses the default layout. Skipped once the user drags/resizes the window. Best for short, fixed lists (e.g. `com.nuxy.power`); avoid for tools with scrolling content.

### UIKit Extensions (`type: "uikit"`)

A `uikit` extension ships a `frontend.js` that is loaded **before the shell bootstrap**, allowing it to extend or replace `window.UI` components at runtime — no app recompilation required.

```json
{
  "id": "com.example.my-uikit",
  "name": "My Better UIKit",
  "version": "1.0.0",
  "type": "uikit",
  "priority": 10,
  "permissions": [],
  "entry": {
    "frontend": "frontend.js"
  }
}
```

**`priority`** — load order when multiple uikit extensions are installed. Lower numbers load first (default: `100`). Use this to layer overrides intentionally.

**`frontend.js`** for a `uikit` extension has **no default export**. It is a pure side-effect module that modifies `window.UI`:

```js
// my-uikit/frontend.js

// Override an existing component — return an HTMLElement factory
function BetterTag({ children, ...props }) {
  const el = document.createElement('nuxy-tag')
  Object.assign(el, props)
  if (children) el.append(...[].concat(children))
  return el
}

// Add a brand-new molecule not in the core kit
function DataTable({ columns, rows }) {
  // ...
}

// Merge into window.UI — preserves everything not overridden
window.UI = {
  ...window.UI,
  Tag: BetterTag,
  DataTable,
}
```

**Rules for `uikit` extensions:**

- No `backend.js` — uikit extensions have no backend worker.
- No `default export` — the file is a side-effect module.
- Must not assume any specific load order relative to other uikit extensions unless `priority` is set.
- Must always spread `...window.UI` when reassigning, to preserve components you are not overriding.
- May add brand-new components (e.g. `DataTable`, `ColorPicker`) that other extension frontends can then use via `window.UI`.

### Helper Extensions (`type: "helper"`)

A `helper` extension provides utility services to other extensions. Helpers are **not** shown in the tool list and are never directly activated by the user. They are called from other extension backends via `core.extensions.invoke`, or they may emit and listen to approved `window.dispatchEvent` channels from their frontend.

```json
{
  "id": "com.nuxy.my-helper",
  "name": "My Helper",
  "version": "1.0.0",
  "type": "helper",
  "permissions": [],
  "capabilities": {
    "callable": true,
    "caller": false
  },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts"
  }
}
```

**Key differences from `tool`:**

|                            | `tool`                      | `helper`                                       |
| -------------------------- | --------------------------- | ---------------------------------------------- |
| Appears in tool list       | Yes                         | No                                             |
| User activates directly    | Yes                         | No                                             |
| Backend (worker)           | Required                    | Optional                                       |
| Frontend                   | Optional                    | Optional — self-attaches or responds to events |
| Called by other extensions | Via `capabilities.callable` | Via `capabilities.callable` or events          |

**Rules for `helper` extensions:**

- Must **not** register a tool via `core.registry.registerTool` — helpers are not tools.
- A `backend.ts` is optional. Only declare one if the helper exposes IPC channels to other extensions.
- A `frontend.ts` is optional. If present, it is loaded early alongside `uikit` extensions. It may self-attach to the shell DOM or listen for custom events.
- Must set `capabilities.callable: true` when other extensions call it via `core.extensions.invoke`.
- May use any approved `window.dispatchEvent` channel.

---

## 3. Extension Settings

Extensions declare user-configurable settings via a `settings.json` schema file. The `com.nuxy.settings` extension automatically discovers this schema and renders a settings UI — **you must never build a custom settings panel inside the extension frontend**.

### 3.1 `settings.json` format

```json
{
  "version": 1,
  "fields": [
    {
      "key": "host",
      "label": "Server URL",
      "type": "text",
      "default": "http://localhost:11434",
      "placeholder": "http://localhost:11434",
      "description": "Optional description shown below the field"
    },
    {
      "key": "format",
      "label": "Output Format",
      "type": "select",
      "default": "mp4",
      "options": [
        { "value": "mp4", "label": "MP4" },
        { "value": "webm", "label": "WebM" }
      ]
    },
    {
      "key": "audioOnly",
      "label": "Audio Only",
      "type": "toggle",
      "default": false
    },
    {
      "key": "outputDir",
      "label": "Download Location",
      "type": "location",
      "default": "~/Downloads",
      "placeholder": "~/Downloads"
    }
  ]
}
```

**Available field types:**

| Type                | Description                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `text`              | Free-text string input                                                                   |
| `password`          | Free-text string input, masked like a password                                           |
| `select`            | Dropdown from a static `options` list                                                    |
| `toggle`            | Boolean on/off switch                                                                    |
| `location`          | Folder picker (resolves `~` to home directory)                                           |
| `color`             | Color picker                                                                             |
| `list`              | Multi-value string list                                                                  |
| `extension-toggles` | One on/off switch per installed extension whose manifest sets `manifestFlag` (see below) |

**Per-extension switches with `extension-toggles`:** lists every installed, enabled extension whose manifest has `manifestFlag` set to `true`, one switch each (labelled `<field label> › <extension name>`). The stored value is the **list of extension ids turned off**, so an extension installed later starts on. Example: the shell's "Glance shows" lists every `providerGlance` extension:

```json
{
  "key": "glanceHidden",
  "label": "Glance shows",
  "type": "extension-toggles",
  "manifestFlag": "providerGlance",
  "orderKey": "glanceOrder",
  "default": []
}
```

Add `orderKey` to make the list reorderable: Shift+↑↓ on a row moves it, and the order (extension ids) is saved under that key. Extensions missing from the saved order follow in their installed order. The field `description` is shown under the first row.

**Conditional fields with `showIf`:** a field can declare `"showIf": { "key": "<otherFieldKey>", "equals": <value> }` to render only when another field in the same schema currently equals that value (falling back to that field's `default` if unset). Useful for things like an "auth method" selector that swaps which credential fields are shown:

```json
{
  "key": "authMethod",
  "label": "Login Method",
  "type": "select",
  "default": "credentials",
  "options": [
    { "value": "credentials", "label": "Username & Password" },
    { "value": "apikey", "label": "API Key" }
  ]
},
{
  "key": "apiKey",
  "label": "API Key",
  "type": "text",
  "showIf": { "key": "authMethod", "equals": "apikey" }
}
```

### 3.2 Declaring settings in the manifest

Add `entry.settings` pointing to the schema file:

```json
{
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "settings": "settings.json"
  }
}
```

No additional permission is required for an extension to read and write its own settings.

### 3.3 Reading and writing settings in the backend

Use `core.settings.read` / `core.settings.write` — these read from and write to the extension's own `ext-settings.json` file. The settings extension writes to the same file when the user saves changes in the settings UI.

```ts
export async function register(core: CoreContext): Promise<void> {
  // Read saved settings (returns null if the user has never set a value)
  const host = (await core.settings.read<string>('host')) ?? 'http://localhost:11434'
  const audioOnly = (await core.settings.read<boolean>('audioOnly')) ?? false

  // Write a setting (e.g. when saving a runtime preference)
  await core.settings.write('model', selectedModel)
}
```

**Do NOT** use `core.storage.write('config.json', ...)` for user-facing settings — use `core.settings` so that the settings extension and the backend share the same source of truth.

### 3.4 Cross-extension settings access

Reading or writing another extension's settings requires explicit permissions:

```json
"permissions": ["settings.read", "settings.write"]
```

```ts
// Read a single key from another extension's settings
const value = await core.settings.readExtension?.('com.nuxy.other', 'key')

// Read all settings from another extension at once
const all = await core.settings.readAllExtension?.('com.nuxy.other')

// Overwrite all settings for another extension
await core.settings.writeAllExtension?.('com.nuxy.other', { key: value })
```

---

## 4. Backend Rules

### 4.1 No direct Node.js imports

**NEVER import Node built-ins directly.**

```js
// WRONG
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { DatabaseSync } from 'node:sqlite'
```

Use `core.*` APIs instead. If the required API does not exist in `CoreContext`, it must be added to `packages/core` first.

### 4.2 File system via `core.fs`

```js
// Check if a file exists
const exists = await core.fs.fileExists('/some/path')

// Read a directory listing
const entries = await core.fs.readDir('/some/dir')

// Read a file as text
const text = await core.fs.readFile('/some/path', 'utf8')

// Read many small files (/proc, /sys) in one call: one entry per path, in order.
// A file that cannot be read gets { content: null, error: 'ENOENT' } instead of failing the call.
// At most 4096 paths; each file is cut at maxBytes (default 64 KiB, max 1 MiB, `truncated: true`).
const entries = await core.fs.readMany(['/proc/loadavg', '/proc/meminfo'], { maxBytes: 16384 })

// Write a file (optionally owner-only; mode also tightens an existing file)
await core.fs.writeFile('/some/path', data)
await core.fs.writeFile('/some/secret', data, { mode: 0o600 })

// Create directories recursively
await core.fs.mkdir('/some/dir', { recursive: true })

// Rename / move a file
await core.fs.rename('/old', '/new')

// Delete a file
await core.fs.rm('/some/path')

// Private temp directory (0700, unique) and removing an empty directory
const tmp = await core.fs.mkdtemp('my-ext-')
await core.fs.rmdir(tmp)

// Stat (type, size, mtime)
const stat = await core.fs.stat('/some/path')
```

### 4.3 Storage (sandboxed JSON) via `core.storage`

For structured data that belongs to the extension's own data directory, use the sandboxed storage API. Data is automatically namespaced by extension id.

```js
// Read (returns null if not found)
const data = await core.storage.read('history.json')

// Write
await core.storage.write('history.json', data)
```

Do not store data by manually constructing paths under `~/.nuxy/data/` — that bypasses sandboxing.

### 4.4 Database via `core.db`

When an extension requires a relational or FTS database:

```js
// Open an extension-scoped SQLite database by name
const db = await core.db.open('my-data')

// Execute SQL
await db.exec('CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, value TEXT)')

// Prepared statement
const stmt = db.prepare('INSERT INTO items (value) VALUES (?)')
stmt.run('hello')

// Query
const rows = db.prepare('SELECT * FROM items WHERE value LIKE ?').all('%search%')

// Close
db.close()
```

The database file is stored under the extension's data directory — extensions never touch the path directly.

### 4.5 Opening files / URLs via `core.shell`

```js
// Open a file or URL with the system default handler (xdg-open / open / start)
await core.shell.open('/path/to/file')
await core.shell.open('https://example.com')

// Execute an allowed command (requires 'shell' permission)
const result = await core.shell.exec('ffmpeg', ['-i', input, output])
```

Never call `execFile`, `exec`, `spawn`, or `child_process` directly.

### 4.6 Logging

```js
core.logger.info('Loaded successfully')
core.logger.warn('Something unexpected', { detail })
core.logger.error('Fatal error', err)
core.logger.silly('Verbose trace data')
```

Never use `console.log` / `console.error` in extensions.

### 4.7 Cross-extension calls

Extensions must not call each other directly. Use `core.extensions.invoke`:

```js
// WRONG — direct import or window.core.ipc from backend
import { register } from '../other-ext/backend.js'

// CORRECT
const result = await core.extensions.invoke('com.nuxy.other-ext', 'someChannel', payload)
```

`caller: true` must be set in manifest when making cross-extension calls.

### 4.8 Backend entry point

```ts
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { MyItem } from './types.ts'

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'my-extension' })

  core.ipc.handle('doSomething', async (payload: unknown): Promise<MyItem> => {
    const p = payload as { id: string }
    // ...
    return result
  })
}
```

All IPC handlers must return a value (or `undefined`). The kernel wraps them in `IpcResult<T>` automatically.

### 4.9 Public vs private IPC channels

Handlers are **private by default**. Private channels are reachable only from the same extension's frontend when `callerExtId` matches the target extension id.

To expose a channel to other extensions (or the shell), do **all three**:

1. List the channel in `manifest.json` → `ipc.public`
2. Register with `{ expose: 'public' }` in the backend
3. Add an example payload in `manifest.json` → `ipc.samples` (strongly recommended):

```json
{
  "ipc": {
    "public": ["getStatus", "add"],
    "samples": {
      "getStatus": {},
      "add": { "url": "magnet:?xt=..." }
    }
  }
}
```

IPC Explorer reads `ipc.samples` to pre-fill the invoke payload textarea. The kernel warns at startup when a public channel has no sample entry.

```ts
core.ipc.handle('getStatus', async () => ({ state: 'ready' }), { expose: 'public' })
core.ipc.handle('list', async () => torrents) // private — same-extension only
```

Cross-extension calls from worker backends use `core.extensions.invoke` (broker enforces public surface). Cross-extension calls from the renderer must pass caller identity:

```ts
import { invokeExtensionIpc } from '@nuxyorg/extension-sdk'

// Same-extension call — caller defaults to target
await invokeExtensionIpc('com.nuxy.my-tool', 'list', {})

// Cross-extension call — explicit caller
await invokeExtensionIpc('com.nuxy.qbittorrent', 'getStatus', {}, 'com.nuxy.nyaa')
```

Prefer a thin `utils/ipc.ts` wrapper per extension that calls `invokeExtensionIpc` with the extension's own id.

### 4.10 Notifications via `core.notifications`

Requires `"permissions": ["notifications"]`. Desktop notifications are shown by the kernel (on Linux via `notify-send`, so action buttons work on GNOME; elsewhere via Electron `Notification`).

```ts
const { id } = await core.notifications.show({
  title: core.i18n.t('reminder.title'),
  body: 'Tea',
  urgency: 'normal', // 'low' | 'normal' | 'critical'
  actions: [{ id: 'snooze', label: core.i18n.t('reminder.snooze') }], // max 3
  tag: `reminder:${reminder.id}`, // same tag replaces the previous notification
  openTool: `reminder/${reminder.id}`, // body click → nuxy://<extId>/reminder/<id>
})

const off = core.notifications.onAction((e) => {
  // e = { id, tag?, clicked?: true, action?: 'snooze' }
  if (e.action === 'snooze') snooze(e.tag)
})

await core.notifications.close(id) // e.g. when the reminder is deleted
```

- A body click shows the Nuxy window and opens **your own** tool through the normal deeplink path (`openTool` defaults to `true`; a string is a deeplink path/query; `false` only reports the click). Action buttons never open the tool.
- `onAction` is the only way to learn about interaction — `show()` resolves immediately with the id. Register the listener once at backend start; events are only delivered while the worker is running.
- Action ids must match `[A-Za-z0-9_.:-]` and must not be `default`. Labels must already be localised.
- Do not spam: one notification per user-visible event, and use `tag` for anything that updates.
- **Sound**: `sound: 'kalimba'` plays a sound with the notification (also on `core.island.show`, played once when the activity appears). The name resolves to your own `sounds/<name>.oga`, then a GNOME Clocks alarm (`glass-bell`, `sparkling`, …), then a freedesktop sound theme name. Names match `[a-z0-9-]`, never paths. The kernel plays at 20% volume and stays silent in GNOME Do Not Disturb. Make sound opt-out with a `settings.json` select (see the reminders extension).

### 4.11 Dynamic island via `core.island`

Requires `"permissions": ["island"]`. The island is a kernel-owned surface that springs out of a panel dot (the `nuxy-island@nuxyorg` GNOME Shell extension in `packaging/gnome/`). Use it for short, glanceable moments: a reminder is due, a countdown ends.

```ts
const { id, available } = await core.island.show({
  title: 'Tea',
  body: core.i18n.t('island.caption'),
  icon: 'alarm', // icon name from the active icon pack
  priority: 'high', // 'low' | 'normal' | 'high' | 'urgent'
  duration: 12_000, // ms on screen, clamped to 1500–60000 (default 6000)
  actions: [{ id: 'snooze', label: core.i18n.t('reminder.snooze') }], // max 2
  tag: `reminder:${reminder.id}`, // same tag replaces the previous activity
  openTool: `reminder/${reminder.id}`, // island click → nuxy://<extId>/reminder/<id>
})
if (!available) {
  // No anchor connected (GNOME extension missing) — nothing was shown.
  await core.notifications.show({ title: 'Tea' })
}

const off = core.island.onAction((e) => {
  // e = { id, tag?, clicked?: true, action?: 'snooze' }
})

await core.island.dismiss(id) // on screen or still queued
```

- One activity is on screen at a time. A higher `priority` interrupts the current one (which comes back later with its full duration), equal priority lets the newest win, and lower priority waits.
- While the anchor's monitor is fullscreen nothing is shown; queued activities appear when fullscreen ends.
- Clicking the panel dot closes what is open. When nothing is open it shows the **overview**: one status row per extension, with a live countdown to `endsAt` (a clock when no extension has a status). Clicking a row opens that extension's tool.

```ts
// One status per extension; call again to update, null to clear.
await core.island.setStatus({
  title: 'Tea',
  body: core.i18n.t('island.more', { count: 2 }),
  icon: 'alarm',
  endsAt: reminder.dueAt, // optional, epoch ms → live countdown
  openTool: `reminder/${reminder.id}`,
})
```

- Always handle `available: false` with a fallback (usually `core.notifications`).

**Live activity.** For state that lasts (the current lyric line, a running transfer), keep one persistent single-line activity instead of re-showing activities:

```ts
import { ISLAND_LIVE_ID } from '@nuxyorg/core'

await core.island.setLive({
  text: 'Hello bright world',
  // Optional word-by-word fill (karaoke). start/end are ms on `clock`.
  words: [
    { text: 'Hello', start: 1000, end: 1400 },
    { text: 'bright', start: 1400, end: 1900 },
    { text: 'world', start: 1900, end: 2600 },
  ],
  // The island extrapolates: t = elapsed + (Date.now() - at) * rate. rate 0 = paused.
  clock: { elapsed: positionMs, at: Date.now(), rate: playing ? 1 : 0 },
  actions: [{ id: 'next', label: core.i18n.t('actions.next'), icon: 'skip-forward' }], // max 3
  openTool: false, // default: a click is only reported
})

core.island.onAction((e) => {
  if (e.id !== ISLAND_LIVE_ID) return
  if (e.clicked) togglePlayback()
  if (e.action === 'next') next()
})

await core.island.setLive(null) // clear
```

- One live activity per extension, no expiry. It updates in place; `show()` activities take the screen and the live activity comes back after them. It hides in fullscreen and is cleared when your worker exits.
- It starts folded into the panel dot: a new live activity never pops the island open by itself. A dot click unfolds it and the next one folds it again; your updates keep arriving but stay hidden while folded. Once every live activity is cleared, the next one starts folded again. While a live activity exists the dot does not open the overview. Folding applies only to `setLive`: `core.island.show()` activities (a reminder, a finished download) always open the island over a folded live activity, so use `show()` with `priority: 'high'` or `'urgent'` for anything the user must see now, and `setLive` for ambient state such as now-playing.
- Send an update when the line or the play state changes, or when your clock drifted; the page animates the fill on its own. Do not send one per frame.
- Words fill from `--text-dim` to `--text-primary`. Without `words` the whole line is drawn highlighted.
- Media card: add `title`, `subtitle` and `artwork` (a small base64 png/jpeg data URL, e.g. from `core.media.getArtwork()`) and the island shows cover + title + buttons with the line below; `text` may then be `''`.
- Wheel: over a live activity each wheel gesture arrives as `onAction({ id: ISLAND_LIVE_ID, scroll: 1 | -1 })`. Show where the user is with `pager: { index, count }` (dots for 2–9 items).

### 4.12 Root commands via `core.elevate`

Requires `"permissions": ["elevate"]`. Never call `pkexec` or `sudo` through `core.shell`: run the program through the kernel so it honours the **admin session**.

```ts
import { runElevated } from '../shared/elevated.ts'

const res = await runElevated(core, 'journalctl', ['--vacuum-time=2weeks'], 60)
if (!res.ok) return showMissing(res.missing) // 'pkexec' or the program
if (res.code === 126) return cancelled() // password dialog dismissed
if (res.code === 127) return notAuthorized()
```

- Without an admin session each call goes through `pkexec` and asks for the password, exactly as before.
- While a session is open (the **Admin Session** tool, `sudo 15` in the omnibar) the call runs through a root helper the kernel started with one password prompt, without asking. `viaSession` tells which path ran.
- The session ends at its deadline, on `core.elevate.stop()` (Ctrl+D in the tool), or when Nuxy quits. The helper also exits by itself at the deadline and when the app goes away, so it can never outlive the chosen time.
- Commands run without a shell (`cmd` + `args`). The kernel logs every call with the caller's id.
- `elevate.session` (opening a session) is a separate grant: only the Admin Session tool declares it.

---

## 5. Frontend Rules

### 5.1 Frontend format

Frontend files are `.ts` files loaded at runtime via `nuxy-ext://` — no build step, no bundler.

`frontend.ts` is the **bootstrap file**: the first module the kernel loads when an extension's frontend activates. It can take three shapes depending on the extension type:

```typescript
// 1. Pure entry — tool extensions that only need to register a custom element
import './nuxy-tool-my-extension.ts'

// 2. Inline bootstrap — helper/theme with minimal setup (a few lines)
import './nuxy-gradient-layer.ts'
new GradientViewModel().mount()

// 3. Viewmodel delegation — helper/theme with non-trivial lifecycle logic
import './nuxy-gradient-layer.ts'
import { GradientViewModel } from './gradient-viewmodel.ts'
new GradientViewModel().mount()
```

`frontend.ts` must **never** contain render logic, templates, or direct DOM construction.
See `FRONTEND_STRUCTURE_GUIDE.md` for the full decision guide.

The custom element itself lives in `nuxy-tool-<name>.ts`. Use vanilla `HTMLElement` or `LitElement` (from the `lit` package):

**Vanilla HTMLElement pattern:**

```typescript
import type { NuxyToolElement } from '@nuxyorg/core'
import { MyController } from './my-controller.ts'

const TAG = 'nuxy-tool-my-extension'

export class NuxyToolMyExtensionElement extends HTMLElement implements NuxyToolElement {
  private controller: MyController | null = null
  private _query = ''
  private _committedQuery = ''
  private _extensionId = ''

  connectedCallback(): void {
    this.classList.add('nuxy-tool-my-extension')
    this.controller = new MyController(() => this.render())
    this.controller.connect()
    this.render()
  }

  disconnectedCallback(): void {
    this.controller?.disconnect()
    this.controller = null
    this.replaceChildren()
  }

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.controller?.setQuery(next)
  }
  get query() {
    return this._query
  }

  set committedQuery(value: string) {
    this._committedQuery = value ?? ''
  }
  get committedQuery() {
    return this._committedQuery
  }

  set extensionId(value: string) {
    this._extensionId = value ?? ''
  }
  get extensionId() {
    return this._extensionId
  }

  private render(): void {
    if (!this.controller) return
    this.replaceChildren(renderMyApp(this.controller))
  }
}

customElements.define(TAG, NuxyToolMyExtensionElement)
```

**LitElement pattern (also valid):**

```typescript
import { LitElement, html, css, customElement, state } from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'

@customElement('nuxy-tool-my-extension')
export class NuxyToolMyExtensionElement extends LitElement implements NuxyToolElement {
  @state() private items: MyItem[] = []
  @state() private selectedIndex = -1

  private _query = ''
  private _extensionId = ''

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.filterItems()
  }
  get query() {
    return this._query
  }
  set committedQuery(_: string) {}
  get committedQuery() {
    return ''
  }
  set extensionId(v: string) {
    this._extensionId = v
  }
  get extensionId() {
    return this._extensionId
  }

  async connectedCallback() {
    super.connectedCallback()
    // load data
  }

  render() {
    const { List, ListItem, EmptyState } = (window as any).UI || {}
    return html`...`
  }
}
```

No JSX, no `window.React`. `LitElement` with `html\`\``template literals is the standard approach for UI construction. The legacy`h()`helper from`extensions/ce-utils.ts` is deprecated and scheduled for removal.

**Lit reactive properties — use `declare`, never class-field initializers:**

```typescript
// ✅ Correct — reactive updates work when parent sets .keys=
@property({ type: String, attribute: 'keys' })
declare keys: string

// ❌ Banned — class field shadows @property setter; dynamic updates skip requestUpdate()
@property({ type: String }) keys = ''
```

Same rule applies to `@state()`. See [class-field shadowing](https://lit.dev/msg/class-field-shadowing).

Relative imports from `utils/` work via `nuxy-ext://` resolution — the protocol server transpiles each `.ts` file on demand.

**Rules:**

- `utils/` files are pure `.ts` with no window.UI dependencies.
- No file may import from outside the extension folder.
- The custom element must be named `nuxy-tool-<name>` and declared in `entry.element` in the manifest.

### 5.2 UI Kit only — no custom components

All UI must be built exclusively with `@nuxyorg/ui` components accessed via `window.UI`. If a component you need does not exist, **add it to `packages/ui`** before using it. Do not implement it inline in the extension.

```typescript
// WRONG — custom component in extension
function renderMyButton(children: string) {
  const el = document.createElement('button')
  el.style.background = 'blue'
  el.append(children)
  return el
}

// CORRECT — use UI kit
const { Tag } = (window as any).UI || {}
Tag?.({ children: 'New' })
```

**Deprecated components.** Some ui-default elements are deprecated and scheduled for removal: overlays (`nuxy-modal`, `nuxy-alert-dialog`, `nuxy-dropdown-menu`), hover- or mouse-only controls (`nuxy-tooltip`, `nuxy-button`, `nuxy-icon-button`, `nuxy-file-input`) and unused ones (`nuxy-tabs`, `nuxy-table-*`, `nuxy-card` and others). The full list, each with its replacement, is in `extensions/ui-default/src/deprecated.ts`. Using one logs a console warning, and `pnpm run nuxy-doctor` (and the pre-commit hook) rejects it.

Destructure all components at the top of the render method or at the module level:

```typescript
render() {
  const { List, ListItem, ListItemBody, ListItemText, ListItemMeta, EmptyState } = (window as any).UI || {}
  // ...
}
```

### 5.3 Keyboard-only interaction — no mouse-only buttons

All actions must be accessible via keyboard. Clickable elements are only permitted as a secondary affordance when a keyboard binding already covers the same action.

- **NEVER** render a `<button>` or clickable element as the **only** way to trigger an action.
- **NEVER** use `onClick` for primary list navigation — use `useListNavigation` from `window.UI`.
- **NEVER** add `onClick` that has no corresponding keyboard shortcut.

The examples below are shown conceptually — use `h()` or LitElement `html\`\`` in practice:

```
// WRONG — only mouse-clickable
ListItem with onClick as sole interaction

// CORRECT — keyboard via useListNavigation, onClick is an optional affordance
const { selectedIndex } = _useListNavigation(items, {
  onEnter: (item) => handleOpen(item),
})
// ...
ListItem with active={idx === selectedIndex}
```

### 5.4 Input via Omnibar

Extensions must not render their own `<input>` or `<textarea>`. All text input comes through the shell's omnibar and is delivered to the custom element via the `query` property setter.

```typescript
// CORRECT — receive query via property setter
set query(value: string) {
  const next = value ?? ''
  if (this._query === next) return
  this._query = next
  this.controller?.setQuery(next) // react to query changes
}

// WRONG — own input element
const input = document.createElement('input')
input.value = localQuery
```

### 5.5 No inline styles — use theme tokens

Never use hardcoded colors, spacing values, or magic numbers in `style` assignments or CSS strings. Use CSS custom properties from the active theme.

```typescript
// WRONG
el.style.color = '#ef4444'
el.style.background = 'rgba(0,0,0,0.2)'
el.style.padding = '16px'

// CORRECT
el.style.color = 'var(--color-danger)'
el.style.background = 'var(--surface-overlay)'
el.style.padding = 'var(--space-4)'
```

For layout primitives (flex, grid, height) that do not need theming, inline styles are acceptable only when no UI kit component fits and the value is purely structural (not a color/border/shadow).

### 5.6 No emojis in UI

Do not use emoji characters as icons or visual affordances. Use icon components from `window.UI` (`IconFile`, `IconCode`, etc.) or request a new icon in `packages/ui/src/components/Icon.tsx`.

```typescript
// WRONG
const span = document.createElement('span')
span.textContent = '📁 ' + item.title

// CORRECT
const { IconFile } = (window as any).UI || {}
const icon = IconFile?.()
if (icon) container.append(icon)
container.append(item.title)
```

### 5.7 Keyboard actions via `useToolKeyActions` / `useListNavigation`

These utilities are called from inside `connectedCallback` or a controller class.

```typescript
const _useToolKeyActions = ((window as any).UI || {}).useToolKeyActions || (() => {})
const _useListNavigation =
  ((window as any).UI || {}).useListNavigation ||
  (() => ({ selectedIndex: -1, setSelectedIndex: () => {}, selectedItem: null }))

// Simple list navigation
const { selectedIndex, setSelectedIndex } = _useListNavigation(items, {
  onEnter: (item) => handleSelect(item),
  enterLabel: 'Open',
  enterHint: 'Enter',
  extraActions: [
    {
      key: 'Enter',
      modifiers: ['shift'],
      label: 'Open folder',
      hint: ['⇧', 'Enter'],
      handler: () => {
        /* ... */
      },
    },
  ],
})

// Custom key bindings (for non-list views)
_useToolKeyActions([
  {
    key: 'ArrowUp',
    label: 'Previous',
    hint: '↑↓',
    handler: () => {
      /* ... */
    },
  },
  {
    key: 'ArrowDown',
    label: 'Next',
    handler: () => {
      /* ... */
    },
  },
  {
    key: 'Enter',
    label: 'Select',
    hint: '↵',
    handler: () => {
      /* ... */
    },
  },
  {
    key: 'Escape',
    label: 'Back',
    breadcrumb: ['Details'], // required on every Escape action, see below
    hint: 'Esc',
    handler: () => {
      /* ... */
    },
  },
])
```

#### `breadcrumb` — an Esc that does not close the tool (mandatory)

Without an active Escape action, Esc closes the tool. An Escape action that is active instead keeps the user in the tool (a sub-view, a form, a focused detail panel, a selection, a running scan), so it **must** declare `breadcrumb`: the screens it steps back from, outermost first, localized like `label`. While the action is active the omnibar shows them after the tool name, so the user always sees where Esc goes:

```
🔍 › Disk Usage › Largest files
🔍 › Calendar › New event
🔍 › World Clock › 2 selected
```

The shell reads the first active, unmodified Escape action (the one Esc runs). Build the label from current state (the action getter runs on every `refreshShellActions`). `extensions/escape-breadcrumb.test.ts` fails for any `key: 'Escape'` action without `breadcrumb`, and the shell logs a warning for one at runtime. `DetailPanel.actions()` takes it as `labels.breadcrumb` (usually the selected row's name).

A running task (a scan, a generation) is not a screen: do not name it in the breadcrumb. Show it with `core.shell.setOmniBarLoading(true)` (the omnibar spinner; cleared when the tool changes) and keep only the screens in the breadcrumb, or `breadcrumb: []` when there are none.

#### `activeOn` — conditional activation

Use the optional `activeOn` predicate to make a shortcut (and its shortcut-bar hint) active only when a specific UI state is met — for example, when an item is selected in a list.

```typescript
_useToolKeyActions([
  {
    key: 'ArrowUp',
    label: 'Navigate',
    hint: '↑↓',
    // no activeOn — always enabled
    handler: () => setSelectedIndex((i) => Math.max(-1, i - 1)),
  },
  {
    key: 'ArrowDown',
    label: '', // empty: paired with ArrowUp hint above, no separate hint needed
    handler: () => setSelectedIndex((i) => Math.min(i + 1, items.length - 1)),
  },
  {
    key: 'Enter',
    label: 'Copy',
    hint: '↵',
    activeOn: () => selectedIndex >= 0, // hidden + inactive when nothing selected
    handler: () => handleCopy(filteredItems[selectedIndex]),
  },
  {
    key: 'd',
    label: 'Delete',
    hint: 'D',
    activeOn: () => selectedIndex >= 0,
    handler: () => handleDelete(filteredItems[selectedIndex]),
  },
  {
    key: 's',
    label: 'Search',
    hint: 'S',
    activeOn: () => selectedIndex >= 0, // only meaningful when an item is focused
    handler: () => setSelectedIndex(-1),
  },
])
```

**Rules for `activeOn`:**

- Must be a `() => boolean` closure — it reads your component's current state directly.
- When `activeOn()` returns `false`, the handler is **not** called even if the key is pressed.
- The shortcut-bar **hint is also hidden** when `activeOn()` returns `false`.
- `activeOn` is evaluated at keydown time, using the latest state via the `actionsRef` pattern.
- `activeOn` also decides Ctrl+K visibility for `showInMenu` actions, unless you set `menuActiveOn`.

#### List focus rule (omnibar ⇄ list) — mandatory

While the omnibar has focus, **no list row is selected or highlighted**. Focus and selection are the same thing:

- **ArrowDown** in the omnibar moves focus to the first row and disables the omnibar (`controlOmniBar('hide')`). **ArrowUp** on the first row gives focus back (`controlOmniBar('show')`) and clears the selection. Typing (a new query) also gives focus back.
- In a list, encode this as `selectedIndex === -1` (`OMNIBAR_INDEX`). Start at `-1`, never at `0`. In a grid, a tile dashboard or a two-level view that keeps its own cursor, keep a `listFocused` flag that changes **only** together with the omnibar (`hide` when it becomes true, `show` when it becomes false), and draw no highlight while it is false.
- A key that acts on a row **without a modifier** (Space, Delete, single letters) is `activeOn` only while the list has focus. The shell enforces this too: while the omnibar has focus it never passes plain Space, Delete or letters to a tool. Only plain Backspace (back on an empty omnibar) gets through.
- **Enter from the omnibar** may act on the **first result** once text is typed (type + Enter), with no row highlighted; the footer label says what it does. That is an input-level shortcut, not a selection. Commands that are hard to undo (Power) still need ↓ first.
- A prompt that answers with Delete (discard / cancel) moves focus off the omnibar while it is open and gives it back afterwards.

Use the helpers in `extensions/ui-default/src/hooks/list-focus.ts` (`@nuxyorg/ui` exports them too):

```typescript
import {
  OMNIBAR_INDEX,
  clampListFocus,
  listHasFocus,
  listNavKeyAction,
  releaseListFocus,
} from '../ui-default/src/hooks/list-focus.ts'

// state: { selectedIndex: OMNIBAR_INDEX }
setQuery(query) {
  this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
}
afterRowsChanged() {
  this.store.setState({ selectedIndex: clampListFocus(this.state.selectedIndex, this.rows.length) })
}
getKeyActions() {
  const focused = listHasFocus(this.state.selectedIndex)
  return [
    listNavKeyAction({
      label: t('actions.navigate'),
      getIndex: () => this.state.selectedIndex,
      setIndex: (i) => this.store.setState({ selectedIndex: i }),
      getCount: () => this.rows.length,
    }),
    { key: 'Delete', label: t('actions.remove'), activeOn: () => focused && !!this.selected, handler },
  ]
}
```

`moveListFocus` / `nextListIndex` do the same step for grids (`±cols`) and pages. A controller that sets `selectedIndex` in many places can call `bindListFocus(this.store, (s) => s.selectedIndex)` once in `connect()` instead: it hides / shows the omnibar on every change across `-1`. `extensions/list-focus.test.ts` checks that list controllers start on the omnibar and that plain row keys declare `activeOn`.

#### `menuActiveOn` — Ctrl+K works without list focus

Some keys need list focus although they have a modifier: in the omnibar, Ctrl+A selects its text, so "Select all" is `activeOn` only with list focus. The Ctrl+K palette is an explicit choice, though, and can offer the action from anywhere. Give such actions a `menuActiveOn` without the focus check; the palette uses it instead of `activeOn`, and the key binding keeps `activeOn`:

```typescript
{
  id: 'weather-select-all',
  key: 'a',
  modifiers: ['ctrl'],
  label: t('actions.selectAll'),
  showInMenu: savedCount > 0,
  activeOn: () => listFocused && savedCount > 0, // the key
  menuActiveOn: () => savedCount > 0, // Ctrl+K
  handler: () => toggleAll(),
}
```

**Triggering hint refresh:** When your selection state changes, dispatch `nuxy-key-hints-changed` so the shell re-evaluates which hints to show:

```typescript
// In a controller or LitElement updated() lifecycle:
window.dispatchEvent(new CustomEvent('nuxy-key-hints-changed'))
// Call this whenever the state that drives your activeOn predicates changes.
```

### 5.8 IPC calls from frontend

```typescript
// Invoke your own backend
window.core.ipc
  .invoke(EXT_ID, 'channelName', payload)
  .then((res) => {
    if (res?.success) {
      /* ... */
    }
  })
  .catch(console.error)

// Kernel built-ins
window.core.ipc.invoke('kernel', 'getThemeByName', { name })
window.core.themes?.list()
window.core.icons?.listPacks()
window.core.window?.hide()
```

### 5.9 No cross-extension IPC from frontend

Frontends may only call their own backend (`EXT_ID`) or `kernel`. They must not call another extension's IPC channels directly. If data from another extension is needed, the backend should proxy it.

### 5.10 Layout components

Use layout primitives from the UI kit:

| Layout need           | Component           |
| --------------------- | ------------------- |
| Two-column split      | `TwoPanel`          |
| Vertical tabs sidebar | `TabBar` (vertical) |
| Scrollable item list  | `List`              |
| Empty / zero state    | `EmptyState`        |
| Alert / banner        | `Alert`             |
| Dropdown picker       | `SelectBox`         |
| Grid                  | `Grid` / `GridItem` |
| Section divider       | `SectionHeader`     |

#### Scrollable right panel — must always be reachable from the keyboard

If the right panel of a `TwoPanel` can overflow (properties, history, logs, long text…), the user **must** always be able to move focus into it and scroll it with the keyboard — never only with the mouse wheel. Use the shared `DetailPanel` (`extensions/shared/detail-panel.ts`); do not hand-roll it:

- Controller: `readonly detailPanel = new DetailPanel({ isFocused, setFocused, refresh })` with a `detailFocused` state field; spread `...this.detailPanel.actions(prefix, labels, { focusable: true })` into the key actions; gate the list's ↑↓ with `!this.state.detailFocused`; call `detailPanel.reset()` whenever the panel shows another row; `detailPanel.destroy()` on disconnect.
- Element: `new DetailPanelBinding(() => this.controller?.detailPanel)`, bound with a **stable** `ref` callback on the element that actually scrolls (the right slot, or the inner page that has `overflow:auto`), `schedule()` from `updated()`, `destroy()` on disconnect. An inline arrow `ref((el) => …)` unbinds on every render and drops the focus.
- Keys (given by `DetailPanel`): `→` (and `↵` unless Enter already acts on the row) enters the panel only while it overflows; `↑↓` scroll it; `←` / `Esc` return to the list. A panel that fits shows no extra keys.
- Without a list on the left (`focusable: false`), `↑↓` scroll the panel directly.

Reference implementations: `pc-health`, `agent-usage`, `network-doctor`, `speed-test`.

### 5.11 Window / shell events

Communicate with the shell via `window.dispatchEvent(new CustomEvent(...))` for approved channels only:

| Channel                       | Purpose                                                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nuxy-shell-footer-hints`     | Set footer shortcut hints (`detail: HTMLElement \| null`)                                                                                                           |
| `nuxy-shell-omni-bar-control` | Show or hide the omnibar (`detail: { action: 'show' \| 'hide' }`)                                                                                                   |
| `nuxy-register-actions`       | Register command palette actions (`detail: Action[]`)                                                                                                               |
| `nuxy-settings-updated`       | Notify that settings changed (`detail: settingsObj`)                                                                                                                |
| `nuxy-key-hints-changed`      | Ask the shell to re-evaluate which key-action hints are active (no detail needed). Dispatch this whenever the state that drives your `activeOn` predicates changes. |
| `nuxy-locale-changed`         | Emitted by the settings extension when the user changes `preferredLanguages`. `useTranslation` listens to this automatically — no manual handling required.         |

Do not dispatch or listen for arbitrary custom events not listed here.

#### Shell API (`window.core.shell`)

Besides the footer/Ctrl+K registration (`registerShellActions`), tools may use:

| Call                                 | Purpose                                                                                                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `controlOmniBar(action)`             | `'show'` / `'hide'` / `'clear'`, or `{ type: 'set', value }` to replace the query (e.g. inserting a filter token).                                                                                   |
| `openTool(toolId, query?)`           | Switch to another tool with `query` as its omnibar text, e.g. `openTool('com.nuxy.packages', 'libgweather-4 python-gobject')` for an "install missing dependencies" action. Unknown ids are ignored. |
| `returnToShell()`                    | Leave the tool and go back to the home page.                                                                                                                                                         |
| `setSearchPlaceholder(text \| null)` | Override the omnibar placeholder while the tool is active.                                                                                                                                           |

Prefer `openTool` over dispatching a `nuxy://<tool-id>/…` deeplink for in-app navigation. Deeplinks still work (the path arrives as `committedQuery`); the Package Manager accepts `nuxy://com.nuxy.packages/<packages>` and `nuxy://com.nuxy.packages/search?q=<packages>` and puts the packages in the omnibar.

**Deeplink source.** Alongside `committedQuery`, the tool host sets `deeplinkSource` on the tool element (`NuxyToolElement.deeplinkSource`): `'external'` when the link came from outside Nuxy (a browser, `xdg-open`, the control socket), `'internal'` when Nuxy dispatched it (`window.core.deeplink.dispatch`, Ctrl+K commands, notification and island clicks), and `null` when the tool was not opened from a deeplink. Treat an `external` path as untrusted input: never start a side effect (a download, an install, a message) from it without the user confirming in the tool.

**Backspace precedence.** Backspace on an empty omnibar returns to the shell, **unless** the tool has an active, unmodified `Backspace` `ShellAction` (no `modifiers`, `activeOn()` true). In that case the key stays in the tool (e.g. "go up one level"). Make such actions' `activeOn` false when there is nothing to go back to, so the user can still leave the tool.

### 5.12 Scroll viewports — never use native `scrollIntoView`

Never use the native browser `el.scrollIntoView()` directly in extension views or hooks. Calling native `scrollIntoView` on deep elements causes side-effects that scroll the main window viewport/shell, breaking the fixed dual-pane layout.

Instead, use the custom `smoothScrollIntoViewIfNeeded` utility from `window.UI`:

```tsx
// WRONG — native scrollIntoView scrolls the entire browser window/outer layout
el.scrollIntoView({ behavior: 'smooth', block: 'start' })

// CORRECT — scrolls only the local parent scrollable container smoothly
const { smoothScrollIntoViewIfNeeded } = window.UI || {}
if (el && smoothScrollIntoViewIfNeeded) {
  smoothScrollIntoViewIfNeeded(el)
}
```

### 5.13 No imperative DOM manipulation

Extension UI must be **declarative**. All visible structure belongs in Lit `html\`\``templates (or real`<slot>` projection). Do not build or patch the DOM imperatively in tool elements, ui-default components, or controllers that own UI.

**Banned in extension source** (enforced by ESLint `no-restricted-syntax` on `extensions/**/*.ts`):

| Pattern                                                                                 | Why                                                             |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `.innerHTML =`, `.outerHTML =`, `insertAdjacentHTML()`                                  | Bypasses Lit diffing; XSS risk; breaks focus and a11y           |
| `document.createElement`, `document.body.appendChild`                                   | Imperative trees; use `html\`\``and`<nuxy-portal>` for overlays |
| `replaceChildren`, `this.appendChild`, `removeChild`, `insertBefore` on component hosts | Fights Lit's renderer; use `requestUpdate()` + `render()`       |
| `querySelector` / `querySelectorAll` on `this`, `document`, or shadow roots for refs    | Fragile; use `@query`, `ref()`, or template bindings            |

```typescript
// WRONG — imperative icon injection
this.iconHost.innerHTML = window.core.icons.get('search') ?? ''

// CORRECT — declarative icon component
html`<nuxy-icon name="search"></nuxy-icon>`

// WRONG — manual dropdown mount
document.body.appendChild(this.dropdownEl)

// CORRECT — portal in render()
html`<nuxy-portal .open=${this.open}>${this.renderMenu()}</nuxy-portal>`

// WRONG — ref via querySelector
const input = this.querySelector('input') as HTMLInputElement

// CORRECT — Lit ref or @query
@query('input') private inputEl!: HTMLInputElement
// or: html`<input ${ref((el) => { this.inputEl = el as HTMLInputElement })} />`
```

**Use instead:**

- Lit `html\`\``, `repeat()`, `map()`, and named/default `<slot>` elements
- `@query` / `ref()` for element references after render
- `<nuxy-portal>` for modals, dropdowns, and other body-mounted layers
- Shared ui-default utilities: `focus-trap.ts`, `mirror-attrs.ts`, `parse-options.ts`

**Allowlisted exceptions** (kernel-adjacent or unavoidable browser APIs — do not copy these patterns into new code):

- `render-markdown.ts`, `nuxy-tool-host.ts`, `nuxy-portal.ts`
- `scroll-into-view.ts` (scroll helper; internal DOM walk only)
- `gradient/gradient.ts` (minified third-party WebGL bundle)

**Always OK:** `tests/**`, `*.test.ts`, `e2e.spec.ts` — Playwright and unit tests may use `querySelector` to assert DOM.

See also: [DOM Manipulation Rules](../website/docs/extensions/dom-manipulation.md) · enforced locally via `pnpm lint`.

---

## 6. Localisation (i18n)

Extensions that support multiple languages declare a `locales` block in their manifest and ship one JSON translation file per locale under a `locales/` directory.

### 6.1 File layout

```
extensions/
  my-extension/
    manifest.json
    locales/
      en.json          # default locale
      tr.json
      ja.json
```

### 6.2 Manifest declaration

```json
{
  "locales": {
    "default": "en",
    "supported": ["en", "tr", "ja"]
  }
}
```

| Field       | Required | Description                                                                      |
| ----------- | -------- | -------------------------------------------------------------------------------- |
| `default`   | Yes      | BCP 47 fallback locale when no preferred language matches.                       |
| `supported` | Yes      | All BCP 47 locale codes the extension ships. Scanner warns if a file is missing. |
| `dir`       | No       | Subdirectory with locale files. Defaults to `"locales"`.                         |

### 6.3 Translation file format

```json
{
  "meta": {
    "name": "Benim Uzantım",
    "direction": "ltr"
  },
  "hello": "Merhaba",
  "greeting": "Merhaba, {name}!",
  "section": {
    "nested": "İç içe değer"
  },
  "items": {
    "one": "{count} öğe",
    "other": "{count} öğe"
  }
}
```

| Feature          | Syntax                         | Notes                                                     |
| ---------------- | ------------------------------ | --------------------------------------------------------- |
| Simple key       | `"hello": "Merhaba"`           | Accessed as `t('hello')`                                  |
| Nested key       | `{ "a": { "b": "val" } }`      | Accessed as `t('a.b')`                                    |
| Interpolation    | `"Hi {name}!"`                 | `t('key', { name: 'Ali' })` → `"Hi Ali!"`                 |
| Plurals          | `{ "one": "…", "other": "…" }` | `t('items', { count: 3 }, 3)`                             |
| `meta.name`      | Translated extension name      | Overrides the display name in the tool list               |
| `meta.direction` | `"ltr"` / `"rtl"`              | Informational; direction is auto-detected from the locale |

**Rules:**

- The `meta` key is reserved and ignored by the translation lookup.
- Plural keys must be an object whose _all_ keys are CLDR plural categories (`zero`, `one`, `two`, `few`, `many`, `other`). Any mixed object is treated as a nested group.
- Unresolved `{placeholder}` values are left as-is (not stripped).
- Missing keys return the key string itself; a `silly`-level warning is logged in the backend.

### 6.4 Locale resolution

The kernel resolves the best locale for each extension using an ordered preference chain:

```
User's preferredLanguages list (Settings → Language)
  ↓ (for each candidate)
  1. Exact match        ("tr-TR" === "tr-TR")
  2. Language match     ("tr-TR" → "tr")
  3. Region variant     ("tr" → "tr-TR")
  ↓ none matched
System OS locale (app.getLocale())
  ↓ none matched
Extension's declared default locale
```

### 6.5 Using i18n in the backend

`core.i18n` is populated before `register()` is called. No async setup needed.

```ts
import type { CoreContext } from '@nuxyorg/extension-sdk'

export function register(core: CoreContext): void {
  core.ipc.handle('getSomething', async () => {
    const label = core.i18n.t('section.label')
    const msg = core.i18n.t('greeting', { name: 'World' })
    const count = core.i18n.t('items', { count: 5 }, 5)
    core.logger.info(`locale=${core.i18n.locale}, dir=${core.i18n.dir}`)
    return { label, msg, count }
  })
}
```

If the extension has no `locales` declaration, `core.i18n.t(key)` returns `key` unchanged.

### 6.6 Using i18n in the frontend

Use the `useTranslation` hook from `window.UI`. It fetches translations from the kernel on mount and re-fetches automatically when the `nuxy-locale-changed` event fires (i.e. when the user changes their language preferences).

```typescript
const EXT_ID = 'com.nuxy.my-extension'
const _useTranslation =
  ((window as any).UI || {}).useTranslation ||
  (() => ({
    t: (key: string) => key,
    locale: 'en',
    dir: 'ltr' as const,
  }))

// Inside connectedCallback or a controller:
async connectedCallback() {
  super.connectedCallback?.()
  const { t, dir } = _useTranslation(EXT_ID)
  this.style.direction = dir

  const hello = t('hello')
  const greeting = t('greeting', { name: 'World' })
  const count = t('items', { count: 3 }, 3)
  this.render()
}
```

**Rules:**

- Always define a safe fallback for `useTranslation` in case the UI kit version doesn't include it yet.
- Pass `dir` to the root container's `style.direction` for RTL language support.
- `useTranslation` returns `{ t, locale, dir }`. Do not call `window.core.ipc.invoke('kernel', 'getExtensionTranslations', ...)` directly — use the hook instead.

### 6.7 RTL layout

When `dir === 'rtl'`, logical CSS properties (`margin-inline-start`, `padding-inline-end`, etc.) are preferred over physical ones (`margin-left`, `padding-right`). The `direction` CSS property should be set on the extension root element:

```typescript
this.style.direction = dir // all child elements inherit RTL automatically
```

---

## 7. TypeScript Rules

All extensions must be written in TypeScript. JavaScript (`.js`) extension files are no longer accepted.

### 6.1 File naming

| File                     | Extension                         |
| ------------------------ | --------------------------------- |
| Backend logic            | `backend.ts`                      |
| Backend tests            | `tests/backend.test.ts`           |
| E2E spec                 | `tests/e2e.spec.ts`               |
| Frontend entry point     | `frontend.ts`                     |
| Custom element           | `nuxy-tool-<name>.ts`             |
| Element unit tests       | `tests/nuxy-tool-<name>.test.ts`  |
| Controller (state/IPC)   | `<name>-controller.ts`            |
| Controller tests         | `tests/<name>-controller.test.ts` |
| DOM helpers              | `<name>-dom.ts`                   |
| Extension-specific types | `types.ts` or `types/index.ts`    |
| Utility/helper modules   | `helper-name.ts` (in `utils/`)    |
| Utility tests            | `tests/<helper-name>.test.ts`     |
| Build artifacts          | `dist/frontend.js` etc.           |

### 6.2 Types file — extension-local interfaces

Every extension with non-trivial data must have a `types.ts` defining its interfaces. **Never put extension-specific types in shared packages.**

```ts
// extensions/my-extension/types.ts

export interface MyItem {
  id: string
  title: string
  createdAt: string
}

export interface CreatePayload {
  title: string
}

export interface UpdatePayload {
  id: string
  title?: string
}
```

### 6.3 Backend typing

```ts
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { MyItem, CreatePayload } from './types.ts'

export function register(core: CoreContext): void {
  let items: MyItem[] = []

  core.registry.registerTool({ name: 'my-extension' })

  core.ipc.handle('getItems', async (): Promise<MyItem[]> => {
    return items
  })

  core.ipc.handle('createItem', async (payload: unknown): Promise<MyItem> => {
    const { title } = payload as CreatePayload
    const item: MyItem = { id: crypto.randomUUID(), title, createdAt: new Date().toISOString() }
    items.push(item)
    await core.storage.write<MyItem[]>('items.json', items)
    return item
  })
}
```

- IPC handler payloads arrive as `unknown` — cast with `as MyPayloadType` after validation.
- Use generic storage reads: `core.storage.read<MyItem[]>('data.json')`.

### 6.4 Frontend typing

Define your IPC channel contract in `types.ts` using `IpcChannelMap`, then use `TypedInvoker` in the frontend to get channel-name autocomplete and typed return values.

```ts
// types.ts
import type { IpcChannelMap } from '@nuxyorg/extension-sdk'

export interface MyItem {
  id: string
  title: string
  createdAt: string
}

export interface IpcChannels extends IpcChannelMap {
  getItems: { input: void; output: MyItem[] }
  createItem: { input: { title: string }; output: MyItem }
  deleteItem: { input: string; output: void }
}
```

In a controller class, use `TypedInvoker` for typed IPC:

```typescript
import type { TypedInvoker } from '@nuxyorg/extension-sdk'
import type { MyItem, IpcChannels } from './types.ts'

export class MyController {
  items: MyItem[] = []

  // Typed IPC helper — channel names and return types come from IpcChannels in types.ts
  private invoke: TypedInvoker<IpcChannels> = async (channel, ...args) => {
    const res = await window.core.ipc.invoke('com.nuxy.my-extension', channel, args[0])
    if (!res?.success) throw new Error(res?.error ?? 'IPC failed')
    return res.data
  }

  async connect(): Promise<void> {
    this.items = await this.invoke('getItems') // return type is MyItem[] — no cast needed
    this.onUpdate()
  }

  constructor(private onUpdate: () => void) {}
}
```

---

### 6.6 TypeScript config

Extensions are covered by `extensions/tsconfig.json`. The config:

- Uses `"jsx": "preserve"` (`.tsx` files are valid but JSX is not used — all DOM is built with `h()` or Lit `html\`\``)
- Enables `"experimentalDecorators": true` for Lit `@customElement`, `@state()`, etc.
- Resolves `@nuxyorg/extension-sdk`, `@nuxyorg/core`, `@nuxyorg/ui` from the workspace packages
- Does **not** emit files — transpilation is done at runtime by the protocol server
- Includes a path alias for `vitest` pointing to `src/node_modules/vitest`

### 6.7 Global window types

`extensions/global.d.ts` declares the runtime globals available to all frontends:

- `window.UI` — all exports from `@nuxyorg/ui`
- `window.core.ipc`, `window.core.window`, `window.core.icons`, `window.core.themes`

This file is picked up automatically by `extensions/tsconfig.json`.

---

## 8. Core API Reference

### Currently available (`CoreContext`)

```ts
core.clipboard.readText()             // → Promise<string>
core.clipboard.readTextInfo()         // → Promise<{ text, concealed }>  (text is '' for a password-manager secret; use for history/watchers)
core.clipboard.writeText(text)        // → Promise<void>
core.clipboard.readImage()            // → Promise<string | null>  (data URL)
core.clipboard.writeImage(dataURL)    // → Promise<void>
core.clipboard.writeFiles(paths)      // → Promise<void>
core.clipboard.readFiles()            // → Promise<string[]>  (file-manager copy; macOS/Windows: first file only)

core.fs.fileExists(path)              // → Promise<boolean>

core.storage.read<T>(file)            // → Promise<T | null>   (JSON, namespaced by ext id)
core.storage.write<T>(file, data)     // → Promise<void>   (files 0600, dir 0700)

core.media.getNowPlaying()            // → Promise<NowPlaying | null>  (positionMs/capturedAt, durationMs, trackId, lyrics when the player reports them)
core.media.listPlayers()              // → Promise<NowPlaying[]>  every player with a track (each with `source`)
core.media.getArtwork({ source? })    // → Promise<string | null>  96 px PNG data URL of the cover
core.media.control(cmd, { source? })  // → Promise<boolean>  'play' | 'pause' | 'playPause' | 'next' | 'previous' (MPRIS on Linux)

core.notifications.show(opts)         // → Promise<{ id }>   (needs "notifications")
core.notifications.close(id)          // → Promise<void>
core.notifications.onAction(cb)       // → unsubscribe fn; cb({ id, tag?, clicked?, action? })

core.island.show(opts)                // → Promise<{ id, available }>   (needs "island")
core.island.dismiss(id)               // → Promise<void>
core.island.setStatus(status | null)  // → Promise<void>   (dot-click overview row)
core.island.setLive(live | null)      // → Promise<{ available }>   (persistent single line, word fill)
core.island.onAction(cb)              // → unsubscribe fn; cb({ id, tag?, clicked?, action? })

core.deeplinks.onBackground(cb)       // → unsubscribe fn; cb(DeeplinkPayload) for deeplinks.background paths

core.elevate.run({ cmd, args, timeoutSecs? }) // → Promise<{ code, stdout, stderr, viaSession, timedOut? }>  (needs "elevate")
core.elevate.status()                 // → Promise<{ active, startedAt, expiresAt }>
core.elevate.start(minutes)           // → Promise<status>  (needs "elevate.session"; asks the password once)
core.elevate.stop()                   // → Promise<status>

core.extensions.invoke(id, ch, data)  // → Promise<IpcResult>

core.logger.info/warn/error/silly(msg, meta?)

core.config.get()                     // → Promise<NuxyConfig>

core.ipc.handle(channel, handler)     // register an IPC handler
core.registry.registerTool/registerProvider/registerOrchestrator/registerTheme/registerIconPack

core.i18n.locale                      // resolved BCP 47 locale string (e.g. "tr", "ja-JP")
core.i18n.dir                         // 'ltr' | 'rtl'
core.i18n.t(key)                      // → translated string (returns key if not found)
core.i18n.t(key, vars)                // → interpolated string ("Hello, {name}!" + { name: "Ali" })
core.i18n.t(key, vars, count)         // → plural-form string ("3 items")
```

---

## 9. Testing Requirements

### Backend tests (`tests/backend.test.ts`)

Every extension with a `backend.ts` must have a corresponding `tests/backend.test.ts`.

Use `createMockCore` from `@nuxyorg/extension-sdk` — it sets up all `CoreContext` mocks and captures IPC handlers automatically. Never hand-roll a `makeCore` function.

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { type CoreContext, createMockCore } from '@nuxyorg/extension-sdk'
import { register } from './backend.ts'

describe('my-extension backend', () => {
  let core: CoreContext
  let handlers: Record<string, (payload?: unknown) => Promise<unknown>>

  beforeEach(() => {
    ;({ core, handlers } = createMockCore())
    register(core)
  })

  it('registers a tool', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith(
      expect.objectContaining({ name: expect.any(String) })
    )
  })

  it('handles myChannel', async () => {
    const result = await handlers['myChannel']({ some: 'payload' })
    expect(result).toEqual(/* expected */)
  })
})
```

**Overriding specific mocks** — pass overrides to `createMockCore`:

```ts
beforeEach(() => {
  ;({ core, handlers } = createMockCore({
    storage: {
      read: vi.fn().mockResolvedValue([{ id: '1', title: 'existing' }]),
    },
    clipboard: {
      readText: vi.fn().mockResolvedValue('hello'),
    },
  }))
  register(core)
})
```

- Use `vi.spyOn(module, 'method')` in `beforeEach` + `vi.restoreAllMocks()` in `afterEach` for CJS modules.
- Use `vi.mock` factory for ESM-only modules (`node:sqlite` etc.).
- Test every IPC handler registered in `register()`.
- Test error paths (storage failure, network timeout, etc.).

### E2E tests (`tests/e2e.spec.ts`)

For extensions with interactive frontends, add an e2e spec under `tests/`. Use worker-scoped `electronApp`/`appPage` fixtures from `src/e2e/fixtures.ts`.

```ts
import { test, expect } from '../../../../src/e2e/fixtures.ts'

test('opens and shows results', async ({ appPage }) => {
  // type into omnibar
  await appPage.getByTestId('omnibar-input').type('hello')
  // assert list item appears
  await expect(appPage.getByTestId('list-item').first()).toBeVisible()
  // press Enter
  await appPage.keyboard.press('Enter')
})
```

### Running tests

**Backend unit tests** — run from the repo root:

```bash
pnpm test                          # all unit tests across the monorepo
pnpm -C src test -- extensions/calculator/backend.test.ts  # single file
```

**E2E tests** — require the app to be built (`pnpm build`) first:

```bash
pnpm test:e2e calculator           # e2e tests for one extension
pnpm test:e2e:all                  # all extensions with a tests/e2e.spec.ts
pnpm test:e2e:core                 # core app e2e tests (src/e2e/)
```

`pnpm test:e2e <folder>` resolves to `extensions/<folder>/tests/e2e.spec.ts`. The argument must match the extension's folder name exactly.

---

## 10. Anti-Patterns

The following patterns are banned. Reviewers and AI agents must flag these.

### A. Lit `@property` / `@state` class-field initializers

```typescript
// BANNED — breaks dynamic property updates (class-field shadowing)
@property({ type: String }) label = ''
@state() private _open = false

// REQUIRED
@property({ type: String })
declare label: string
@state() private declare _open: boolean
```

Enforced by `extensions/lit-property-shadowing.test.ts`.

### B. Node.js imports in backend

```js
// BANNED
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { DatabaseSync } from 'node:sqlite'
```

Use `core.fs`, `core.db`, `core.shell` instead.

### C. Hardcoded colors and spacing

```jsx
// BANNED
style={{ color: '#ef4444' }}
style={{ background: 'rgba(0,0,0,0.2)' }}
style={{ padding: '16px' }}
```

Use CSS custom properties: `var(--color-danger)`, `var(--surface-overlay)`, `var(--space-4)`.

### D. Custom UI components not in the UI kit

```jsx
// BANNED
function MyCustomList({ items }) {
  return (
    <ul>
      {items.map((i) => (
        <li key={i.id}>{i.title}</li>
      ))}
    </ul>
  )
}
```

Add the component to `packages/ui` or use an existing one.

### E. Mouse-only actions

```jsx
// BANNED — no keyboard equivalent
<button onClick={handleDelete}>Delete</button>
<ListItem onClick={handleOpen}>    // acceptable only WITH a keyboard binding
```

### F. Own input elements

```jsx
// BANNED
<input value={query} onChange={(e) => setQuery(e.target.value)} />
```

### G. Direct extension-to-extension calls

```js
// BANNED
import { register as otherRegister } from '../other-ext/backend.js'
window.core.ipc.invoke('com.nuxy.other-ext', 'channel', data) // from frontend
```

Backend: use `core.extensions.invoke`. Frontend: proxy via own backend.

### H. Undeclared permissions

```json
// manifest.json has no "storage" permission, but backend does:
await core.storage.write('data.json', value)  // BANNED
```

### I. Emojis in UI code

```jsx
// BANNED
<span>📁</span>
<span>⚙️</span>
```

Use icon components from `window.UI`.

### J. `console.log` / `console.error` in backend

```js
// BANNED
console.log('[MyExt] started')
console.error(err)
```

Use `core.logger.*`.

### K. Dispatching unlisted custom events

```jsx
// BANNED — not in the approved channel list
window.dispatchEvent(new CustomEvent('my-private-event', { detail: data }))
```

### L. JavaScript extension files

```
// BANNED — all extension files must be TypeScript
backend.js
backend.test.js
frontend.js
```

Use `.ts` for all extension files. `.tsx` is permitted but not required — there is no JSX.

### M. Importing React or using React patterns

```typescript
// BANNED — React is not installed in this project
import React from 'react'
import { useState, useEffect } from 'react'
```

Extensions use native custom elements (`HTMLElement` or `LitElement`). State goes in controller class properties or `@state()` decorators (Lit).

### N. Untyped IPC payloads in backend

```ts
// BANNED — payload is unknown, must be cast before use
core.ipc.handle('doThing', async (payload) => {
  return payload.id // implicit any
})

// CORRECT
core.ipc.handle('doThing', async (payload: unknown) => {
  const { id } = payload as { id: string }
  return id
})
```

### O. Extension-specific types in shared packages

```ts
// BANNED — ClipboardItem belongs in extensions/clipboard/types.ts
// packages/core/src/types.ts:
export interface ClipboardItem { ... }
```

Put data-model types in `types.ts` inside the extension folder.

### P. Hardcoded keyboard shortcut hints in UI layout

```typescript
// BANNED — shortcut hints should not be hardcoded in render output
// e.g. h('span', {}, 'Ctrl+Enter to send')
```

Register all shortcuts via `useToolKeyActions` instead. This ensures all shortcut hints are unified and displayed in the shell's footer/shortcut bar.

### Q. Inline settings panel in extension frontend

```typescript
// BANNED — extensions must not implement their own settings UI
// e.g. rendering a settings form inside the tool element's render()
```

Use `settings.json` + `entry.settings` in the manifest instead. The settings extension renders the UI automatically. The extension backend reads values via `core.settings.read()`.

### R. Using `core.storage` for user-facing settings

```ts
// BANNED — user-visible config must go through core.settings
await core.storage.write('config.json', { host, model })
const cfg = await core.storage.read<Config>('config.json')
```

`core.storage` is for extension-internal data (e.g. history, cache). User-facing settings that appear in the settings extension must use `core.settings.read` / `core.settings.write`, which share the same `ext-settings.json` file the settings extension reads and writes.

### S. Hardcoded user-facing strings

```ts
// BANNED — string will not be translated
core.ipc.handle('getLabel', async () => 'Open file')
```

```tsx
// BANNED
<span>Search results</span>
```

Use `core.i18n.t('label')` in backend, `t('label')` from `useTranslation` in frontend.

### T. Custom locale resolution in extensions

```ts
// BANNED — extensions must not detect or resolve locales themselves
const locale = process.env.LANG?.split('.')[0] ?? 'en'
const msgs = require(`./locales/${locale}.json`)
```

Use `core.i18n` — the kernel resolves the locale and loads the file before `register()` is called.

### U. Calling `getExtensionTranslations` directly from frontend

```typescript
// BANNED — use the hook instead
// (e.g. fetching translations manually in connectedCallback)
const res = await window.core.ipc.invoke('kernel', 'getExtensionTranslations', { extId: EXT_ID })
```

Use `const { t } = useTranslation(EXT_ID)` from `window.UI`.

---

## See Also

| Topic                     | Document                                                               | Notes                                                                               |
| ------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| CoreContext API reference | [Extension Access](../website/docs/extensions/extension-access.md)     | Full list of implemented and planned host APIs, renderer bridge, and manifest rules |
| Security model            | [Security](../website/docs/design/security.md)                         | Thread isolation, chroot jails, and permission prompt design                        |
| Plugin system deep dive   | [Plugin System](../website/docs/design/modular-plugin-system.md)       | Extension loading sequence and CoreContext proxy internals                          |
| Frontend structure        | [Frontend Structure](../website/docs/extensions/frontend-structure.md) | Controller vs viewmodel patterns, `frontend.ts` bootstrap rules                     |
| Lit renderer composition  | [Lit Renderer](../website/docs/design/lit-renderer.md)                 | Tool host, composition layer, cross-extension UI                                    |
| Imperative DOM rules      | [DOM Manipulation](../website/docs/extensions/dom-manipulation.md)     | Banned APIs, ESLint enforcement, allowlist                                          |

---

### V. Unpermitted subdirectories or external CSS

```
// BANNED — only utils/, tests/, dist/, types/, locales/, data/, scripts/ are permitted
extensions/my-extension/styles/main.css
extensions/my-extension/components/MyCard.ts
extensions/my-extension/hooks/useData.ts
```

```typescript
// BANNED — hardcoded values that bypass the theme system
h('div', { style: 'color:#333;padding:12px;background:#fff' }, ...)
```

All styling is done via CSS custom property tokens inline. Use `var(--color-*)`, `var(--space-*)`, `var(--font-*)`, `var(--radius-*)` tokens directly in `style` props. A `styles/` directory will not be served by the protocol server.

### W. Imperative DOM manipulation

```typescript
// BANNED — building UI outside Lit render()
this.innerHTML = `<button>${label}</button>`
document.body.appendChild(this.menuEl)
this.replaceChildren(renderPanel(state))
const row = this.querySelector('[data-row]')

// CORRECT — declarative Lit templates + refs
render() {
  return html`
    <nuxy-text>${label}</nuxy-text>
    <nuxy-portal .open=${this.open}>${this.renderMenu()}</nuxy-portal>
  `
}
@query('[data-row]') private rowEl!: HTMLElement
```

See §5.13 and [DOM Manipulation Rules](../website/docs/extensions/dom-manipulation.md).

---

## 11. Checklist

Before submitting or merging an extension, verify every item:

**File Structure**

- [ ] Subdirectories are limited to `utils/`, `tests/`, `dist/`, `types/`, `locales/`, `data/`, `scripts/` — no `styles/`, `components/`, `hooks/`, or other directories
- [ ] All test files (`.test.ts`, `e2e.spec.ts`) are inside `tests/`, not scattered at the extension root
- [ ] `dist/` is gitignored if the extension has a build step
- [ ] `types/` exports everything via `types/index.ts` when used instead of `types.ts`
- [ ] No file references paths outside the extension folder (no `../../`)
- [ ] Custom element file is named `nuxy-tool-<name>.ts` and `entry.element` is declared in manifest
- [ ] `utils/` files are pure `.ts` with no `window.UI` dependencies

**Manifest**

- [ ] `id` follows `com.nuxy.<name>` convention
- [ ] All used `core.*` APIs have a matching entry in `permissions`
- [ ] `capabilities.caller` is only `true` if the extension calls other extensions
- [ ] Tools declare a `category` (`system` | `productivity` | `media` | `ai` | `developer` | `search` | `utilities`)
- [ ] `providerGlance: true` providers answer `eval({ glance: true })` with at most one short item, well under 300 ms
- [ ] If the extension ships translations, `locales.default` and `locales.supported` are declared
- [ ] Every `{ expose: 'public' }` handler is listed in `manifest.ipc.public`
- [ ] Every channel in `manifest.ipc.public` has a matching `manifest.ipc.samples` entry (use `{}` when no payload)

**Localisation**

- [ ] Every locale listed in `locales.supported` has a corresponding `locales/<code>.json` file
- [ ] `locales.default` locale file exists
- [ ] Default locale file covers all keys used in code (it is the ultimate fallback)
- [ ] Plural keys use CLDR categories: `one`, `other`, etc. — not custom names
- [ ] Backend calls `core.i18n.t(key)` — never hardcodes user-facing strings
- [ ] Frontend uses `useTranslation(EXT_ID)` from `window.UI` — never calls `getExtensionTranslations` directly
- [ ] Root container has `style={{ direction: dir }}` for RTL support
- [ ] No hardcoded locale strings or language detection logic in the extension

**Settings**

- [ ] User-configurable options are declared in `settings.json` and referenced via `entry.settings` in the manifest
- [ ] Extension backend reads settings via `core.settings.read(key)` — not `core.storage.read('config.json')`
- [ ] Extension backend writes settings via `core.settings.write(key, value)` — not `core.storage.write('config.json', ...)`
- [ ] No custom settings panel rendered inside the extension frontend
- [ ] `core.storage` is only used for extension-internal data (history, cache, temp state) — not for user-facing config

**TypeScript**

- [ ] All source files use `.ts` or `.tsx` — no `.js` extension files
- [ ] `backend.ts` imports `CoreContext` from `@nuxyorg/extension-sdk`
- [ ] `register` function is typed: `export function register(core: CoreContext): void`
- [ ] IPC handler payloads typed as `unknown`, cast before use
- [ ] `types.ts` exists with all extension-specific interfaces
- [ ] Custom element implements `NuxyToolElement` with `query`, `committedQuery`, `extensionId` setters
- [ ] No React imports anywhere in the extension

**Helper-specific**

- [ ] `type: "helper"` in manifest — not `tool`
- [ ] Does not call `core.registry.registerTool` / `registerProvider` / `registerOrchestrator`
- [ ] `capabilities.callable: true` if other extensions call this helper via `core.extensions.invoke`
- [ ] No backend worker spawned unless `entry.backend` is declared
- [ ] Frontend (if any) self-attaches via module-level code or approved event channels — no `default export` required when no view is rendered

**Backend**

- [ ] No `import` of `fs`, `os`, `path`, `child_process`, `node:*`, or any Node built-in
- [ ] File system access goes through `core.fs.*`
- [ ] Persistent data uses `core.storage.*` or `core.db.*`
- [ ] Shell commands use `core.shell.*`
- [ ] Cross-extension calls use `core.extensions.invoke`
- [ ] Only `core.logger.*` used for logging — no `console.*`
- [ ] `tests/backend.test.ts` exists and covers all IPC handlers

**Frontend**

- [ ] `frontend.ts` only imports the custom element file — no logic, no default export
- [ ] Custom element uses `HTMLElement` + controller or `LitElement` — no React
- [ ] All UI components come from `window.UI || {}`
- [ ] No `<button>`, `<input>`, `<textarea>`, or custom components
- [ ] All list navigation uses `useListNavigation`
- [ ] All key bindings registered via `useToolKeyActions`
- [ ] A right panel that can overflow is reachable from the keyboard (`DetailPanel`: → enters, ↑↓ scroll, ←/Esc back) — see §5.10
- [ ] No hardcoded keyboard shortcut hints in UI layout (e.g. `⌃↑↓ to switch` inside components) — rely entirely on `useToolKeyActions` and the shell footer/shortcut bar
- [ ] No hardcoded colors — only `var(--token-name)` CSS custom properties
- [ ] No emojis — use icon components
- [ ] Input received from `query` prop — no own input rendering
- [ ] No imperative DOM — no `.innerHTML`, `createElement`, `querySelector`, or `replaceChildren` in component code (§5.13)
- [ ] Cross-extension IPC proxied through own backend
- [ ] Only approved `window.dispatchEvent` channels used
- [ ] No inline settings panel — settings are declared in `settings.json` and rendered by the settings extension
