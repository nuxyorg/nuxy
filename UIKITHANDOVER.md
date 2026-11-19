<!-- cspell:ignore görsel inceleme uikit worktree sakura -->

# UI kit handover — remaining work

Plan for everything left after the UI Gallery review of 2026-11-19, split into tracks that can run in parallel without touching the same files. The visual review with screenshots of all 65 gallery components is in the Claude doc "UI Gallery görsel inceleme" (https://claude.ai/artifact/34ifCj3ek6UeVUobDUC4v2).

## Status (2026-11-19, end of session)

Tracks were done one after another on `feat/agent-usage`, without worktrees (at the maintainer's request), and each was committed on its own. Quality gates passed for every track: full suite 4804/4804, lint/typecheck clean, doctor 0 problems. `pnpm spellcheck` still reports the 24 issues that were already there before this work, in `extensions/shell/tests/*`, `shell/utils/search-key.ts` and `Breadcrumb/nuxy-breadcrumb.test.ts`. One test, the timing-dependent `beaver/tests/backend.test.ts`, failed once under full-suite load and passed in isolation.

| Track                    | State                                                  | Commits                         |
| ------------------------ | ------------------------------------------------------ | ------------------------------- |
| E Tooling                | done                                                   | `efdf65d`, `5f7548f`, `3ae27d3` |
| A Color tokens           | done                                                   | `523cc49`                       |
| B Component fixes        | done                                                   | `72ce6ea`                       |
| C Ctrl+K palette         | done                                                   | `0ef3c13`, `366252b`            |
| D Gallery + Icon Browser | done                                                   | `c4a655a`                       |
| F Typography             | done                                                   | `243db31`                       |
| G Visual verification    | **not started** (only spot checks were done per track) | —                               |

**Changelog:** not written yet. The integrator still has to write `docs/changelog/<date>.md` from the commit messages above.

### What changed vs. the plan

- **E:** The hook is `.githooks/pre-commit`, which runs `scripts/pre-commit.mjs`. `postinstall` (`scripts/install-git-hooks.mjs`) sets `core.hooksPath`, and it replaces a path that only names `.git/hooks`. `scripts/check-deprecated.mjs` was removed because the hook runs that check itself. `doctor` was renamed `nuxy-doctor`; `doctor` stays as an alias. The `text-wrap` warning was fixed with a `pnpm-workspace.yaml` override (lit-analyzer's `vscode-css-languageservice` 4.3.0 → 6.3.10). That version adds "also define the standard property" warnings, fixed in NumberInput and PosterCard. The `ui` named target (packages/ui) was removed. `gallery-screenshots` has `--deprecated`, `--count`, `--no-menu` and `--no-xvfb`, and it reports renderer and main-process errors. It pins the UI to English (`preferredLanguages: ['en']`), because it types menu labels.
- **A:** Went further than the plan:
  - Every live component now uses `--control-accent`. Only the Code syntax highlighting and Tag `variant="blue"` are allow-listed for `--syntax-operator`.
  - Added Tag `variant="accent"`, used for the result card provider badge.
  - The code block surface and border now use theme tokens.
  - The shell omnibar accent falls back to `--control-accent`.
  - The cursor theme test (`theme-scoped-tokens.test.ts`) was updated to the new fallbacks.
  - New guard in `manifest-loader.test.ts`: no bundled extension may ship a Node built-in import. The loader rejected ui-default once because `styles/token-usage.ts` imported `path`.
- **B:** Kbd normalizes key names (`ctrl` → `Ctrl`, `k` → `K`) through the exported `normalizeKeyLabel`. Progress segment `color` accepts `--token` or a CSS color (sanitized), and the default palette comes from theme tokens.
- **C:** The palette receives the footer through a `footerEl` property set by a ref in `shell/frontend.ts`, with no `querySelector`.
- **D:** The gallery and icon-browser controllers now extend `BaseExtensionController` (`this.t`). Demo sample content stays English, as fixture data; captions, chrome, the menu and categories are translated.
- **F:** `body { font-size: var(--font-md) }` in base.css fixes the 16px inheritance everywhere. This also shrinks unsized text in tools from 16px to 14px: **check tools visually in G**. Added `--font-2xl`/`--font-3xl` and dropped the unused `--font-size-*`. A probe showed no live, non-deprecated component left at 16px except intentional `lg`/h4 and titles.

### Left for G and follow-ups

1. Run `pnpm gallery-screenshots <theme> --deprecated` for all five themes, check light and sakura especially, and spot-check real tools (stremio, settings, ollama) for the F size change.
2. Open/hover states: select box open, chip bar focus.
3. Update the review doc (link below): mark fixed findings and add new ones.
4. **Dev watcher bug:** a CSS-only edit to `ui-default/src/styles/base.css` does not rebuild `frontend.js` in `pnpm dev`. Run `pnpm -C extensions/ui-default build` by hand. Separately, the dev sync reinstalls ui-default only when `frontend.js` changes (`scripts/lib/dev-extensions.mjs`).
5. 46 `components/*/index.css` files are imported nowhere (dead CSS). The guards scan only live sources, so these were left untouched. Consider deleting them.
6. Many hardcoded `rgba(255,255,255,…)` surfaces and borders remain, which are invisible on light themes (compare card, table, modal, …).

**Already done (not in this plan):** UI Gallery extension (`extensions/ui-gallery`), stacked Ctrl+K submenus, palette and omnibar contrast, Escape handling in the palette, and the deprecation of 25 unused components (`extensions/ui-default/src/deprecated.ts`, runtime warning, `pnpm run doctor` check). See `docs/changelog/2026-11-19.md`.

## How to work

- **One git worktree and branch per track** (`git worktree add ../nuxy-<track> -b uikit/<track>`), so tracks never share a working tree.
- **File ownership is exclusive.** A track edits only the files listed under it. Anything else it needs goes to the owner track as a note, not an edit.
- **TDD is mandatory** (`rules/AGENTS.md` §5): write the failing test first. For CSS/token work, write source-level guard tests in the style of `extensions/ui-default/src/styles/token-fallbacks.test.ts`.
- **Quality gates before a track is done:** `pnpm check:fix`, `pnpm -C src test` (full suite green), `pnpm run doctor <target>`. Note `pnpm doctor` without `run` calls pnpm's own command (fixed in track E).
- **Changelog:** every track writes its section in its PR description. The integrator copies them into `docs/changelog/<merge date>.md` at merge time, so tracks never conflict on that file.
- **Rules that bite here:** light DOM for tool elements, no `unsafeCSS`, no imperative DOM, no hardcoded user-facing strings (`rules/EXTENSION_GUIDE.md` §5.13, §6, anti-pattern S). Do not add fallbacks to tokens declared in `styles/base.css` `:root` (guarded by `token-fallbacks.test.ts`).

## Phase plan

```
Phase 0  (sequential)  Commit current work, answer open questions
Phase 1  (parallel)    A Color tokens · B Component fixes · C Ctrl+K palette · D Gallery · E Tooling
Phase 2  (after A+B)   F Typography scale
Phase 3  (after all)   G Visual verification and theme review
Not planned            H Remove deprecated components (they stay)
```

F touches almost every component file, so it waits until A and B are merged. D and E don't depend on anything; D's final screenshots wait for G.

## Phase 0 — prerequisites (owner: maintainer)

1. Commit the current uncommitted work on `feat/agent-usage` (deprecation, gallery, docs) as its own commits before branching tracks off it.
2. Decisions are recorded under Decisions at the end of this file; no questions are open.

## Phase 1 — parallel tracks

### Track A — Color tokens (ui-default)

**Goal:** one accent source and readable secondary text in every theme.

**Owns:** `extensions/ui-default/src/styles/base.css`, `extensions/theme-*/theme.json` (only the `control-accent` key), and in `extensions/ui-default/src/components/`: `Slider/`, `Spinner/`, `Link/`, `LoadingState/`, `Text/`, `ChipBar/`, `ResultCard/`, `Checkbox/`, `Input/`, `SelectBox/`, `Code/nuxy-code-block.ts` + `Code/highlight.ts`, `ShimmerText/`, `Callout/`, `Switch/`, `RadioGroup/` (fallback cleanup only), new `styles/token-usage.test.ts`.

**Steps:**

1. Add `--control-accent: var(--syntax-operator);` to `base.css` `:root` as the default for themes that don't set it (third-party themes).
   Every bundled theme sets its own `control-accent`, equal to its `accent`: cursor `#F9672B` (already set), dark `#818CF8`, black `#818CF8`, light `#6366f1`, sakura `#aa4488`.
2. Point every accent use at `var(--control-accent)` with no fallback: slider track/thumb, spinner, link, `nuxy-text variant="accent"`, loading state, chip bar focus ring, result card provider badge. Drop the now-dead fallback in `Switch/` and `RadioGroup/` (`var(--control-accent, var(--syntax-operator))` → `var(--control-accent)`).
3. Replace `--syntax-comment` / `--syntax-keyword` where they are used as text or icon `color` with `--text-muted` (hints, placeholders, labels) or `--text-secondary` (body text). Borders and backgrounds keep `--syntax-comment`. Known cases: callout body (`Callout/nuxy-callout.ts:112`), checkbox unchecked border, input and select box placeholder and chevron, code block language label and comment/keyword colors, shimmer text base color, slider min/max labels.
4. Spinner `size="sm"`: draw a gap in the ring so it reads as spinning.

**Tests first:** `styles/token-usage.test.ts` scans component sources and fails when (a) a `color:` declaration uses `--syntax-comment` or `--syntax-keyword`, (b) a component uses `--syntax-operator` directly. Add an allow-list for legitimate cases with a comment each.

**Done when:** the guard test passes, each theme shows its own accent everywhere (orange in cursor, indigo in dark, black and light, pink in sakura), and callout body text is readable in all five themes.

**Theme test:** add a test that every `extensions/theme-*/theme.json` defines `control-accent` and that it equals its `accent`.

### Track B — Component fixes (ui-default)

**Goal:** fix the visual bugs in components that extensions use.

**Owns:** `extensions/ui-default/src/components/`: `PosterCard/`, `Kbd/`, `CopyButton/`, `Tag/`, `ProgressBar/`.

**Steps:**

1. **Poster card** (stremio): placeholder when `poster` is empty (icon + title centered, same aspect ratio as a real poster); title readable at the bottom instead of tiny bottom-right text.
2. **Kbd** (shell, ollama): map `ArrowUp/Down/Left/Right` to arrow icons; normalize modifier labels (`Ctrl`, `Shift`, `Alt`) so casing is consistent with `Enter` / `Escape`.
3. **Copy button** (inside code block): a compact control, not a full-width input-like bar; label readable.
4. **Tag `removable`**: show the × icon. It must not be the only way to remove (keyboard-first): document that the host binds a key action.
5. **Progress bar `segments`**: give segments distinct colors (accept a `color` per segment, default palette from theme tokens).

**Tests first:** element tests per component in its folder (`nuxy-kbd.test.ts` exists as a pattern): placeholder rendered without `poster`, arrow keys render `nuxy-icon`, removable tag renders the icon, segments get distinct colors.

**Done when:** the tests pass and the gallery entries for these five look right in cursor and dark.

### Track C — Ctrl+K palette

**Goal:** clean stacked submenus at depth 3+.

**Owns:** `extensions/shell/nuxy-command-palette.ts`, `extensions/shell/tests/nuxy-command-palette.test.ts`, `extensions/shell/utils/command-palette-rect.ts` (+ its test).

**Steps:**

1. Strips of parent panels show cut-off row text and borders ("W", "J", "N"). Keep a strip for every parent, but empty: hide each parent's content (input, breadcrumb, list) inside its visible strip so only its edge and shadow show. The number of strips still tells the depth.
2. Deep breadcrumbs: collapse the leading levels to `…` instead of cutting the last label mid-word.
3. The palette covers the status bar when open. Anchor it above the footer (`computeCommandPaletteRect` gets the footer height).

**Tests first:** render a 4-level menu and assert that every panel except the top one hides its content while all four panels stay in the DOM; breadcrumb with 4 labels renders `…` + the last two; rect test with a footer height.

**Done when:** tests pass and the UI Gallery "Nested menu" (4 levels) looks clean at every level.

### Track D — UI Gallery and Icon Browser

**Goal:** the gallery shows every kept component correctly and follows the extension rules; both developer tools are translated.

**Owns:** `extensions/ui-gallery/**`, `extensions/icon-browser/**`.

**Steps:**

1. Align example captions with the examples (section header padding vs. flush content).
2. Make the `<nuxy-…>` tag line readable (`--text-secondary`, not `variant="muted"`).
3. Group the left list by category with section headers instead of a category on every row.
4. Fix demo misuse: list secondary line via `nuxy-list-item-meta` (there is no `muted` text variant) and Enter hint only on the active row; chat message with `sender="assistant"`; compare card with `meta`; number input with a value.
5. i18n for the gallery: `locales/en.json`, `tr.json`, `ja.json`, manifest `locales`, `useTranslation`/shell i18n like other tools (`rules/EXTENSION_GUIDE.md` §6). Component names and tags stay untranslated.
6. i18n for Icon Browser, same setup. Strings today: key actions "Copy name" and "Copy SVG" (`controller.ts`), the copy toasts, "Loading…", `No matches for "…"` and the `N / M icons` footer (`frontend.ts`). Icon names stay untranslated.
7. Option to hide deprecated entries (a Ctrl+K checked item "Show deprecated", default off).

**Tests first:** catalog/controller tests for grouping and the deprecated filter; for both tools, a test that every user-facing string comes from the locale files and that en, tr and ja have the same keys.

**Done when:** tests pass, `pnpm run doctor ui-gallery` and `pnpm run doctor icon-browser` are clean, the gallery reads well in cursor and dark, and both tools switch language with the Settings language preference.

### Track E — Tooling and docs

**Goal:** the checks run for everyone and the docs match the code.

**Owns:** `package.json` (scripts), `scripts/**`, a tracked hooks folder (`.githooks/` or `simple-git-hooks` config), `CLAUDE.md`, `website/docs/extensions/linting.md`, lit-analyzer config.

**Steps:**

1. Move the pre-commit hook into the repo (`.githooks/pre-commit` + `git config core.hooksPath .githooks` in `postinstall`, or `simple-git-hooks`). It runs `scripts/check-deprecated.mjs` and lit-analyzer on staged files, as the local `.git/hooks/pre-commit` does today.
2. Rename the script so `pnpm doctor` stops colliding with pnpm's built-in (`"nuxy-doctor"`, keep `doctor` as an alias only if `pnpm run doctor` is documented).
3. lit-analyzer reports `text-wrap` as unknown in `EmptyState/nuxy-empty-state.ts` (3 warnings). Silence the rule for that property via config, not by removing the CSS.
4. Add the screenshot driver used for the review to the repo as `scripts/gallery-screenshots.mjs`: launches an isolated instance (own `NUXY_DATA_DIR`, short `NUXY_SOCKET_PATH`, `--user-data-dir`, `VITE_DEV_SERVER_URL`) under `xvfb-run`, opens `com.nuxy.ui-gallery`, saves one PNG per entry plus the Ctrl+K levels, takes a theme argument. Gotchas found during the review: the socket path must stay under 108 characters; screenshots must clip the window area.
5. `CLAUDE.md`: remove the stale `packages/ui` stub-layer section (the folder no longer exists) and the claim that `window.UI` exposes component factories; describe ui-default as it is.
6. Document `pnpm run doctor` (lit-analyzer + deprecated check) in `website/docs/extensions/linting.md`.

**Tests first:** `scripts/lib/*.test.mjs` for any new helper (hook file list, screenshot arg parsing).

**Done when:** a fresh clone gets the hook after `pnpm install`, `pnpm run nuxy-doctor` works, and doctor reports 0 warnings on ui-default.

## Phase 2 — Track F: Typography scale (after A and B are merged)

**Goal:** one font-size scale across the kit.

**Owns:** all of `extensions/ui-default/src/components/**` except files of deprecated components.

**Steps:**

1. Define the scale in `base.css` (`--font-xs`, `--font-sm`, `--font-body`, `--font-lg` exist; document which role uses which).
2. Replace hardcoded `font-size` values (10–11px labels in properties panel, result card subtitle, circular progress label, chip bar, kbd, shimmer) with the scale tokens.
3. Give light-DOM components an explicit body size so they stop inheriting the browser's 16px (card body, collapsible, table and scroll area content showed 16px next to 11px labels).

**Tests first:** guard test that component CSS has no `font-size` in `px`/`rem` literals outside an allow-list.

**Done when:** the guard passes and no gallery entry mixes tiny and browser-default text.

## Phase 3 — Track G: Visual verification and theme review (after all merges)

**Owns:** nothing in the source tree; produces screenshots and updates the review doc.

1. Run `scripts/gallery-screenshots.mjs` for all five themes (cursor, dark, black, light, sakura).
2. Capture open and hover states the first review missed (select box open, chip bar focus, palette at every depth).
3. Update the review doc: mark fixed findings, add new ones, record which components are deprecated and which are used where.
4. File anything new as follow-up tracks in this document.

## Not planned — Track H: removing deprecated components

Decision: the deprecated components stay. They keep their runtime warning, the doctor check and the `DEPRECATED` file notes, and nothing is deleted. Revisit only if that decision changes; the list to work from is `extensions/ui-default/src/deprecated.ts` (keep `nuxy-card-body`, 8 tools use it).

## File ownership summary

| Path                                                                                                                                                                                    | Track           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `extensions/ui-default/src/styles/base.css`, new `styles/token-usage.test.ts`, `control-accent` in `extensions/theme-*/theme.json`                                                      | A               |
| `components/{Slider,Spinner,Link,LoadingState,Text,ChipBar,ResultCard,Checkbox,Input,SelectBox,ShimmerText,Callout,Switch,RadioGroup}/`, `Code/nuxy-code-block.ts`, `Code/highlight.ts` | A               |
| `components/{PosterCard,Kbd,CopyButton,Tag,ProgressBar}/`                                                                                                                               | B               |
| `extensions/shell/nuxy-command-palette.ts`, `extensions/shell/utils/command-palette-rect.ts` and their tests                                                                            | C               |
| `extensions/ui-gallery/**`, `extensions/icon-browser/**`                                                                                                                                | D               |
| `package.json` scripts, `scripts/**`, hooks folder, `CLAUDE.md`, `website/docs/extensions/linting.md`                                                                                   | E               |
| all other `components/**` (after A and B merge)                                                                                                                                         | F               |
| `docs/changelog/*`                                                                                                                                                                      | integrator only |

## Decisions (2026-11-19)

- **Accent (A):** every bundled theme sets its own `control-accent`, equal to its `accent`. `base.css` keeps a cyan default for themes that don't set one.
- **i18n (D):** UI Gallery and Icon Browser are both translated (en, tr, ja).
- **Deprecated components (H):** they stay; nothing is deleted.
- **Palette strips (C):** every parent keeps its strip, but the strip is empty (edge and shadow only), so depth stays visible without cut-off text.
