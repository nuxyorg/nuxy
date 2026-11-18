# Beaver — browser extension ↔ Nuxy integration (HANDOFF)

> **Status (2026-11-15):** Phases 0–4 implemented. Nuxy: branch `feat/beaver`; browser extension:
> `/home/xava/Documents/flowpick` branch `beaver` (2.0.0). Automated: unit tests, Nuxy E2E (background deeplinks,
> Beaver list/UI) and a full-stack download check pass. Open: the manual browser acceptance of Phase 4 (real page
> in Chromium and Zen → Nuxy list → Enter downloads).
> **Date:** 2026-11-15. **Owner:** the user (repo owner).
> **Design doc (discussion history):** https://claude.ai/artifact/HzQAkfB7QQaAM92YgztsMN — this file supersedes it where they differ.
> **Read first:** `CLAUDE.md`, `rules/AGENTS.md`, `rules/EXTENSION_GUIDE.md` (all mandatory).
> **Every open choice is already decided:** §2 (with the user) and §17 (C1–C21). Only a failed Phase 0 stops the work.

---

## 1. Goal

The FlowPick browser extension is renamed **Beaver** and reduced to a thin detection layer. It finds media on web pages and
sends it, together with everything needed to download it (headers **and cookies**), to Nuxy as **encrypted `nuxy://`
deeplinks**. A new Nuxy tool, **`com.nuxy.beaver`**, lists the media per browser tab and downloads it through
**video-downloader** (yt-dlp + ffmpeg); progress shows in **download-manager**.

- No terminal, no local HTTP server, no native-messaging host, no extra socket channel.
- **No deeplink ever starts a process on its own.** Media only lands in a list; a download starts when the user presses
  **Enter** in Nuxy.
- This is the complete scope, not an MVP: pairing + encryption, 30-minute expiry, audio/video merge, audio-only, all
  security requirements below are in scope.

Out of scope: recording (removed entirely), in-browser preview (hls.js/dash.js/mpegts.js), Windows/macOS packaging.

---

## 2. Decisions (all agreed with the user)

| #   | Decision                                                                                                | Notes                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| D1  | Transport = `nuxy://` deeplinks, not native messaging / socket channel                                  | User preference. Deeplinks don't have to bring the window up: new **background deeplinks** (§6).             |
| D2  | Cookies travel **inside the media packet** ("paket gibi")                                               | No round trip, no `context:request`. Cost accepted: cookies of visited pages sit in Nuxy memory.             |
| D3  | The whole packet is **encrypted + authenticated** with a pairing key (AES-256-GCM)                      | Keeps cookies/signed URLs out of `/proc/<pid>/cmdline`, and makes web-page-forged deeplinks impossible (§5). |
| D4  | Tab data incl. cookies is dropped on `tab-closed` **or after 30 minutes** without a packet for that tab | User: "30 mins is a great time period".                                                                      |
| D5  | Recording feature (MSE capture / `tabCapture`) is **removed**                                           | From the browser extension and from all plans.                                                               |
| D6  | Firefox id = `beaver@nuxy`; Chrome manifest gets a fixed `key`                                          | Stable extension id in dev and prod.                                                                         |
| D7  | FlowPick name is dropped completely; **nothing goes upstream**                                          | Upstream `ezwebtools/flowpick`. Remote already renamed to `upstream`, push disabled (§3.2).                  |
| D8  | Downloads go through **video-downloader** via `core.extensions.invoke`                                  | Must include separate-audio download + ffmpeg merge and audio-only (legacy local-panel logic, §13).          |
| D9  | Limits: **64 KB** per deeplink, **5** background deeplinks/s per extension, **500** media per tab       |                                                                                                              |
| D10 | Phase 0 = a spike proving browsers can open `nuxy://` from the background silently                      | If it fails, stop and report; fallback is native messaging (not designed here).                              |

---

## 3. Current state

### 3.1 Nuxy repo (`/home/xava/Documents/nuxy`)

Branch **`fix/deeplink-hardening`** (8 commits) was **fast-forwarded into `main`** on 2026-11-15 (`main` = `6f2d6d9`, not
pushed; 4108 tests green). Start Beaver work on a new branch from `main`: **`feat/beaver`** (C1).

What that branch already provides (reuse, don't rebuild):

| Commit    | Provides                                                                                                                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `40ec216` | `DeeplinkPayload.source: 'external' \| 'internal'`; `handleDeeplinkUrl(raw, source = 'external')`; tools get `deeplinkSource`                                                                       |
| `60a2e73` | `deeplinks.schemes` **enforced** at dispatch (`matchDeeplinkScheme` in `src/electron/deeplink/manifest.ts`); empty path = open tool, query dropped; `src/electron/deeplink/bundled-schemes.test.ts` |
| `7143cce` | `src/electron/deeplink/redact.ts`: deeplink queries only logged at `silly`                                                                                                                          |
| `a966090` | download-manager never overwrites: `extensions/download-manager/utils/unique-name.ts` (`candidateFileName`)                                                                                         |
| `46a7ba1` | qBittorrent multi-line deeplink validation                                                                                                                                                          |
| `00cdcad` | `confirmDeeplinks` setting + pending/confirm UI pattern (download-manager, qBittorrent) — copy this UX pattern                                                                                      |
| `58b16e8` | Packages warns on external deeplink prefill                                                                                                                                                         |
| `6f2d6d9` | Control socket `$XDG_RUNTIME_DIR/nuxy.sock`, mode 0600 (`src/electron/bootstrap/socket-path.ts`)                                                                                                    |

Relevant existing code:

- Deeplink dispatch: `src/electron/deeplink/{parse,dispatch,manifest,redact,argv,torrent-target}.ts`, renderer side
  `extensions/shell/controllers/deeplink-controller.ts`.
- Socket commands (`open:<url>`, `toggle`, `show`, `island:*`): `src/electron/bootstrap/main.ts`.
- Launcher precedent: `scripts/nuxy-torrent-open.mjs` (+ `pnpm torrent-handler:install`, `packaging/linux/nuxy-torrent.desktop`).
- Worker event precedent for a new core API: `core.notifications.onAction` (kernel → worker events).
- video-downloader (`extensions/video-downloader/backend.ts`): channels `eval`/`pause`/`resume`/`cancel` are **public**;
  `getFormats`, `download`, `status` are **private**. `download` takes only `{ url, formatId, metadata }`, spawns yt-dlp
  with `--newline --continue -f <id> -o <dir>/%(title)s.%(ext)s <extraArgs> <url>` (**no `--` before the URL**), and
  registers the job with download-manager (`registerExternal` / `updateExternal`). Helpers: `resolveYtdlpBin`,
  `readExtraArgs`, `resolveDownloadDir`. Settings: `downloadPath`, `extraArgs`.
- `nuxy://` is **not registered** with the OS on this machine (`xdg-mime query default x-scheme-handler/nuxy` is empty;
  `app.setAsDefaultProtocolClient('nuxy')` only matters for packaged builds).

### 3.2 Browser extension repo (`/home/xava/Documents/flowpick` → becomes Beaver)

- WXT 0.20 + Vue 3 + Tailwind 4, MV3 (Chrome/Edge) and MV2-style Firefox build. `pnpm`/`npm` scripts: `dev`, `dev:firefox`,
  `build`, `build:firefox`, `zip`, `compile` (vue-tsc). Tests: `tests/*.test.mjs` (node test runner).
- Commit `c030f24` ("add Beaver branding and local panel …") holds the user's 40+ earlier changes; 1 ahead of
  `upstream/main`, never pushed. Untracked `.taste-skill/ui-ux-pro-max/` (31 MB, not code) — leave it out of commits.
- Remotes: `origin` was renamed to **`upstream`**, push URL set to `DISABLED-no-push-to-upstream`. Never push there.
  Do not add a new remote (C2).
- Detection: `entrypoints/background.ts` (3.3k lines; `webRequest` listeners at ~L878/L1025, `addMedia(...)`, captures
  `requestHeaders` incl. `extraHeaders` on Chromium), `entrypoints/content.ts`, `entrypoints/injected.ts` (page main
  world, network + MSE hooks), `entrypoints/douyin.content.ts`, `utils/detect.ts`, `utils/stream-parser.ts`.
- Media model: `utils/storage.ts` `MediaEntry` (`format`, `size`, `category`, `requestHeaders`, `contentType`,
  `groupId/groupRole/groupLabel/groupMasterId`, `variantBandwidth`, `audioUrl`, `audioOptions`, `width/height/duration`,
  `coverUrl`, `tabTitle`, `isLiveStream`, plus recording-only `captureId/frameId/mseComplete/trackCount`).
- Legacy download path to delete: popup `entrypoints/popup/App.vue` (`startLocalYtDlp` → `POST 127.0.0.1:3001/run`),
  `local-panel/server.mjs` + `index.html`, `utils/site.ts`, `utils/download-job.ts`, `utils/download-queue.ts`,
  `utils/native-download.ts`, in-browser HLS download/merge in `background.ts`.
- Recording code to delete: `utils/recording-bridge.ts`, `utils/recording-session-store.ts`, `utils/recording-support.ts`,
  recording paths in `background.ts` / `content.ts` / `injected.ts` / popup, tests `tests/recording-*.test.mjs`,
  `tabCapture` permission.
- Manifest (`wxt.config.ts`): name `__MSG_extName__`, permissions `storage tabs webRequest webNavigation downloads
declarativeNetRequest notifications` (+ `sidePanel tabCapture` on Chrome, `webRequestBlocking` on Firefox),
  `host_permissions: <all_urls>`, gecko id `flowpick@flowpick.net`, sidebar/browser action titled "Beaver".

---

## 4. Architecture

```
 Browser                                   Nuxy (Electron)
┌──────────────────────┐  xdg-open    ┌──────────────┐  socket   ┌───────────────────────────┐
│ Beaver extension     │─nuxy://…────▶│ nuxy-open    │─open:───▶│ Kernel                    │
│ detect + context     │  ?bg=1&k&d   │ launcher     │  <url>    │ size/rate limit, schemes, │
│ encrypt packet (AES) │              │ (no logging) │           │ background → no window    │
│ batch every 2 s/tab  │              └──────────────┘           └────────────┬──────────────┘
└──────────────────────┘                                                      │ core.deeplinks.onBackground
                                                                              ▼
                       ┌──────────────────┐  list · Enter   ┌───────────────────────────────┐
                       │ Beaver tool (UI) │◀───────────────▶│ com.nuxy.beaver backend       │
                       │ pairing, list,   │                 │ decrypt+verify, memory state, │
                       │ formats, Enter   │                 │ 30-min expiry, limits         │
                       └──────────────────┘                 └────────────┬──────────────────┘
                                                                         │ after Enter: invoke downloadMedia
                                                                         ▼
                  ┌──────────────────────┐   spawn   ┌──────────────────────────┐  progress  ┌──────────────────┐
                  │ yt-dlp + ffmpeg      │◀──────────│ video-downloader         │──────────▶│ download-manager │
                  │ secrets via 0600 tmp │           │ downloadMedia/getFormats │           │ progress, queue  │
                  └──────────────────────┘           └──────────────────────────┘           └──────────────────┘
```

One-way flow: Nuxy never talks back to the browser.

---

## 5. Pairing and encryption (complete design)

**Why:** a deeplink travels as a process argument (`xdg-open`, launcher), readable via `/proc/<pid>/cmdline` by other
local users, and any web page can open `nuxy://` links. Encrypting the packet hides cookies, auth headers and signed URLs,
and authenticating it rejects forged packets.

### 5.1 Key and pairing

- On first start, `com.nuxy.beaver` generates a 32-byte random key (`crypto.getRandomValues`) and stores it with
  `core.storage` (`pairing.json`: `{ key: base64url, keyId, createdAt }`).
  - **Verify** the stored file is not world-readable. If `core.storage` doesn't create files with `0600`, add that
    (kernel change, TDD) or a `mode` option — do not leave the key readable by other users.
- `keyId` = first 8 hex chars of SHA-256(key) (WebCrypto `crypto.subtle.digest`).
- Pairing code shown in the tool: `beaver1:<base64url key>`. Copy action (`Ctrl+C` key action + Ctrl+K entry). Nothing is
  copied automatically.
- **Re-pair** (Ctrl+K, confirmation via a pending row like `confirmDeeplinks`): generates a new key; packets with the old
  `keyId` are rejected from then on.
- Browser extension: options page / popup section "Pair with Nuxy": paste the code, validate the prefix and 32-byte length,
  store in `browser.storage.local`, show "Paired (keyId …)". Unpaired → the extension sends **nothing**.

### 5.2 Envelope

Background deeplink:

```
nuxy://com.nuxy.beaver/<path>?bg=1&k=<keyId>&d=<base64url(iv ‖ ciphertext ‖ tag)>
```

- AES-256-GCM, 12-byte random IV per packet, 128-bit tag (WebCrypto on both sides — browser `crypto.subtle`; Nuxy worker
  uses the global `crypto.subtle`, **never `import 'node:crypto'`** — extension rule).
- AAD = UTF-8 `beaver/v1/<path>` (binds the ciphertext to `media` vs `tab-closed`).
- Plaintext = the packet JSON (§7), always containing `"v": 1` and `"ts"` (epoch ms).
- Rejected (logged at `warn` with path + reason only, never the query): unknown `k`, decrypt/auth failure, `v` unsupported,
  `|now − ts| > 5 min`, IV seen in the last 10 min (bounded replay cache, e.g. 2 000 entries), schema-invalid packet.

---

## 6. Kernel work (`src/electron`, `packages/core`)

1. **Background deeplinks in the manifest:** `deeplinks.background: string[]`, each entry must also be in `schemes`
   (`validateDeeplinksConfig` rejects otherwise). Types in `packages/core/src/deeplink.ts` (`ExtensionDeeplinkConfig`).
2. **Dispatch** (`dispatch.ts`): after the `schemes` check, if the path matches a `background` entry → do **not** touch the
   window and do **not** send `deeplink:open`; deliver `{ extensionId, path, query, source: 'external' }` to that
   extension's worker. Backend not running → drop + `warn` (no query). New result variant, e.g. `{ ok: true, background: true }`.
3. **Core API:** `core.deeplinks.onBackground(handler: (payload: DeeplinkPayload) => void): () => void` in
   `packages/core` (`CoreContext`) + `packages/extension-host` broker + `@nuxyorg/extension-sdk` testing mock
   (`createMockCore`). Same pattern as `core.notifications.onAction`.
4. **Limits:** reject raw deeplink URLs longer than 64 KB _before_ parsing (`too-large`), in `handleDeeplinkUrl` (covers
   argv, open-url, socket). Background deliveries rate-limited to 5/s per extension (token bucket; excess dropped,
   one `warn` per second at most).
5. **Socket line length:** the `open:` command can now carry up to 64 KB — make the socket server buffer per connection
   and process on `end`/newline instead of treating each `data` chunk as a command (today a large write may arrive in
   several chunks). Keep `toggle`/`show`/`island:*` working (tests).
6. **Cold start:** if Nuxy is cold-started only because of a `bg=1` deeplink (argv), exit immediately without creating
   windows (no app start from background traffic). Foreground deeplinks keep today's behaviour.
7. **Launcher** `scripts/nuxy-open.mjs` (generalise `nuxy-torrent-open.mjs`, keep that one working): takes the URL;
   resolves the socket like `socket-path.ts`; if Nuxy runs → writes `open:<url>\n`; if not → `bg=1` ⇒ exit 0 silently,
   else start Nuxy with `--open=<url>`. Never prints/logs the URL.
8. **OS registration** `pnpm deeplink-handler:install` (pattern: `torrent-handler:install`): writes
   `~/.local/share/applications/nuxy-open.desktop` (`MimeType=x-scheme-handler/nuxy;`, `Exec=<abs node> <abs path>/scripts/nuxy-open.mjs %u`,
   `NoDisplay=true`), runs `update-desktop-database` + `xdg-mime default nuxy-open.desktop x-scheme-handler/nuxy`.
   Plus an uninstall script. Document in `website/docs/guide/deeplinks.md` and `linux-desktop-integration.md`.
9. Docs: `rules/EXTENSION_GUIDE.md` (Deeplinks section: `background`, `core.deeplinks.onBackground`),
   `website/docs/guide/deeplinks.md`, `CLAUDE.md` if architecture text changes.

---

## 7. Packet schema (plaintext inside the envelope)

### 7.1 `media` (every 2 s per tab with new/changed media; also a full snapshot right before the popup's "Open in Nuxy")

```json
{
  "v": 1,
  "ts": 1794744000000,
  "browser": "chrome",
  "tab": { "id": 412, "url": "https://example.com/watch/1", "title": "Example video" },
  "userAgent": "Mozilla/5.0 …",
  "cookies": { "cdn.example.com": "session=…; token=…" },
  "media": [
    {
      "id": "412:7",
      "kind": "hls",
      "url": "https://cdn.example.com/v/master.m3u8",
      "audioUrl": null,
      "audioOptions": [{ "url": "https://cdn.example.com/a/en.m3u8", "label": "English" }],
      "mime": "application/vnd.apple.mpegurl",
      "size": null,
      "width": 1920,
      "height": 1080,
      "duration": 642.5,
      "title": "Example video",
      "isLive": false,
      "group": {
        "id": "g1",
        "role": "master",
        "label": "1080p",
        "masterId": null,
        "bandwidth": 5200000
      },
      "coverUrl": "https://example.com/poster.jpg",
      "referer": "https://example.com/",
      "origin": "https://example.com",
      "headers": { "Authorization": "Bearer …" },
      "cookieDomain": "cdn.example.com"
    }
  ]
}
```

- `kind`: `hls | dash | flv | ts | video | audio | image | subtitle` (map from FlowPick `format`/`category`).
- `id` is stable per tab; re-sent ids **update** the entry.
- `cookies` is keyed by domain, sent once per packet; a media item may only reference a `cookieDomain` present **in the
  same packet** (store the cookie string on the media record; never share across packets/tabs).
- Cookie source: the request's captured `Cookie` header (Chromium needs `extraHeaders`, already used); fallback
  `browser.cookies.getAll({ url: media.url })`.
- `headers`: extra request headers from `requestHeaders` minus `Cookie`, `Host`, `Content-Length`, `Range`, `Connection`,
  and anything starting with `Sec-`/`:`/`x-flowpick-`.
- A packet whose encrypted deeplink would exceed 64 KB is split by media items; each part carries only its own cookies.

### 7.2 `tab-closed`

`{ "v": 1, "ts": …, "tab": { "id": 412 } }` → Beaver drops the tab, its media and cookies.

### 7.3 Foreground

`nuxy://com.nuxy.beaver` (empty path, no query) — opens the tool. Sent by the popup's "Open in Nuxy" button right after a
snapshot `media` packet.

---

## 8. video-downloader changes (`extensions/video-downloader`)

1. Make `getFormats` public and add public **`downloadMedia`**; list both in `manifest.json` `ipc.public` + `ipc.samples`
   (IPC Explorer). Keep `download` as is for the tool's own UI (or route it through the same code).
2. `downloadMedia` payload:
   `{ url, audioUrl?, audioOnly?, formatId?, fileName?, referer?, origin?, userAgent?, headers?, cookies?, cookieDomain? }`
   → `{ jobId }`.
3. **No secrets in argv:** write a temp dir (`0700`) with
   - `cookies.txt` (Netscape format, `0600`) from `cookies` + `cookieDomain`, passed as `--cookies <file>`;
   - `yt-dlp.conf` (`0600`) with `--referer`, `--user-agent`, `--add-header` lines, passed as `--config-locations <file>`;
     both deleted when the job ends (success, failure, cancel). `getFormats` uses the same mechanism.
4. Always: only `http(s)` URLs, `--` before the URL, `--downloader m3u8:native` (yt-dlp parses HLS, not ffmpeg), shell-free
   `core.shell.spawn`, user `extraArgs` from settings only.
5. **Separate audio** (`audioUrl`): download video and audio as two files, then
   `ffmpeg -y -i <v> -i <a> -c copy <out>.mp4`, delete the parts; progress = combined, one download-manager entry.
6. **Audio only:** `-f ba/b`, no `--merge-output-format`; append `_audio` to the base name unless already there (so it does
   not collide with the video file). Also when the URL looks like audio (`/audio([._/-]|$)/i`) — legacy behaviour.
7. Output name: sanitized `fileName` (or title) + never overwrite: reuse the `name (2).ext` rule (copy
   `candidateFileName` or move it to a shared util per `rules/AGENTS.md` §6 — extensions must not import each other).
8. Live streams (`isLive`): allowed; the job runs until cancelled.
9. Tests: argv never contains cookie/header values; temp files exist during the job with `0600` and are gone after;
   `--` before URL; non-http rejected; merge path; audio-only naming; overwrite rule.

---

## 9. `com.nuxy.beaver` (new extension, `extensions/beaver/`)

Follow `rules/EXTENSION_GUIDE.md` fully (Lit, light DOM, `window.UI` components, keyboard-only, i18n en/tr/ja, no Node
imports, tests in `tests/`, changelog).

- **Manifest:** `id: com.nuxy.beaver`, `type: tool`, `category: media`, `icon`, `entry.backend/frontend/element/settings`,
  `deeplinks: { schemes: ["media", "tab-closed"], background: ["media", "tab-closed"] }`,
  `capabilities: { callable: false, caller: true }`, `permissions: ["storage"]`, `locales`.
  Add its deeplinks to `src/electron/deeplink/bundled-schemes.test.ts`.
- **Backend state (memory only):**
  `tabs: Map<tabId, { url, title, browser, lastSeen, media: Map<id, Media> }>` where `Media` keeps its own
  `cookie?: string` and request context.
  - `tab-closed` → delete tab. **30 minutes** without a packet for a tab → delete tab (timer sweep every minute).
  - Max 500 media per tab, oldest dropped.
  - Cookies/headers never go to disk, `core.storage`, settings, logs or IPC responses to the frontend (the frontend gets a
    view model without secrets).
- **IPC (private):** `list` (tabs + media, no secrets), `pairing` (`{ paired, keyId, code }` — code only on explicit
  request), `repair`, `formats { tabId, mediaId }` → invoke video-downloader `getFormats` with context,
  `download { tabId, mediaId, formatId?, audioOnly? }` → invoke `downloadMedia`, `remove { tabId, mediaId }`.
- **Tool UI (keyboard-first, `TwoPanel`):** left = tabs (title, host, count, age), right = media (kind, quality, size,
  duration, URL host; groups: master/variants/audio collapsed sensibly).
  - Enter on media → fetch formats (loading state) → Enter on a format → download (and `returnToShell`/stay per
    `behavior.onComplete`). Ctrl+K: audio only, copy URL, remove from list, copy pairing code, re-pair.
  - Unpaired: an empty state with pairing instructions + copy-code action. Paired but empty: hint that the browser
    extension must be installed and `pnpm deeplink-handler:install` run.
  - Show the media URL's host and the tab's host so the user sees where it came from.
- **Settings:** none required beyond video-downloader's. (No "ask before" setting: every Beaver item already waits for Enter.)

---

## 10. Beaver browser extension changes (`/home/xava/Documents/flowpick`)

1. **Rename/identity:** `package.json` name `beaver`, `_locales/*/messages.json` `extName`/`extDescription` →
   Beaver, `homepage_url` removed or the user's, gecko id **`beaver@nuxy`**, Chrome `key` (generate an RSA key pair; keep
   the private key out of git — stored per C3; put the public `key` in `wxt.config.ts`), drop FlowPick
   strings/branding, README rewritten for Beaver, README_ZH deleted (C4).
2. **`utils/nuxy-bridge.ts` (new):** per-tab batching (2 s), packet building (§7), cookie collection, header filtering,
   AES-GCM encryption (§5), 64 KB splitting, `tab-closed`, and the actual `nuxy://` opener chosen in Phase 0. Pure parts
   unit-tested (`tests/*.test.mjs`).
3. **Pairing UI:** options page or popup section (§5.1).
4. **Popup:** read-only list of the tab's media + "Open in Nuxy" (snapshot packet, then foreground deeplink) + pairing
   status. No download buttons.
5. **Permissions:** add `cookies`; remove `tabCapture`, `sidePanel`, `downloads`; remove `declarativeNetRequest` and
   `notifications` if only the download/proxy path used them (check `x-flowpick-proxy`/`x-flowpick-referer` header
   rewriting in `background.ts` ~L1025 — it exists for in-browser fetching; delete with it).
6. **Delete:** local panel, legacy download path, recording code, sidepanel entrypoint, preview players
   (`hls.js`, `dashjs`, `mpegts.js` deps); keep `m3u8-parser`/`mpd-parser` if detection uses them.
7. Keep detection behaviour identical; existing tests for detection must stay green.
8. Commits per step in this repo too; never push to `upstream`.

---

## 11. Security requirements (each row = a test written first)

| Threat                                                 | Mitigation                                                                             | Test                                                           |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Web page opens a forged `nuxy://com.nuxy.beaver/media` | AES-GCM auth with the pairing key; unknown `k` / bad tag rejected                      | Forged / tampered / wrong-key packet → dropped, nothing listed |
| Replay of a captured deeplink                          | `ts` window ±5 min + IV replay cache                                                   | Same deeplink twice → second dropped; old `ts` dropped         |
| Cookies/headers visible in process args                | Only ciphertext in the URL; yt-dlp gets secrets via `0600` temp files                  | Spawn argv never contains cookie/header values                 |
| Pairing key readable by other users                    | Key file `0600` (verify `core.storage`)                                                | Mode check test                                                |
| Any deeplink starts a download                         | Background handler only updates state; download only via the tool's Enter              | Background payload never triggers `downloadMedia`/spawn        |
| Cookies of visited pages kept forever                  | Memory only; `tab-closed` or 30 min idle → deleted; never storage/logs/IPC to frontend | Sweep deletes; storage/log/IPC payloads contain no cookie      |
| One tab's cookies used for another URL                 | Cookie stored per media from its own packet only                                       | `cookieDomain` absent from packet → rejected                   |
| yt-dlp option injection via URL (`--exec`)             | `http(s)` only, `--` before URL, no shell, extraArgs only from settings                | `-x…` / `file:` URLs rejected                                  |
| Local file read via playlist                           | `--downloader m3u8:native`; ffmpeg only merges local temp parts                        | `file://` segment playlist not fetched                         |
| Path traversal / overwrite via name                    | Sanitize, block `.`/`..`, `name (2).ext`                                               | Same tests as download-manager                                 |
| Spam / memory blow-up                                  | 64 KB, 5/s, 500/tab, replay cache bounded                                              | Over-limit input dropped, app stays up                         |
| Background traffic starts Nuxy                         | Launcher exits on `bg=1` when not running; cold start with only `bg=1` exits           | Launcher + argv tests                                          |
| Logs leak data                                         | Paths/reasons only above `silly` (existing `redact.ts`)                                | Log assertions                                                 |

---

## 12. Phases (commit after each step; TDD; changelog `docs/changelog/YYYY-MM-DD.md`)

### Phase 0 — spike (do first, report results before Phase 1)

Goal: prove the browsers can open `nuxy://` from extension background code with no visible tab, no user gesture, no focus
steal, and that "always allow" persists.

1. Throwaway test handler in the scratchpad: a script appending its argv + timestamp to `~/nuxy-spike.log`; a
   `.desktop` file `nuxy-spike.desktop` with `MimeType=x-scheme-handler/nuxy;`; register with `xdg-mime default`.
   Record the previous default (currently none) to restore afterwards.
2. Minimal MV3 test extension (Chrome) + MV2/MV3 (Firefox) that every 5 s tries, one method per build/flag:
   (a) `chrome.tabs.update(activeTabId, { url })`, (b) offscreen document (`chrome.offscreen`) setting
   `location.href` / an iframe `src`, (c) `chrome.tabs.create({ url, active: false })` then close,
   (d) Firefox: background page iframe / `browser.tabs.update`.
3. The user loads them (`chrome://extensions` → Load unpacked; Firefox `about:debugging` → Load Temporary Add-on) and
   reports what each method does: dialog? "always" checkbox? persists? visible tab/flash? focus stolen? works without a
   gesture? Check `~/nuxy-spike.log`.
4. Write results into this file (§16) and pick the method. Clean up the test handler. **If no method works silently,
   stop and ask the user** (fallback: native messaging). This is the only point where work must stop for the user (C11).

### Phase 1 — kernel (§6). Acceptance: E2E — socket `open:nuxy://<test-ext>/…?bg=1` delivers to the worker, window stays hidden; >64 KB rejected; rate limit works; launcher + install script work.

### Phase 2 — video-downloader (§8). Acceptance: `downloadMedia` downloads an HLS URL with cookies + headers via temp files, merges separate audio, audio-only naming, appears in download-manager.

### Phase 3 — `com.nuxy.beaver` (§5, §9). Acceptance: pairing flow, encrypted packets decrypted, list in UI, Enter downloads, 30-min expiry, all §11 rows tested.

### Phase 4 — Beaver browser extension (§10). Acceptance: real page in Chrome and Firefox → media appears in Nuxy within ~2 s without the window showing; Enter downloads; legacy/recording code gone; detection tests green.

---

## 13. Legacy logic to port (from `local-panel/server.mjs` and popup `terminalCmd`)

```js
// single URL
yt-dlp -o '<out>.%(ext)s' -f 'bv*+ba/b' --merge-output-format mp4 --no-mtime [--referer R] [--add-header K:V …] '<url>'
// audio only (audioOnly or /\/audio([._/-]|$)/i.test(url)); base name gets "_audio" unless it ends with it
yt-dlp -o '<out>_audio.%(ext)s' -f 'ba/b' --no-mtime … '<url>'
// separate audio URL: two downloads + ffmpeg copy merge, then delete parts
V=$(yt-dlp -q --print after_move:filepath -o '<out>.v.%(ext)s' --no-mtime … '<url>')
A=$(yt-dlp -q --print after_move:filepath -o '<out>.a.%(ext)s' --no-mtime … '<audioUrl>')
ffmpeg -y -i "$V" -i "$A" -c copy '<out>.mp4'; rm -f "$V" "$A"
```

Port the behaviour, not the shell: no `bash -lc`, no terminal, headers/cookies via temp files (§8.3), `--` before URLs,
`--downloader m3u8:native`.

---

## 14. Conventions (mandatory)

- **TDD:** failing test first, then the minimum code; `pnpm -C src test` green before a step is done.
- After code changes: `pnpm check:fix` (format, lint, typecheck, spellcheck) — fix everything in touched files. Add words
  via `// cspell:words …` in the file or `.cspell/project-words.txt` (keep it sorted, insert only the new word).
- **Commit after each fixed/finished step** (user's standing instruction), conventional commit messages, only the files of
  that step (`git add <files>`); never commit unrelated user changes. Branch first if on `main`. Never push unless asked.
- **Changelog:** every change logged in `docs/changelog/YYYY-MM-DD.md` (new file per day).
- Extension rules: Lit from `@nuxyorg/core`, light DOM, `declare` for reactive props, no imperative DOM, `window.UI`
  components only, keyboard-only actions (no mouse-only buttons; actions as status-bar key actions), no emoji,
  theme tokens, i18n en/tr/ja, `core.*` APIs only (new API → `packages/core` first), no cross-extension imports.
- Kernel stays a kernel: only generic mechanisms (background deeplinks, limits, launcher); Beaver logic lives in the
  extension.
- E2E: `cd src && xvfb-run -a pnpm exec playwright test e2e/<spec>.ts` after `pnpm -C extensions/ui-default build` and
  `cd src && pnpm exec vite build`.
- User-facing replies in Turkish; code, docs, commits, changelog in English.

---

## 15. Risks

- Browsers may refuse silent external-protocol launches from background contexts (Phase 0 decides).
- `xdg-open` + launcher per deeplink costs a process spawn; batching (2 s) keeps it to ≲0.5/s per active tab.
- Chrome cookie access differences (partitioned/CHIPS cookies) — prefer the captured `Cookie` header.
- yt-dlp `--config-locations` semantics: verify options in the file are applied with `--ignore-config` interplay
  (don't let a user's global config break secrets handling).

---

## 16. Phase 0 results

Run on 2026-11-15 with Chromium 156.0.8078.79 (Arch) and Zen 1.24.1b (Firefox-based), a throwaway `nuxy-spike.desktop`
handler appending every URL to `~/nuxy-spike.log`, and one test extension per browser (method + interval chosen in its
popup). The handler was unregistered afterwards (`xdg-mime` default for `x-scheme-handler/nuxy` is empty again, as before).

**Result: Phase 0 passes in both browsers** (Firefox with a throttle, see below).

| Browser  | Method                                                | Prompt                                                                                                        | Delivered                                                               | Visible / focus |
| -------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------- |
| Chromium | (b1) offscreen document, new `<iframe src>` per URL   | **None and nothing delivered** until the extension origin got permission once (below); afterwards never again | 426/426 at **1 s** spacing, also right after a restart                  | nothing, none   |
| Chromium | (b2) offscreen `location.href`                        | none                                                                                                          | 0; the offscreen document stopped working after the 1st try             | nothing         |
| Chromium | (c) inactive `tabs.create` + close, (a) `tabs.update` | not tested — b1 met C11                                                                                       | —                                                                       | —               |
| Zen      | (d1) background-page `<iframe src>`                   | one dialog on the first background launch (no gesture needed), "always" checkbox ticked → never asked again   | **12 s** spacing: 40/40; **5 s** spacing: ≈60 % (rest dropped silently) | nothing, none   |
| Zen      | (d2) background-page iframe `location.href`           | (already allowed)                                                                                             | 5 s spacing: same ≈60 % loss as d1                                      | nothing, none   |

Findings:

1. **Chromium needs a one-time user-gesture launch from the extension origin.** Background/offscreen launches are dropped
   silently (no dialog) while the origin has no permission. Opening a `nuxy://` URL from an `<iframe>` in the extension
   popup after a click shows Chromium's dialog _with_ the "Always allow chrome-extension://… to open links of this type"
   checkbox (`tabs.create` from the popup showed the dialog without it). After that, offscreen-iframe launches are silent,
   lossless at 1/s and survive a browser restart. The permission is per extension origin → the fixed `key` (D6/C3) is
   required so it survives reinstalls.
2. **Firefox (Zen) silently drops external-protocol launches that come within ≈10 s of the previous one** from the
   extension. Launch method makes no difference (d1 = d2). Spacing ≥ 12 s delivered everything.
3. No method opened a visible tab, flashed, or stole focus in either browser.
4. Not verified: Zen's "always" choice across a browser restart (the spike was a temporary add-on, removed on restart) —
   checked in Phase 4 acceptance instead.

Chosen: Chromium **offscreen document + iframe** (C22, C24); Firefox **background-page iframe, one coalesced launch every
12 s** (C23).

---

## 17. Implementation decisions (made by Claude on the user's instruction, 2026-11-15)

The user asked for every remaining choice to be decided and documented here. Treat these as agreed; change one only with
a reason recorded in this section. **The only point where work must stop and ask the user is a failed Phase 0 (C11).**

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | **Branches.** Nuxy: `feat/beaver` from `main`. Browser repo: `beaver` from its `main` (`c030f24`). One commit per finished step on those branches; do not merge into `main` or push anywhere unless the user asks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| C2  | **Remotes.** No new remote in either repo. Never push to `upstream` (push URL is disabled on purpose).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C3  | **Chrome key.** Generate once with `openssl genrsa 2048` into `~/.config/beaver/chrome-key.pem` (dir `0700`, file `0600`), outside both repos. Put the base64 DER public key in `wxt.config.ts` as `manifest.key`, add `*.pem` to `.gitignore`, record the resulting extension id in the README and in the host-side docs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| C4  | **Docs/branding.** README rewritten in English for Beaver; `README_ZH.md` deleted; `homepage_url` removed; `LICENSE` kept (MIT requires keeping the original copyright notice; add the new copyright line under it).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| C5  | **Browser permissions (final).** `storage`, `tabs`, `webRequest`, `webNavigation`, `cookies`, `host_permissions: <all_urls>`; Firefox keeps `webRequestBlocking` only if header capture needs it. Removed: `downloads`, `sidePanel`, `tabCapture`, `notifications`, `declarativeNetRequest` (its `x-flowpick-*` proxy rewriting goes with the in-browser fetch path). If detection turns out to need one of them, keep it and record why here.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| C6  | **Storage file mode (kernel, Phase 1).** `core.storage` creates extension data dirs with `0700` and files with `0600` for every extension (`src/electron/spawn/host-handlers.ts` ~L144–146 today writes with default mode). Existing files get `chmod 0600` on the next write. Needed for Beaver's pairing key; general hardening.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| C7  | **`candidateFileName` reuse.** There is no `extensions/shared/`; copy the function and its tests into `extensions/video-downloader/utils/unique-name.ts` (≈30 lines of accepted duplication; extensions must not import each other).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| C8  | **What downloads where.** Every kind goes through video-downloader `downloadMedia` (yt-dlp's generic extractor handles direct files). Direct files (`video`/`audio`/`image`/`subtitle` with a file URL, not `hls`/`dash`/`flv`/`ts`) skip the format step: Enter downloads at once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| C9  | **Grouped media in the UI.** One row per group master (or ungrouped item); its variants are the format choices. `audioOptions`: first option used by default, Ctrl+K "Audio track" picks another (`SelectBox`). Subtitle items are listed under their group and download on their own. `isLive` rows get a "live" badge; a live job runs until cancelled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| C10 | **Socket framing.** A socket command ends at `\n` or at connection end (current clients send no newline). Per-connection buffer cap 70 KB; over the cap → drop the connection with one `warn`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| C11 | **Phase 0 acceptance.** Success = after a one-time "always allow" for the extension origin: no further prompts, no visible tab or flash, no focus steal, no user gesture needed, `~/nuxy-spike.log` receives every URL. Method preference: Chrome offscreen document (iframe `src`) → inactive `tabs.create` + close; Firefox background-page iframe → `tabs.update`. Chrome fails → **stop and ask the user**. Chrome works, Firefox fails → continue; Firefox is listed as unsupported in the README and §16.                                                                                                                                                                                                                                                                                                                                                           |
| C12 | **Pairing UX.** Code format `beaver1:<base64url 32 bytes>`; `keyId` shown on both sides. Re-pair = Ctrl+K action → pending confirmation row (Enter confirm / Delete cancel), same pattern as `confirmDeeplinks`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C13 | **Background deeplink gating.** No new permission: `deeplinks.background` in the manifest is the opt-in; API name `core.deeplinks.onBackground`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C14 | **Tool behaviour.** `behavior.onComplete: "stay"`. After Enter the row shows "started"; progress lives in download-manager.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| C15 | **Browser extension locales.** Keep the existing `_locales` (default `en`); new strings in `en`, `tr`, `ja`; other locales fall back to `en`. Delete strings of removed features.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| C16 | **Browser repo tooling.** Keep `npm` (there is a `package-lock.json`). Tests: node test runner `tests/*.test.mjs` for pure modules; `npm run compile` (vue-tsc) must pass; no e2e there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| C17 | **Browser repo changelog.** Create `CHANGELOG.md` with dated entries (same style as Nuxy's `docs/changelog`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| C18 | **Version.** Beaver starts at `2.0.0` (break from FlowPick `1.1.6`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| C19 | **This file.** It is untracked right now; make it the first commit on `feat/beaver`: `docs(plans): add Beaver handoff`. Fill §16 after Phase 0 and append any new decision here (C20…).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| C20 | **Timing constants.** Batch interval 2 s; tab expiry 30 min (sweep every 60 s); replay window ±5 min; replay cache 10 min / 2 000 IVs; rate limit 5 background deeplinks/s per extension; 64 KB per deeplink; 500 media per tab.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C21 | **Design doc.** The Claude Docs design document is history only; this file is the source of truth.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| C22 | **Chromium opener (Phase 0).** `utils/nuxy-bridge.ts` opens background deeplinks through an offscreen document (`reasons: ['IFRAME_SCRIPTING']`): one fresh `<iframe src>` per URL, removed after 3 s. Not `location.href` (kills the document). Per-tab 2 s batching (C20) stays.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| C23 | **Firefox opener (Phase 0).** Background-page `<iframe src>`. Because Firefox drops launches < ≈10 s apart, the Firefox build sends **at most one deeplink every 12 s** from one global queue. The queue holds at most one pending packet per tab: a newer `media` packet for a tab replaces the pending one and carries the tab's **full** media snapshot (not just changes), so nothing is lost by replacing; a `tab-closed` replaces that tab's pending `media` packet. Tabs are served round-robin. Media therefore appears in Nuxy within ≈12 s per waiting tab on Firefox. README lists this limitation.                                                                                                                                                                                                                                                            |
| C24 | **Enabling step in pairing (Phase 0).** Chromium only allows silent launches after one user-gesture launch from the extension origin. After a valid code is saved, the popup shows "Connect to Nuxy" (Enter/click): it opens the foreground deeplink `nuxy://com.nuxy.beaver` from a popup `<iframe>` so the browser shows its dialog with "Always allow" once, and Nuxy opens the Beaver tool as confirmation. The popup's "Open in Nuxy" uses the same iframe path.                                                                                                                                                                                                                                                                                                                                                                                                     |
| C25 | **No handler = dialog storm (Phase 0).** When nothing handles `x-scheme-handler/nuxy`, every background launch makes `xdg-open` show a GNOME "Open With / No Apps Available" window (seen during the spike). Mitigations: the Beaver popup has a "Sending: on/off" switch (key + click), sending is off until pairing completed "Connect to Nuxy"; `pnpm deeplink-handler:uninstall` prints a warning to unpair/stop Beaver first, and the docs say so.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| C26 | **Phase 1 E2E scope.** E2E runs against the user's installed extensions (`~/.nxy/extensions`), and none declares a background deeplink before Beaver exists, so `src/e2e/background-deeplink.spec.ts` covers window behaviour, the 64 KB limit and socket framing; worker delivery is covered by unit tests (`background.test.ts`, `core-proxy.test.ts`) and end to end in Beaver's `tests/e2e.spec.ts` (Phase 3).                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| C27 | **yt-dlp user config.** No `--ignore-config`: the user's global yt-dlp config keeps applying, as in the tool today (users keep e.g. `--cookies-from-browser` there). Beaver's context comes through `--config-locations <0600 file>` and `--cookies`, which the user config cannot remove; CLI options (`-o`, `-f`, `--downloader`) win over config files. Verified with yt-dlp 2026.10.26 against an auth-gated local HLS server: cookies, `Authorization`, `Referer`, `User-Agent` and `Origin` reached every playlist and segment request.                                                                                                                                                                                                                                                                                                                             |
| C28 | **Part files.** Separate-audio parts are downloaded next to the output (`<dir>/<base>.v.*`, `<base>.a.*`), not to `/tmp` (often RAM-backed), and deleted after the ffmpeg merge or on cancel/failure. Only the secret files live in the `0700` temp dir.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| C29 | **Beaver tool details (Phase 3).** No `settings.json` (nothing to configure; `entry.settings` omitted). "Paired" = a valid packet arrived with the current key (`pairedAt` in `pairing.json`). Packets are handled one at a time in arrival order; IPC answers wait for that queue. Audio track: `Ctrl+T` cycles the row's tracks and "none" (no `SelectBox`: one key, shown with the current value in the footer and Ctrl+K). Keys: `Ctrl+C` copies the pairing code (only while the omnibar is empty, so it still copies typed text), `Ctrl+Shift+C` the media URL, `Ctrl+R` asks to re-pair, `Shift+Enter` audio only, `Delete` removes a row, `←→` switch tabs/media while the omnibar is empty, `Backspace` leaves the format list. The list refreshes every 2 s while the tool is open. Media URLs reach the frontend only through the explicit `mediaUrl` channel. |
| C31 | **`core.extensions.invoke` result shape.** The kernel broker resolves with the target's return value and rejects on failure, although `CoreContext.extensions.invoke` is typed `Promise<IpcResult>` (Store relies on the type and is affected too). Beaver accepts both shapes; fixing the type is a separate kernel change, not part of Beaver. Found by the full-stack check (Beaver packet → Video Downloader → yt-dlp/ffmpeg → Download Manager), which now passes.                                                                                                                                                                                                                                                                                                                                                                                                   |
| C32 | **Store readiness.** Nuxy: Video Downloader bumped to 1.1.0 (new public API Beaver depends on, so the Store offers the update); Beaver README; packages and registry entries in `docs/plans/09-beaver-store.md` — the push to the registry repo is left to the owner. Browser: Firefox `data_collection_permissions` declares `browsingActivity`, `websiteContent`, `authenticationInfo` (data goes to another app, so `none` would be wrong), minimum Firefox 140; `PRIVACY.md`, `STORE.md`, screenshots, zips. `web-ext lint` was not run here (downloading it was not permitted); it is in the submission checklist.                                                                                                                                                                                                                                                   |
