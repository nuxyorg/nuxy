# Handover — 2026-11-24

The state of the work at the end of this session, what is committed and what is not, and how to pick up the next step. Read with [`docs/extension-roadmap.md`](extension-roadmap.md) and [`docs/changelog/2026-11-24.md`](changelog/2026-11-24.md).

---

## 1. Committed (on `main`, not pushed)

| Commit    | What                                                                          |
| --------- | ----------------------------------------------------------------------------- |
| `fa4115d` | `feat(ui-default)`: `<nuxy-option-stepper>`                                   |
| `e5347f9` | `fix(shell)`: the window keeps its place while results settle                 |
| `893df0d` | `fix(notes)`: the "Save as note" omnibar item works (public channel)          |
| `c722598` | `fix(video-downloader)`: fail on lost HLS fragments; icon on the omnibar item |
| `e442ed4` | `feat(download-manager)`: new download form, aria2 multipart, link checks     |
| `e178bf1` | `docs`: changelog 2026-11-23                                                  |
| `33df4f1` | `feat(speed-test)`: the Speed Test extension, with a quality score            |

## 2. Not committed: done, tested, waiting for review

Everything below passes the full suite (5 134 tests), lint, typecheck and Prettier. Suggested split into commits:

| Suggested commit                                                     | Files                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fix(clipboard): stop re-encoding the clipboard image on every poll` | `packages/core/src/{host-channels,index}.ts`, `packages/extension-host/src/core-proxy{,.test}.ts`, `packages/extension-sdk/src/testing.ts`, `packages/ext-devserver/vite.config.ts`, `src/electron/config/permissions{,.test}.ts`, `src/electron/spawn/host-handlers{,.test}.ts`, `extensions/clipboard/{backend,controller}.ts`, `extensions/clipboard/tests/{backend,controller}.test.ts` |
| `fix(ui-default): arrow key pairs repeat while held`                 | `extensions/ui-default/src/hooks/paired-key-action{,.test}.ts`                                                                                                                                                                                                                                                                                                                              |
| `docs: extension roadmap and design READMEs`                         | `docs/extension-roadmap.md`, `extensions/{network-doctor,port-finder,dev-toolkit,system-monitor,disk-usage,regex-tester,color-tool,symbols}/README.md`, `extensions/calculator/README.md` (currency section), `docs/handover.md`                                                                                                                                                            |
| (with each of the above)                                             | `docs/changelog/2026-11-24.md` (covers all three)                                                                                                                                                                                                                                                                                                                                           |

### 2.1 Clipboard: the slowdown and memory growth

- **Cause:** the backend poll (every 1 s, or 250 ms at the fastest setting) called `core.clipboard.readImage()`. In the main process that is `clipboard.readImage().toDataURL()`: it decodes, PNG-encodes and base64-encodes the whole image on every tick.
  - Measured on a 3840×2160 image: **137 ms per tick on the main thread**.
  - Each tick also created a native image the GC reclaims late.
  - While the tool was open, the frontend pulled the whole history (with images) every second.
- **Fix:**
  - New `core.clipboard.imageSignature()`: `availableFormats()`, then SHA-1 of the raw bytes, with a 64 px-thumbnail fallback. **0.1 ms** (10.5 ms on the fallback). The backend calls `readImage()` only when the signature changes.
  - The new `getHistoryIfChanged({ revision })` sends the history only when it changed.
  - The image channels are now permission-gated in the main process too. Before, only the worker proxy checked them.
- **Follow-up (not done):** images are still stored as data URLs inside `history.json`. Move them to files in the extension's cache dir and serve them as `nuxy-ext://cache/…`.

### 2.2 Arrow keys did not repeat when held

The shell only passes key-repeat events to actions with `allowRepeat: true`. `pairedKeyAction` left the flag unset, which broke Clipboard, File Transfer, Nyaa, Stremio, Ollama's picker and Download Manager's form. It now defaults to `true` (`allowRepeat: false` opts out). One change fixes all of them. A Clipboard test is not needed, because the helper test covers it.

### 2.3 Roadmap and the eight design READMEs

`docs/extension-roadmap.md` holds the order, the shared infrastructure (items A–F) and the key decisions. Each new folder has only a `README.md`, written as a full design document:

- features, keys, settings, permissions
- privacy and safety, performance budget, platform notes
- architecture with a file list and IPC channels
- phases with "done when" criteria, a test plan to write first, open questions, the planned manifest

Folders without `manifest.json` are skipped by the scanner. Nothing loads.

Facts checked on this machine (GNOME, Wayland, Arch-based) while writing them:

- **Colour picking:** `org.freedesktop.portal.Screenshot.PickColor` exists. Picking needs no extra program on GNOME/KDE.
- **Auto-paste:** `wtype` is installed but cannot work on GNOME Wayland (no virtual-keyboard protocol). Symbols keeps auto-paste off by default and says why.
- **PSI:** `/proc/pressure/*` is available. System Monitor's verdict builds on it.
- **Interfaces:** `nmcli` lists Docker bridges as "connected". Network Doctor takes the interface from the default route.
- **Captive portal:** `cp.cloudflare.com` returns 204.
- **Currency sources:** `api.frankfurter.app` now redirects to `api.frankfurter.dev/v1` (ECB rates, TRY included). `open.er-api.com` returns 166 currencies. Both are keyless.
- **Shell timeouts:** `core.shell.exec` has no timeout and a 1 MB default `maxBuffer`. The READMEs give every command its own time limit.

## 3. Left as it was, on purpose

- **`extensions/video-downloader/media-jobs.ts`:** an uncommitted `DEBUG(audio-gap)` block writes `.nuxy-debug-<job>-step<n>.log` next to every download. It is from the audio-sync investigation, which led to `c722598`. **Remove it before committing that file**, unless the investigation continues.
- **Spellcheck:** `pnpm check` reports 27 issues in 8 files. All of them were there before this session: `recentered`, Turkish strings in shell tests, `seps`, `UIKITHANDOVER.md`. Clean up separately.
- **A flaky test:** `extensions/beaver/tests/backend.test.ts` › _drops tabs after 30 minutes without a packet (sweep every minute)_ fails about once in five full-suite runs (expects 0 tabs, gets 1). It is not related to this session's changes. The test advances exactly 30 min, then 61 s, against a 60 s `setInterval` sweep, so it sits on the expiry boundary: whether the last sweep sees the tab as expired depends on how the interval's phase lines up with the packet's timestamp. Suggested fix: advance well past the boundary (e.g. 2 × the sweep interval), or drive `store.sweep(now)` directly.

## 4. Things worth knowing

- **Extension install dir:** extensions are installed under **`~/.nxy/extensions`** (`src/electron/config/paths.ts`). `CLAUDE.md` says `~/.nuxy/extensions`. The docs need a fix.
- **Cloudflare quota:** Speed Test hit Cloudflare's per-IP quota during development. After a few hundred MB, downloads over ~10 MB and `/meta` return 403 for a while.
  - The extension copes: refused requests shrink, and each phase has a data cap.
  - While the quota is hit, the provider and IP rows stay empty. That is expected.
- **Running TypeScript directly:** Node's type stripping rejects TypeScript parameter properties (`constructor(readonly x)`). Avoid them in extension code that may be run with `node --experimental-strip-types` (e.g. in smoke scripts).
- **Kernel changes need a restart:** changes in `src/electron` or `packages/core` need a full `pnpm dev` restart. Extension sources are re-bundled on sync.

## 5. Next steps

1. **Review and commit section 2** as three commits. Decide on the `media-jobs.ts` debug block.
2. **Start Network Doctor**, following [`extensions/network-doctor/README.md`](../extensions/network-doctor/README.md):
   1. Do shared item **A** first: move `median`, `jitter`, `metricScore` and `gradeOf` from `extensions/speed-test/utils/{stats,score}.ts` to `extensions/shared/measure.ts`. Speed Test's 75 tests must stay green.
   2. Write the Test Plan tests (parsers against recorded fixtures with masked addresses, `diagnose` rules, runner cancellation).
   3. Then phase 1.
3. **Then Port Finder**, which introduces shared item **B** (`extensions/shared/process.ts`), reused by System Monitor.
4. **Clipboard follow-up:** move images out of `history.json` (section 2.1).

## 6. Verification commands

```bash
pnpm test                         # 413 files / 5 134 tests at the end of this session
pnpm typecheck
pnpm exec eslint <files>
pnpm exec prettier --check <files>
pnpm exec cspell --no-progress <files>
pnpm run nuxy-doctor <folder>     # e.g. speed-test
(cd src && npx vitest run <name>) # one area, e.g. clipboard
```
