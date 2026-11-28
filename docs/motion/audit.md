# Nuxy motion audit report

Direction assumed: **fast & minimal** (~100–200ms, no bounce/overshoot), `animations = full | reduced | off`, OS `prefers-reduced-motion` always honored (maps to ≥ `reduced`).

---

## 1. Inventory

Grouped/deduped. **RM** = `prefers-reduced-motion` handled. Ignore `frontend.js` / `dist` / `node_modules`.

### Shared / shell geometry

| Area                               | File                                                                                                  | Property                                   | Duration                                                 | Easing                            | RM                     |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------- | --------------------------------- | ---------------------- |
| Page slide (WAAPI)                 | [`extensions/shared/slide.ts`](extensions/shared/slide.ts)                                            | transform Y ±40%, opacity, **filter blur** | 260ms                                                    | `(0.22,1,0.36,1)`                 | Callers Y; helper N    |
| Option stepper (dup constants)     | [`nuxy-option-stepper.ts`](extensions/ui-default/src/components/OptionStepper/nuxy-option-stepper.ts) | translateX ±70%, opacity, blur             | 260ms                                                    | same                              | Y (skip)               |
| Tool enter                         | [`shell/frontend.ts`](extensions/shell/frontend.ts) ~210–217                                          | opacity + translateY(8px)                  | 250ms                                                    | `(0.16,1,0.3,1)`                  | N (only loading pulse) |
| Home zone expand                   | same ~158–161                                                                                         | **grid-template-rows** 0fr↔1fr             | 350ms                                                    | `(0.16,1,0.3,1)`                  | N                      |
| Window CSS size                    | [`window-controller.ts`](extensions/shell/controllers/window-controller.ts) ~16–23                    | width, max-width, max-height, box-shadow   | 350ms / shadow 2500ms                                    | `(0.16,1,0.3,1)`                  | N                      |
| Window JS springs                  | same ~39–56                                                                                           | height/width/x/y (rAF)                     | ~25 frames (~350–400ms)                                  | underdamped spring `s=0.5,d=0.25` | N                      |
| Electron spring (vestigial resize) | [`src/electron/window/spring.ts`](src/electron/window/spring.ts)                                      | w/h via `setInterval`                      | settles by rest                                          | `s=0.7,d=0.2` (can overshoot)     | N                      |
| Command palette                    | [`nuxy-command-palette.ts`](extensions/shell/nuxy-command-palette.ts)                                 | opacity + translateY/X                     | 150–160ms                                                | ease-out / `(0.2,0,0,1)`          | Y                      |
| Dynamic Island                     | [`src/electron/island/page.ts`](src/electron/island/page.ts)                                          | width/height/opacity + lyric slides        | ~140–440ms; open ease **overshoots** `(0.2,1.12,0.35,1)` | Y (1ms / none)                    |

### UI kit — indicators & chrome

| Area                           | File(s)                                                                                | Property                                  | Duration          | Easing                | RM  |
| ------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------- | --------------------- | --- |
| List/Select/Priority indicator | List, SelectBox, PriorityList                                                          | transform, **height**, opacity            | 180 / 180 / 120ms | `(0.4,0,0.2,1)`       | N   |
| Grid indicator                 | [`nuxy-grid.ts`](extensions/ui-default/src/components/Grid/nuxy-grid.ts)               | transform, **width**, **height**, opacity | 180 / 120ms       | same                  | N   |
| Priority FLIP                  | PriorityList                                                                           | transform (JS)                            | 180ms             | same                  | N   |
| List item hover wash           | [`nuxy-list-item.ts`](extensions/ui-default/src/components/ListItem/nuxy-list-item.ts) | opacity                                   | 120ms             | `(0.4,0,0.2,1)`       | N   |
| Hover flash (×many)            | inputs, chips, tabs, table, dropdown items, etc.                                       | bg / border / color                       | **100–150ms**     | mostly `ease` or bare | N   |
| Button press                   | Button                                                                                 | bg/border/color/**transform**             | 200ms             | bare                  | N   |
| Card hover                     | Card                                                                                   | bg/border/shadow                          | 300ms             | bare                  | N   |
| Switch                         | Switch                                                                                 | bg; thumb transform                       | 200ms             | ease                  | N   |
| Collapsible                    | Collapsible                                                                            | chevron transform; content **max-height** | 200ms             | ease                  | N   |

### Overlays / feedback

| Area               | File                                                                              | Property                    | Duration             | Easing                           | RM  |
| ------------------ | --------------------------------------------------------------------------------- | --------------------------- | -------------------- | -------------------------------- | --- |
| Modal enter        | [`Modal/index.css`](extensions/ui-default/src/components/Modal/index.css)         | opacity; scale+opacity      | 200ms                | ease / `(0.16,1,0.3,1)`          | N   |
| Dropdown enter     | DropdownMenu                                                                      | transform+opacity keyframes | 150ms                | ease                             | N   |
| Toast Lit          | [`nuxy-toaster.ts`](extensions/ui-default/src/components/Toaster/nuxy-toaster.ts) | translateY + opacity        | 280ms in / 220ms out | `(0.16,1,0.3,1)` / `(0.4,0,1,1)` | Y   |
| Toast CSS (legacy) | [`Toaster/index.css`](extensions/ui-default/src/components/Toaster/index.css)     | translate**X** + opacity    | 250 / 200ms          | `(0.16,1,0.3,1)`                 | N   |
| Tooltip            | Tooltip                                                                           | opacity only                | 150ms                | ease                             | N   |
| Scroll lerp        | [`scroll-into-view.ts`](extensions/ui-default/src/hooks/scroll-into-view.ts)      | scrollTop rAF               | ~0.2/frame           | exponential                      | N   |

### Loops / loaders (keep as progress, not “UI motion”)

Spinner 180ms fade + 0.75s spin; ProgressBar width 300ms + indeterminate 1.4s; Skeleton/Shimmer 1.5–1.6s; Truncate marquee 6s; Island/shell rainbow frames 3–4s. RM only on ShimmerText (+ partial Result/CompareCard).

**Easing zoo today:** bare default, `ease`, `ease-out`, `linear`, `(0.4,0,0.2,1)`, `(0.16,1,0.3,1)`, `(0.22,1,0.36,1)`, `(0.4,0,1,1)`, `(0.2,0,0,1)`, `(0.4,0,0.6,1)`, Island open `(0.2,1.12,0.35,1)`.

---

## 2. Inconsistencies

- **Duration sprawl:** 100 / 120 / 150 / 160 / 180 / 200 / 220–280 / 260 / 300 / 350ms (+ loaders). No shared tokens in [`base.css`](extensions/ui-default/src/styles/base.css).
- **Easing sprawl:** 8+ curves; toast Lit vs CSS disagree (Y vs X, 280/220 vs 250/200); slide/stepper at 260ms vs Raycast target 100–200ms.
- **Bounce/overshoot vs goal:** shell/Electron springs underdamped; Island `--isl-open` y>1. Direction wants critically damped / ease-out only.
- **Layout-costly props:** indicator **height/width** (List/Grid/Select); Collapsible **max-height**; ProgressBar/MediaPreview **width**; shell **grid-template-rows** + CSS **width/max-height**; springs mutate layout every frame; slide/stepper animate **filter: blur**.
- **Missing RM:** list/grid indicators, modal/dropdown enter, switch/collapsible, shell tool enter + zones + springs, scroll lerp, most loaders/marquee. RM present only on toaster Lit, shimmer text, option-stepper, palette, island, slide _call sites_.
- **Dual stacks:** Lit vs `index.css` for toast (and many components); Electron `spring.ts` unused for resize while shell springs are live.

---

## 3. Missing motion (snaps that should animate)

| State change                    | Cite                                                                                                                      | Gap                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Tool **close** / home↔tool swap | [`shell/frontend.ts:1040–1044`](extensions/shell/frontend.ts), [`:1070–1079`](extensions/shell/frontend.ts)               | Enter only (`nuxy-slide-fade-in` ~217); unmount snaps |
| Modal **exit**                  | [`nuxy-modal.ts:95`](extensions/ui-default/src/components/Modal/nuxy-modal.ts)                                            | Enter CSS only; `if (!open) return nothing`           |
| SelectBox open/close            | select-box render `open ? dropdown : nothing` (~526)                                                                      | No enter/exit                                         |
| DropdownMenu **close**          | DropdownMenu `display:none` when not `--open`                                                                             | Enter only                                            |
| Tooltip enter offset            | [`nuxy-tooltip.ts:31`](extensions/ui-default/src/components/Tooltip/nuxy-tooltip.ts)                                      | Opacity only; no Y nudge                              |
| Tabs underline                  | [`nuxy-tabs.ts:56–65`](extensions/ui-default/src/components/Tabs/nuxy-tabs.ts)                                            | `::after` snaps                                       |
| TwoPanel hide                   | [`nuxy-two-panel.ts:22–35`](extensions/ui-default/src/components/TwoPanel/nuxy-two-panel.ts)                              | `display:none`                                        |
| Window show/hide                | [`manager.ts`](src/electron/window/manager.ts) `win.show()`/`hide()`; [`bootstrap.ts:145–158`](src/renderer/bootstrap.ts) | Instant; no fade                                      |
| Checkbox checkmark              | Checkbox display toggle                                                                                                   | Snap                                                  |
| List `listKey` change           | [`nuxy-list.ts:184–188`](extensions/ui-default/src/components/List/nuxy-list.ts)                                          | Indicator snaps (no slide)                            |

List **selection** itself already animates via indicator (180ms) — gap is RM + layout-costly `height`, not absence.

---

## 4. Proposed token set + config propagation

### CSS (`:root` in [`extensions/ui-default/src/styles/base.css`](extensions/ui-default/src/styles/base.css))

```css
--motion-duration-instant: 0ms;
--motion-duration-fast: 100ms; /* hover / micro */
--motion-duration-normal: 150ms; /* default UI */
--motion-duration-moderate: 200ms; /* overlay enter/exit, tool content */
--motion-ease-out: cubic-bezier(0.16, 1, 0.3, 1); /* entrances */
--motion-ease-standard: cubic-bezier(0.4, 0, 0.2, 1); /* moves / indicators */
--motion-ease-in: cubic-bezier(0.4, 0, 1, 1); /* exits */
```

Global kill switches:

```css
:root[data-animations='off'] *,
:root[data-animations='off'] *::before,
:root[data-animations='off'] *::after {
  animation: none !important;
  transition: none !important;
}
@media (prefers-reduced-motion: reduce) {
  :root:not([data-animations='full']) {
    /* effective reduced */
  }
}
:root[data-animations="reduced"],
:root:not([data-animations]):has(/* OS reduce via attr set in JS */) {
  /* opacity-only / duration → instant for transform slides */
}
```

Practical rule: JS sets `data-animations` after resolving `config ∩ OS`. CSS keys off the attribute only (no double logic).

### JS mirror (WAAPI) — extend [`extensions/shared/slide.ts`](extensions/shared/slide.ts) (or new `extensions/shared/motion.ts` re-exported from ui-default `window.UI`)

```ts
export const Motion = {
  duration: { instant: 0, fast: 100, normal: 150, moderate: 200 },
  ease: {
    out: 'cubic-bezier(0.16, 1, 0.3, 1)',
    standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
    in: 'cubic-bezier(0.4, 0, 1, 1)',
  },
}
export type AnimationsMode = 'full' | 'reduced' | 'off'
export function getAnimationsMode(): AnimationsMode // from <html data-animations>
export function motionEnabled(level: 'full' | 'reduced' = 'full'): boolean
export function animate(el, keyframes, opts): Animation | null // no-op if off/reduced-as-needed
```

Retarget `SLIDE_MS` → `Motion.duration.moderate` (200); drop blur under `reduced`; skip entirely under `off` / OS reduce.

### `animations` config propagation

```mermaid
flowchart LR
  settingsJson["settings.json animations"] --> nuxyconfig["nuxyconfig parse/DEFAULTS"]
  nuxyconfig --> getConfig["kernel getConfig"]
  getConfig --> bootstrap["renderer bootstrap.ts"]
  settingsJson --> settingsUI["settings updateSetting"]
  settingsUI --> emit["settings-updated event"]
  emit --> shellSync["SettingsController.applySettingsToDOM"]
  bootstrap --> rootAttr["html data-animations"]
  shellSync --> rootAttr
  rootAttr --> cssTokens["base.css + components"]
  rootAttr --> jsMirror["shared/motion prefersReducedMotion"]
```

**Files to touch:**

| Layer             | Files                                                                                                                                                                                                                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema / defaults | [`src/electron/config/nuxyconfig.ts`](src/electron/config/nuxyconfig.ts) (`NuxyConfig` + `parseSettingsFields` + `DEFAULTS`)                                                                                                                                                                    |
| Settings UI       | [`extensions/settings/types.ts`](extensions/settings/types.ts), [`utils/settings-options.ts`](extensions/settings/utils/settings-options.ts), [`actions.ts`](extensions/settings/actions.ts) (`applySettings` set attr), meta/i18n via existing pipeline (do not hand-edit `tr.json`/`en.json`) |
| Cold start        | [`src/renderer/bootstrap.ts`](src/renderer/bootstrap.ts) after `getConfig` — `document.documentElement.setAttribute('data-animations', …)` resolving OS reduce                                                                                                                                  |
| Live apply        | [`extensions/shell/controllers/settings-controller.ts`](extensions/shell/controllers/settings-controller.ts) next to `data-kbd-scheme` (~31–42); [`init-controller.ts`](extensions/shell/controllers/init-controller.ts) / sync path that already pulls settings                                |
| Tokens            | [`extensions/ui-default/src/styles/base.css`](extensions/ui-default/src/styles/base.css)                                                                                                                                                                                                        |
| JS API            | [`extensions/shared/slide.ts`](extensions/shared/slide.ts) (+ consumers Settings / Agent Usage / Apps / option-stepper)                                                                                                                                                                         |
| Springs           | [`extensions/shell/controllers/window-controller.ts`](extensions/shell/controllers/window-controller.ts) — snap when mode ≠ `full`                                                                                                                                                              |
| Island            | [`src/electron/island/page.ts`](src/electron/island/page.ts) — pass mode or inherit OS; replace overshoot open ease                                                                                                                                                                             |

Default: `animations = full`. Effective mode = `off` if config off; else `reduced` if config reduced **or** `prefers-reduced-motion`; else `full`.

---

## 5. Phased migration

### Phase 0 — Foundation (low risk)

- Add tokens to `base.css`; `Motion` + unified `prefersReducedMotion`/`getAnimationsMode` in shared.
- Wire `animations` through nuxyconfig + settings + bootstrap + `data-animations`.
- Tests: config parse; attr apply; motion helper no-op under off/reduced.
- **Files:** nuxyconfig, settings types/options/actions, bootstrap, settings-controller, base.css, shared/motion|slide, slide.test.ts.
- **Risk:** settings clear-all-`--*` in `actions.ts` must not wipe motion tokens (tokens live in stylesheet, not inline — OK if not set as inline).

### Phase 1 — Retarget existing motion (medium)

- Replace hard-coded durations/easings with tokens in ui-default high-traffic components (List/Grid/Select indicators, toaster unify Lit path, modal/dropdown/tooltip, switch, buttons hover).
- `slide.ts` / option-stepper → 200ms, no blur on reduced; remove duplicate constants.
- Shell tool enter + palette → tokens; gate RM.
- **Kill layout-costly indicator height:** prefer transform-only scaleY / FLIP top+height via transform (or accept opacity+transform only).
- **Files:** ui-default List/Grid/Select/Priority/Toaster/Modal/Dropdown/Tooltip/Switch/Button + hooks/`INDICATOR_SLIDE_MS`; shell/frontend.ts; shared/slide.ts; option-stepper.
- **Risk:** indicator visual regression; dual Lit/`index.css` drift until CSS copies updated or deleted.

### Phase 2 — Fill missing enter/exit (medium–high)

- Tool close exit before unmount; modal/select/dropdown exit; tooltip offset; optional tabs underline slide.
- Toast single implementation.
- **Files:** shell/frontend.ts (+ controller timing), nuxy-modal, nuxy-select-box, dropdown-menu, tooltip, toaster.
- **Risk:** Lit unmount races (need `exiting` state + `animationend`); tool close vs window spring timing fights.

### Phase 3 — Geometry without bounce (high)

- Replace underdamped springs with critically damped lerp or CSS `moderate` + transform-friendly sizing; honor `data-animations` (snap on reduced/off).
- Shorten shell zone 350ms → ≤200ms; drop or shorten 2500ms shadow transition.
- Island: remove overshoot open curve; sync with config.
- Deprecate/ignore Electron `spring.ts` resize path (already no-op) or align params if revived.
- **Files:** window-controller.ts (+ tests), shell controller spring call sites, island/page.ts, optionally spring.ts.
- **Risk:** shell tests tightly assert spring lockstep/centering — largest regression surface.

### Phase 4 — Sweep + polish

- Global RM on loaders/marquee/scroll-into-view; TwoPanel; checkbox; home-assistant/symbols one-offs.
- Window show/hide: **skip Electron opacity fade** (fullscreen transparent overlay) unless a shell-panel-only fade is desired — document as intentional non-goal or panel-only.
- Doctor/gallery: motion playground section.
- **Risk:** low per file; volume/noise.

---

**Bottom line:** Motion is per-component with 180ms Material indicators and 260ms blur slides as the only semi-systems; springs/Island contradict the no-bounce goal; RM is sparse; tool/modal/select exits snap. Ship tokens + `data-animations` first, then retarget, then exits, then de-bounce geometry.
