# Agent brief: Omarchy wave 2

You are one of several agents working **in parallel in the same working tree** (`/home/xava/Documents/nuxy`). Read this whole file before you touch any code.

## Read first

1. `rules/AGENTS.md` and `rules/EXTENSION_GUIDE.md`. These are mandatory.
2. `docs/plans/omarchy-wave/10-extension-quality-bar.md`. This is the bar every extension must meet.
3. Your own spec in `docs/plans/omarchy-wave/NN-*.md`.
4. The reference implementations:
   - `extensions/packages/`: the best example. It shows the two-panel layout, query tokens, Ctrl+K filter menus, multi-select, hold-Delete on keyup, the details panel, `runInTerminal`, and its tests.
   - `extensions/power/`: a small provider + tool with `eval`, a public/private channel split, and `trigger: 'hold'`.
   - `extensions/calculator/`: a `providerType: "result"` inline card.

## Shared types (already added — use them, don't redefine them)

These live in `packages/core/src/types.ts` and are exported from `@nuxyorg/core`:

- `ExtensionCategory`, `EXTENSION_CATEGORIES`, and `manifest.category`.
- `manifest.providerType | providerGroup | providerGroupLabel`.
- `manifest.providerGlance`: on the empty home page the shell calls `eval({text:'', glance:true})` and expects at most 1 short item.
- `manifest.providerAccepts: ['image']`, together with `QueryAttachment` and `ProviderEvalPayload {text, attachments?, glance?}`.
- `NuxyToolElement.attachments?: QueryAttachment[]`.

## Shared core modules (being written by the "core" agent in wave A)

- `packages/core/src/query-tokens.ts`: a generic `@token` / `@key:value` / `@key:"a b"` parser plus `applyToken` / `removeToken` / `valueToken` / `hasToken`.
- `packages/core/src/key-release.ts`: `waitForKeyRelease(key, timeoutMs, target?)`.
- `packages/core/src/natural-time.ts`: a TR/EN natural date/duration parser.
- `core.notifications.show(...)`: written by the "notifications" agent.

If you are in wave B, these already exist. Read their source and import them from `@nuxyorg/core`.

## File ownership (strict)

- Only create or edit files inside the paths your prompt says you own.
- **Never edit:**
  - `extensions/icons-default/icons.json`
  - `docs/changelog/*`
  - another extension's folder
  - `packages/core/src/types.ts` / `composition.ts`
  - `extensions/shell/**`, unless you are the shell agent.

  The orchestrator integrates those files. If you need something there, put it under "Integration requests" in your final report.

- **New icons:** add `extensions/icons-default/icons/<name>.svg`. Use 24×24, `fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"`, and copy an existing svg as the template. List the new icon names in your report; the orchestrator adds them to `icons.json`.
- Other agents are editing other files at the same time. If typecheck or tests fail **outside your owned paths**, ignore it and mention it. Do not "fix" other agents' files.
- Do not `git commit`, `git stash`, `git checkout`, or reset anything. The tree has many uncommitted changes that belong to the user.

## Process (TDD mandatory)

1. Write the tests first, next to the code (`extensions/<name>/tests/*.test.ts`, `packages/core/src/*.test.ts`).
2. Implement.
3. Run **only your own tests**: `pnpm -C src exec vitest run <paths…>` (paths relative to `src/`, e.g. `../extensions/weather/tests`). Do **not** run the full suite, because other agents run tests concurrently and the machine has limited memory. The orchestrator runs the full suite.
4. Run `pnpm -s typecheck` and `pnpm exec eslint <your paths>` and `pnpm exec prettier --write <your paths>`. Fix errors in your own files.
5. Locales: `en.json`, `tr.json`, `ja.json`. Interpolation is `{var}`. Plurals are `{ "one": "…", "other": "…" }` used with `t(key, vars, count)`.
6. No Electron launch and no packaging. The orchestrator verifies in the real app, one thing at a time.
7. Never run commands that change the user's system state in a lasting way:
   - sudo, package installs, toggling real settings, connecting to networks, writing to EDS or gsettings.
   - Read-only probing is fine, for example `gsettings get`, `nmcli -t … list`, `wpctl status`, or the python `gi` imports.

   Use captured real output as **test fixtures**.

## Final report (keep it under 400 words)

- What you built: files, channels, keys, tokens.
- Test result: file count and test count for your own tests.
- Typecheck/lint status for your files.
- Integration requests: icons to register, changes needed in the shell/core/other extensions, changelog bullet points (3–8 lines, English).
- Anything from the spec you deliberately skipped or changed, and why.
- Manual verification steps for the orchestrator.
