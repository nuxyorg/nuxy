<!-- cspell:disable -- Turkish example queries and package names. -->

# AI Orchestrator

> Type a request in plain Turkish or English: the right tool's result appears as the top card while you type, and Enter takes it. A small local model (llama.cpp) picks the tool.

**Type:** `orchestrator` (also a `result` provider)
**Version:** 2.0.0
**ID:** `com.nuxy.ai-orchestrator`
**Permissions:** `network`, `shell`

---

## Overview

Nuxy's providers already read short queries such as `8*84`, `hava ankara`, `15:00 istanbul → tokyo` or `hatırlat 10dk çay`. People do not always type like that. While the user types a sentence, this extension asks the model which of six tools it needs and how to fill its arguments. It rewrites the pick into a query in that provider's own grammar, asks the provider for its result, and shows that result as the top card. The first Enter takes the card, and the provider's own action runs (copy the number, open the weather, create the reminder, …). The model never runs an action by itself: it only picks what the card shows.

| Typed                                       | Routed query (card subtitle)      | Card from   |
| ------------------------------------------- | --------------------------------- | ----------- |
| `8 kere 84 kaç eder?`                       | `8*84`                            | Calculator  |
| `75 fahrenhayt kaç santigrat`               | `75 f to c`                       | Calculator  |
| `Antalya'da bu akşam üşür müyüm`            | `hava Antalya`                    | Weather     |
| `istanbul saatiyle 15:00 tokyoda kaç`       | `15:00 Istanbul → Tokyo`          | World Clock |
| `20 dakika sonra fırını kapatmamı hatırlat` | `hatırlat in 20 min fırını kapat` | Reminders   |
| `yarın 14:00 dişçi randevumu takvime ekle`  | `yarın 14:00 dişçi randevu`       | Calendar    |
| `merhaba`, `firefox aç`                     | unchanged (no tool)               | —           |

## Extension Type

### `orchestrator`

As a **`result` provider**, the shell calls `eval` when the home page shows (glance) and while the user types. Every call loads the model if needed and pushes the idle unload back. For a typed sentence it also returns the routed provider's first item as a card (`display: 'card'`, `providerId` = that provider, so Enter runs that provider's action). Single words (`firefox`) and bare expressions (`8*84`) never reach the model, and a provider that already understands the typed text (`ankara hava`) is left to show its own card.

As an **orchestrator**, the shell calls `route` when Enter is pressed on text with no results at all. The answer `{ query }` rewrites the omnibar, and `{ toolCalled, initialQuery }` opens a tool. Answers are cached per text, so a route after a typing pause does not ask the model again.

## Usage

### Activation

Open Nuxy: the model starts loading (about 1 s for Qwen3 1.7B on a recent GPU), usually before the first word is typed. Type a request and pause: the card appears about 0.3–0.5 s later (the shell's typing debounce plus about 0.2 s of model time). Enter takes it. A newer keystroke aborts the model request of the older text.

### Model lifecycle

- **Load:** on the first `eval` (Nuxy shown or typing) or `route`. The extension starts `llama-server` on `127.0.0.1:<port>`. A Hugging Face model that is not cached yet is downloaded once. Until it is ready, Enter answers "still loading".
- **Unload:** after _Unload after_ minutes without `eval` or `route`, the server is stopped and the VRAM is freed (about 2.4 GB for the default model).
- **Crash safety:** `llama-server` runs under a small `sh` watchdog. If Nuxy's process dies without stopping it, the server is killed within a second, so a crash cannot leave the model in VRAM.
- **Failures:** a failed start (wrong path, port in use) is logged with the server's last output line. Typing does not retry it for 30 s, but the next Enter retries at once.

### Examples

**Arithmetic and conversions:** `1250'nin yüzde 18'i` → `1250*18/100`. The calculator only knows `+ - * / ( )`, so percentages become `/100` and `2^10` is written out as a product. Square roots and other functions are not supported and route to nothing.

**Time words are copied, not computed:** for reminders and events, the model copies the user's own time words (`yarın 9:00`, `in 2 hours`, `her gün 8:00`). Reminders and Calendar parse them with their own date parsers, so the model never has to know today's date.

## Settings

| Setting       | Default                     | Description                                                                |
| ------------- | --------------------------- | -------------------------------------------------------------------------- |
| `model`       | `Qwen/Qwen3-1.7B-GGUF:Q8_0` | Hugging Face `repo:quant` (`-hf`) or an absolute `.gguf` path (`-m`).      |
| `idleMinutes` | `5`                         | Unload the model after this long without use.                              |
| `fallback`    | `none`                      | When no tool fits: do nothing, or open Ollama with the text.               |
| `port`        | `39281`                     | Port of the managed server (127.0.0.1 only).                               |
| `binary`      | `llama-server`              | Name or absolute path of the llama.cpp server.                             |
| `serverUrl`   | empty                       | Use an llama-server you run yourself. Nothing is started or unloaded then. |

Settings are re-read every few seconds. Changing the model, port, binary or server URL restarts the server on the next use.

## Permissions

| Permission | Used for                                                               |
| ---------- | ---------------------------------------------------------------------- |
| `network`  | `fetch` to the local llama-server (`/health`, `/v1/chat/completions`). |
| `shell`    | `core.shell.spawn` to start and stop `llama-server`.                   |

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

The routing prompt is in English and handles Turkish and English input. It was not measured on Japanese input.

## Platform & Environment

| Platform        | Supported | Notes                                        |
| --------------- | --------- | -------------------------------------------- |
| Linux (X11)     | Yes       |                                              |
| Linux (Wayland) | Yes       |                                              |
| macOS           | Untested  | Needs `sh` and a llama.cpp build with Metal. |

## Requirements

| Requirement               | Install                                                                      |
| ------------------------- | ---------------------------------------------------------------------------- |
| llama.cpp                 | Arch/CachyOS: `pacman -S llama-cpp ggml-cuda` (or `ggml-vulkan`, `ggml-hip`) |
| A tool-calling GGUF model | Downloaded automatically on first use (default ~1.8 GB).                     |

## Accuracy

Qwen3 1.7B Q8_0 with this prompt, temperature 0, on an RTX 4070 Ti:

- 60 Turkish/English requests used while writing the prompt: 59–60 / 60 routed correctly.
- 30 requests written afterwards and never used for tuning: 29 / 30 picked the right tool. Some arguments come out imperfect, for example a Turkish reminder text rewritten in English, or a name dropped from an event title. The user sees the query before confirming it.
- Each answer takes about 0.15–0.25 s.

Three things made the difference. The examples are real chat turns (user → tool call → tool result). The closing turns carry no data: closing turns that restated results taught the model to answer weather and time questions itself, with made-up values. The rules are explicit, and Turkish argument hints are given.

## Cross-Extension Integration

### This extension can be called by other extensions

`capabilities.callable: true`. Public channels:

| Channel | Payload               | Returns                                                                                                 |
| ------- | --------------------- | ------------------------------------------------------------------------------------------------------- |
| `route` | `{ text: string }`    | `{ ok: true, data: { query, tool } \| { toolCalled, initialQuery } \| null }` or `{ ok: false, error }` |
| `eval`  | `ProviderEvalPayload` | `{ items: [] }` (loads the model, pushes the unload back)                                               |

The private `status` channel returns `{ state, baseUrl, managed, error? }` for debugging (IPC Explorer).

### This extension calls other extensions

None directly. Its output is omnibar text for Calculator, Weather, World Clock, Reminders and Calendar. With `fallback: ollama`, the shell opens `com.nuxy.ollama`.

## Manifest Reference

```json
{
  "id": "com.nuxy.ai-orchestrator",
  "name": "AI Orchestrator",
  "version": "2.0.0",
  "type": "orchestrator",
  "icon": "ai",
  "providerGlance": true,
  "permissions": ["network", "shell"],
  "capabilities": { "callable": true, "caller": false },
  "ipc": { "public": ["eval", "route"] },
  "entry": { "backend": "backend.ts", "settings": "settings.json" }
}
```
