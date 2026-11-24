<!-- cspell:words behaviour colour colours findall IBAN kimlik localised lookarounds Luhn pcre PCRE virtualised -->

# Regex Tester

> Write a regular expression in the omnibar and watch it match, group by group, as you type. It explains the pattern in plain words, previews replacements, warns about patterns that can hang, and exports the result as code for your language.

> **Status: phases 1–3 done** (2026-11-24). See [Decisions](#decisions) for what changed from the plan, and [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool`
**Version:** 0.1.0
**ID:** `com.nuxy.regex-tester`
**Permissions:** `clipboard` `storage` `shell` `fs`

---

## Overview

Regular expressions are written by trial and error, usually in a website like regex101: copy text, open the site, paste, fiddle, copy the pattern back, then fix the escaping for the target language.

Regex Tester shortens that loop to nothing:

- **The pattern** is the omnibar query.
- **The test text** is what you last copied.
- **Matches** light up on every keystroke.

It also does the parts people get wrong:

- **Explains** the pattern token by token, so a pattern from Stack Overflow can be understood before it is trusted.
- **Warns** about catastrophic backtracking (`(a+)+$`) before it freezes something in production.
- **Flavours:** knows the differences between JavaScript, PCRE (PHP, grep -P), Python and Go/RE2, and can test with the real engine when it is installed.
- **Exports** the pattern as a correctly escaped code snippet for the target language.

---

## Extension Type

### `tool`

The query is the pattern. The left panel shows the test text with matches highlighted. The right panel shows the match list, the explanation or the replacement.

---

## Usage

### Activation

Select **Regex Tester**, or type `regex` / `regexp`. The test text starts as the current clipboard text, so the usual flow is: copy some text, open the tool, type the pattern.

### Pattern syntax

| Query                    | Meaning                                                                  |
| ------------------------ | ------------------------------------------------------------------------ |
| `\d{3}-\d{4}`            | Pattern with the default flags (`g`, `m` from settings)                  |
| `/^foo/gim`              | Pattern with explicit flags                                              |
| `/(\w+)@(\w+)/g → $2:$1` | Pattern plus replacement (`→` or `->`); the replacement preview is shown |
| `py: (?P<year>\d{4})`    | Test with another flavour (`js:` default, `pcre:`, `py:`, `go:`)         |

### Panels

- **Text:**
  - The test text with every match highlighted and alternating colours for adjacent matches.
  - The selected match outlined, its groups underlined in distinct colours.
  - Zero-length matches shown as a caret.
  - Long text virtualised.
- **Matches:** one row per match: index, `line:col`, the matched text (whitespace made visible), then each group (`1`, `2` or the group name → value, `undefined` shown distinctly from an empty string).
- **Explain:** the pattern as a token tree. `(?<year>\d{4})` → "named group _year_: a digit, exactly 4 times". Built from a parser of the pattern, not from a lookup of common examples.
- **Replace:** the full text after replacement, with the changed spans highlighted.
- **Code:** the pattern as a snippet in JavaScript, TypeScript, Python, Go, Rust, PHP, Java or C#, with the correct escaping and flags. For example, a JS `/\d+/g` → Python `pattern = re.compile(r"\d+")` and `pattern.findall(text)`.

### Flavour differences

The default engine is JavaScript (the engine Nuxy runs in), with full support for named groups, lookbehind and the `d`, `s`, `u`, `v`, `y` flags. When the pattern uses syntax that behaves differently elsewhere, a note says so:

- **PCRE only:** possessive quantifiers (`a++`), atomic groups (`(?>…)`), `\A` / `\Z`, inline flags `(?i)`, recursion (`(?R)`).
- **Python only:** `(?P<name>…)`.
- **Not in RE2 / Go:** lookarounds, backreferences.

With a `pcre:` / `py:` / `go:` prefix the test runs in that engine (see [Requirements](#requirements)), so you see the real behaviour, not an emulation.

### Safety: patterns that can hang

- **Static check first:** before running, a check flags nested quantifiers over overlapping alternatives (`(a+)+`, `(a|aa)*`, `(\w+\s?)*$`): "this pattern can take exponential time on some inputs". It includes a suggested fix (possessive or atomic group, or rewrite).
- **Isolated runs:** matching never runs on the UI thread. JavaScript matching runs in a dedicated Web Worker with a time limit (default 200 ms per keystroke). When the limit hits, the worker is terminated and recreated, and the panel says "pattern took too long on this text". Other flavours run as a subprocess with a `timeout`.

### Keyboard Shortcuts

| Key         | Action                                                                           |
| ----------- | -------------------------------------------------------------------------------- |
| `↑` `↓`     | Move through matches (hold to repeat)                                            |
| `Tab`       | Cycle the right panel: Matches → Explain → Replace → Code                        |
| `Enter`     | Copy the selected match (in Code: copy the snippet; in Replace: copy the result) |
| `⇧` `Enter` | Copy the pattern as a literal for the current flavour                            |
| `Ctrl` `V`  | Replace the test text with the clipboard (while a pattern is typed)              |
| `Ctrl` `E`  | Edit the test text in the omnibar, and back (see [Decisions](#decisions))        |
| `Ctrl` `R`  | Use the suggested rewrite of a pattern that can hang                             |
| `Ctrl` `L`  | Pattern library                                                                  |
| `Ctrl` `F`  | Cycle flavour: JS → PCRE → Python → Go                                           |

### Pattern library

A curated set, each entry with a description, its known limits, and test samples (matching and non-matching):

- **Contact:** e-mail (pragmatic, not RFC 5322), URL, domain.
- **Network:** IPv4, IPv6, MAC.
- **Time:** ISO date, time, ISO 8601 datetime.
- **Code:** hex colour, UUID, semantic version.
- **Local formats:** Turkish phone number, TC kimlik no (format only), IBAN (format only), credit card (format only, Luhn noted).
- **Files and text:** slug, file path (POSIX / Windows), log formats (nginx, journald, Apache).

Choosing an entry puts it in the omnibar and its samples in the test text. Patterns you copy with `⇧ Enter` are kept as recents (`storage`, max 50).

### Examples

**Example 1:** Copy an nginx log excerpt. Type `/(\d+\.\d+\.\d+\.\d+) .*?"(GET|POST) (\S+)/g`. Every request shows its IP, method and path as groups.

**Example 2:** `/(\d{2})\.(\d{2})\.(\d{4})/g → $3-$2-$1` previews `24.11.2026` → `2026-11-24` across the text. Enter copies the converted text.

**Example 3:** Paste `^(\w+\s?)*$` from a forum. The static check warns about exponential backtracking and suggests `^(?:\w+\s)*\w*$`.

**Example 4:** Tab to Code, select Python. `re.compile(r"(?P<year>\d{4})-(?P<month>\d{2})")` is ready to paste.

---

## Settings

| Key              | Type   | Default | Description                              |
| ---------------- | ------ | ------- | ---------------------------------------- |
| `defaultFlags`   | text   | `gm`    | Flags when the pattern has no `/…/flags` |
| `timeoutMs`      | select | `200`   | Matching time limit per keystroke        |
| `defaultFlavour` | select | `js`    | `js`, `pcre`, `py`, `go`                 |
| `codeLanguage`   | select | `js`    | Default language in the Code panel       |

---

## Permissions

| Permission  | Used for                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| `clipboard` | Reading the clipboard as the test text                                                                   |
| `storage`   | Recent patterns                                                                                          |
| `shell`     | Running other flavours (`pcre2test` or `grep -P`, `python3`, `go`), only when a non-JS flavour is chosen |
| `fs`        | The private temp directory for the pattern and text (`core.fs.mkdtemp`), and the cached Go helper        |

---

## Privacy & Safety

- **The test text is never stored.** It stays in memory while the tool is open. Only patterns you copied (recents) are saved.
- **Other flavours** receive the pattern and text through stdin or a private temp file (`core.fs.mkdtemp`, mode 0700, removed after the run), never through the command line, where other users could read them in the process list.
- **Subprocesses** run with a hard timeout, and are killed when the tool closes.

---

## Performance

- **Matching runs only after typing pauses** (debounced, 60 ms), in a worker. The result is capped at 10 000 matches ("showing the first 10 000").
- **The explanation parser** is linear in the pattern length.
- **Highlighting** renders only the visible lines.

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

Token explanations are localised from a phrase table, one entry per token type.

---

## Platform & Environment

All platforms supported by Nuxy for JavaScript. Other flavours depend on the engines installed.

---

## Requirements

| Requirement                  | Used for           | Notes                                      |
| ---------------------------- | ------------------ | ------------------------------------------ |
| —                            | JavaScript flavour | Built in                                   |
| `pcre2test` or GNU `grep -P` | PCRE flavour       | `pcre2` package; `grep -P` gives no groups |
| `python3`                    | Python flavour     | `re` module                                |
| `go`                         | Go / RE2 flavour   | Compiles a tiny cached helper on first use |

---

## Architecture

```
regex-tester/
  backend.ts  controller.ts  frontend.ts  nuxy-tool-regex-tester.ts  types.ts
  utils/
    parse-query.ts       query → { flavour, source, flags, replacement? }
    tokenize.ts          pattern → token tree (per flavour dialect)
    explain.ts           token tree → localised description lines
    redos.ts             static catastrophic-backtracking check (star height, overlapping alternation)
    flavour-notes.ts     constructs that differ between engines
    to-code.ts           pattern + flags → snippet per language (escaping rules)
    match-kernel.ts      Web Worker body (one self-contained function): matches, groups (`d` indices), replacement
    matcher.ts           worker lifecycle: time limit, terminate and recreate, main-thread fallback
    text.ts              highlighting, line:col, offset conversion, omnibar text for Ctrl+E
    engines/             pcre.ts  python.ts  go.ts  (subprocess runners + output parsers)
    library.ts           curated patterns with samples
    settings.ts  ipc.ts
```

- **Worker:** the frontend creates the matcher with `new Worker(URL.createObjectURL(blob))` and terminates it on timeout. A main-thread fallback with a smaller time slice is used if workers are unavailable.
- **IPC (private):** `runFlavour({ flavour, source, flags, text, replacement })` → matches (non-JS flavours, backend subprocess); `settings`, `clipboardText`, `recents`, `addRecent`.

---

## Implementation Phases

| Phase | Scope                                                                                                              | Done when                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 1     | JS engine in a worker with timeout, query parsing, highlighting, match list, replacement, clipboard text, `Ctrl V` | `(a+)+$` on `aaaa…b` returns "too long" within 250 ms and the UI stays responsive |
| 2     | Explain, static ReDoS check, Code export (JS, Python, Go, Rust, PHP), library, recents                             | Every token type has an explanation test                                          |
| 3     | PCRE / Python / Go engines, flavour notes, remaining Code languages                                                | The same pattern shows the PCRE vs JS difference on a possessive quantifier       |

---

## Test Plan

- **`parse-query`:** literals with escaped slashes (`/a\/b/g`), flags validation, the replacement arrow inside the pattern (must not split there), flavour prefixes.
- **Matching:** zero-length matches (no infinite loop on `/x*/g`), Unicode with `u` and `v`, named and optional groups (`undefined` vs `""`), the `d` flag indices driving the highlights.
- **Timeout:** known catastrophic patterns end within the limit; the worker is recreated and the next keystroke works.
- **`redos`:** flags the classic catastrophic patterns and passes their safe rewrites.
- **`explain`:** each token type, nested groups, character class edge cases (`[]a]`, `[^-]`).
- **`to-code`:** escaping per language. Backslashes, quotes and raw strings must round-trip, checked by running the generated Python and Go snippets in CI when available.

---

## Decisions

Resolved at implementation (2026-11-24):

- **Editing the test text: option (a).** `Ctrl E` puts the test text in the omnibar (line breaks shown as `⏎`, turned back into line breaks), shows an "Editing test text" tag and a placeholder hint, and the same key puts the pattern back. It uses the shell's `controlOmniBar({ type: 'set' })`, as Dev Toolkit's chaining does; no ui-default change. A typed `⏎` cannot be entered from the keyboard, so new lines come from `Ctrl V` or the library.
- **Web Workers: blob URL, `data:` URL fallback.** The worker body is one self-contained function (`createMatchKernel` in `utils/match-kernel.ts`), so its source survives the esbuild bundling that `nuxy-ext://` applies (a test bundles it with colliding names and runs it in a real thread). The renderer sets no CSP, so `new Worker(blobUrl)` is expected to work; if it throws, the factory retries with a `data:` URL, and if the worker fails to load it falls back to the main thread. The main-thread fallback checks the clock between matches (50 ms slice) and refuses patterns the static check flags (a single catastrophic `exec` cannot be interrupted). Confirm the blob path in `pnpm dev` (see below).
- **`Ctrl V` only while a pattern is typed.** On an empty omnibar (the start of a session, when the test text already is the clipboard) `Ctrl V` pastes natively, so a pattern from a forum can be pasted (Example 3). `Ctrl ⇧ V` always pastes into the omnibar.
- **PCRE engine: `pcre2test`, then `grep -P`.** `pcre2test` reads the pattern in hex and the text as one escaped subject line from a temp file; it prints no offsets, so matches are placed from the printed after-text. Group offsets are not available from `pcre2test` (no group underlines for PCRE). `grep -P -z -o -b` is the fallback and reports matches only. PCRE's own match limit ("match limit exceeded") is reported as "took too long".
- **Python: `re` only.** The `regex` module is not used even when installed (deferred).
- **Go: a cached helper.** `regex-helper-v1.go` is built once with `go build` (120 s limit) into the extension cache directory (`core.fs.cacheDir`, hence the `fs` permission) and reused.
- **Subprocesses** run under `timeout -k 1 3` (3 s). The README asked for killing them when the tool closes; `core.shell.exec` has no kill handle, so the hard time limit bounds them instead.
- **Replacement preview for other flavours** is computed in JavaScript from the engine's match spans with the JS replacement syntax (`$1`, `$<name>`), so the preview syntax is the same in every flavour; the Code panel converts it per language.
- **Library:** `Ctrl L` puts the omnibar in library-search mode (recents first, then entries by category); `Enter` loads the entry's pattern and its samples (matching ones first) as the test text; `Ctrl L` again restores the pattern.
- **Code languages:** `←` `→` change the language while the Code panel is shown. Python snippets use `re.compile`; PHP replacements refer to named groups by number.
- **Static ReDoS check** is a heuristic: it flags nested unbounded repetition over overlapping characters and repeated overlapping alternatives (exponential cases), not polynomial ones such as `\d+\d+$`. Fixes: `(X+)+` → `X+`, `(X+Y?)*` → `(?:X+Y)*X*` when `X` and `Y` do not overlap, an atomic group for PCRE / Python alternations; otherwise advice.

## Manifest Reference

```json
{
  "id": "com.nuxy.regex-tester",
  "name": "Regex Tester",
  "version": "0.1.0",
  "type": "tool",
  "category": "developer",
  "icon": "scan-text",
  "permissions": ["clipboard", "storage", "shell", "fs"],
  "capabilities": { "callable": false, "caller": false },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-regex-tester",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
