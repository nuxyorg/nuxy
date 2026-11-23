<!-- cspell:words ahosts bağlantı dnsutils getent mdev neighbouring neighbours networksetup NOERROR NXDOMAIN resolv resolvectl synchronised Synchronised timedatectl virbr -->

# Network Doctor

> Finds out why the internet is slow or down. It checks the connection layer by layer, from your machine outward, and says in one sentence which layer is at fault and what to do about it.

> **Status: planned.** Only this README exists. See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0 (planned)
**ID:** `com.nuxy.network-doctor`
**Permissions:** `shell` `network` `storage`

---

## Overview

"The internet is slow" has many possible causes: a weak Wi-Fi signal, a router that drops packets, a DNS server that takes half a second per lookup, a provider outage, a captive portal, a VPN with a broken MTU, even a system clock that is off and makes every HTTPS site fail. Users usually guess and restart the router.

Network Doctor runs the checks a network engineer would run, in the right order, in about five seconds. It ends with a **diagnosis** (the first layer that fails, in plain words, with a concrete next step) and a **health score** (0–100), in the same style as Speed Test's score.

**Why it beats the alternatives:**

- **One sentence instead of numbers.** OS network panels show connected / not connected. Web speed tests show throughput, not causes.
- **Layered.** A single ping test cannot tell the router from the provider. Network Doctor compares the gateway with the internet, the system DNS with a public one, and IPv4 with IPv6, so it can say which one is at fault.
- **Runs offline.** It still works when the internet is down. That is exactly when you need it.
- **No new programs.** It uses what every Linux system has (`ip`, `ping`, `getent`), plus `nmcli` and `dig` when present.

---

## Extension Type

### `tool`

Opening the tool starts the checks immediately: they are light (a few dozen pings and DNS lookups, a few kB of data). Each row fills in as its check finishes.

### `provider`

Typing `internet`, `network`, `wifi`, `dns`, `ağ`, `bağlantı` or `ネットワーク` in the omnibar offers **Diagnose the connection**. The provider does no network work itself: it only offers to open the tool.

---

## Usage

### Activation

- Select **Network Doctor** in the tool list, or choose the provider suggestion.
- A deeplink also opens it: `nuxy://com.nuxy.network-doctor`. A `nuxy://com.nuxy.network-doctor/watch` path for watch mode is planned for phase 3.

### Layout

- **Left: the verdict.** A ring with the health score, the grade (Great / Good / Average / Poor / Offline) and the one-sentence diagnosis under it.
- **Right: the checks.** One row per check, with its status (running, pass, warn, fail, skipped) and a short value (`8.1 ms · 0 % loss`). The selected row expands into a properties panel with the raw numbers and what they mean.

### Checks

They run in this order. Within a stage, checks that do not depend on each other run in parallel. A failed stage still lets later stages run when that can tell more. If the gateway does not answer ping but HTTPS works, the router simply ignores ping.

| #   | Stage    | Check               | How                                                                                                                                    | Pass                                                 | Warn                                                               | Fail                                                                        |
| --- | -------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| 1   | Local    | **Interface**       | `ip -j route show default` → `dev`, then `ip -j addr show <dev>`                                                                       | Default route and an address                         | Several default routes with the same metric                        | No default route / no address                                               |
| 2   | Local    | **Link**            | Ethernet: speed and duplex from `/sys/class/net/<dev>/speed`. Wi-Fi: `nmcli -t -f IN-USE,SSID,SIGNAL,CHAN,FREQ,RATE,SECURITY dev wifi` | Signal ≥ 60 %, Ethernet ≥ 1000 Mb/s                  | Signal 40–59 %, 2.4 GHz channel with ≥ 5 neighbours, link 100 Mb/s | Signal < 40 %                                                               |
| 3   | Local    | **Clock**           | `timedatectl show -p NTPSynchronized -p TimeUSec`                                                                                      | Synchronised                                         | Not synchronised, offset unknown                                   | — (used to explain TLS failures)                                            |
| 4   | Local    | **VPN / proxy**     | Default route through `wg*`, `tun*`, `tailscale*`, `proton*`; `HTTP(S)_PROXY` in the environment                                       | —                                                    | Shown as context ("through WireGuard")                             | —                                                                           |
| 5   | Router   | **Gateway**         | `ping -n -c 20 -i 0.2 -W 1 <gateway>`                                                                                                  | Loss 0 %, median ≤ 5 ms (Ethernet) / ≤ 15 ms (Wi-Fi) | Loss ≤ 2 %, or jitter > 10 ms                                      | Loss > 2 %, or no reply while the internet also fails                       |
| 6   | DNS      | **System resolver** | 5 lookups of random, uncached names (see [DNS method](#dns-method)), timed                                                             | Median ≤ 60 ms, no failure                           | ≤ 150 ms                                                           | > 150 ms, or failures                                                       |
| 7   | DNS      | **Public resolver** | The same names via `1.1.1.1` (`dig @1.1.1.1`, or skipped without `dig`)                                                                | —                                                    | —                                                                  | Used for comparison only                                                    |
| 8   | Internet | **Reachability**    | `ping -n -c 20 -i 0.2 -W 1 1.1.1.1`                                                                                                    | Loss 0 %, median ≤ 40 ms                             | Loss ≤ 1 %, median ≤ 100 ms                                        | Loss > 1 % or median > 100 ms                                               |
| 9   | Internet | **HTTPS**           | `fetch('https://1.1.1.1/cdn-cgi/trace')` and a named host, timed                                                                       | < 400 ms                                             | < 1 s                                                              | Error (with the TLS / DNS / timeout cause)                                  |
| 10  | Internet | **Captive portal**  | `fetch('http://cp.cloudflare.com/', { redirect: 'manual' })` must be `204`                                                             | 204                                                  | —                                                                  | Any other answer: "sign in to this network"                                 |
| 11  | Internet | **IPv6**            | Global IPv6 address present, then `fetch('https://[2606:4700:4700::1111]/cdn-cgi/trace')`                                              | Works                                                | No IPv6 (informational)                                            | Address present but unreachable (breaks some sites, slows "happy eyeballs") |
| 12  | Path     | **MTU**             | Binary search with `ping -M do -s <n> -c 1 -W 1 1.1.1.1` between 1200 and 1472                                                         | ≥ 1472 (MTU 1500)                                    | 1400–1471 (VPN, PPPoE: normal)                                     | < 1400                                                                      |

The thresholds live in one table in `utils/thresholds.ts`, so they are easy to tune.

### DNS method

`getent ahosts example.com` measures the **cache** of `systemd-resolved` after the first run, not the DNS server. Each run therefore resolves names that cannot be cached: `nd-<random>.cloudflare.com` and `nd-<random>.wikipedia.org`. These are NXDOMAIN answers that need a full lookup at the upstream resolver, are never cached, and touch no one's server but the domain's authoritative DNS. The system resolver is timed through `getent` (what applications use). The public resolver goes through `dig +tries=1 +time=2 @1.1.1.1` when `dig` is installed. The DNS servers in use come from `resolvectl dns` or `/etc/resolv.conf`.

### Diagnosis

The verdict is the first rule that matches, in this order. Each rule has a message and a next step:

| Rule                                                            | Message (en)                                                     | Next step                                                                     |
| --------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| No interface / no address                                       | "You are not connected to any network."                          | Shows Wi-Fi networks (Ctrl+K → Quick Settings)                                |
| Captive portal                                                  | "This network wants you to sign in."                             | Enter opens the portal page                                                   |
| Clock not synchronised and HTTPS fails with a certificate error | "Your system clock is wrong, so secure sites fail."              | `timedatectl set-ntp true` (shown, not run)                                   |
| Wi-Fi signal < 40 %                                             | "Wi-Fi signal is weak (28 %)."                                   | "Move closer to the router or use the 5 GHz network."                         |
| Gateway loss > 2 %                                              | "Your router is dropping packets (6 %)."                         | "Restart the router. If it continues, check the cable or Wi-Fi interference." |
| Gateway fine, internet loss/latency bad                         | "The router is fine, but the connection beyond it is not."       | "Likely a provider problem. Check your provider's status page."               |
| System DNS fails, public DNS works                              | "Your DNS server is not answering."                              | "Switch to 1.1.1.1 or 9.9.9.9 in the network settings."                       |
| System DNS ≥ 3× slower than public DNS                          | "Your DNS server is slow (420 ms per lookup, 1.1.1.1: 12 ms)."   | Same                                                                          |
| HTTPS fails, ping works                                         | "Secure connections fail (TLS / proxy)."                         | Names the proxy variable or VPN if one is set                                 |
| IPv6 broken                                                     | "IPv6 is configured but does not work; some sites will be slow." | "Disable IPv6 on this connection or ask your provider."                       |
| MTU < 1400                                                      | "Packets larger than N bytes are dropped (MTU)."                 | "Lower the MTU of the VPN interface to N + 28."                               |
| All pass                                                        | "Everything looks healthy."                                      | Ctrl+K → Speed Test                                                           |

When the gateway does not answer ping but every check after it passes, the gateway row says "router ignores ping". That is not counted as a fault.

### Health score

The score uses Speed Test's method (`metricScore`: 100 at the "great" threshold, 75 at "good", 50 at "average", 0 at the zero point; half mean, half worst):

- **Connectivity** (gateway loss, internet loss), weight ×2: loss dominates the experience.
- **Latency** (gateway median, internet median, jitter).
- **DNS** (system resolver median).
- **Hygiene** (IPv6 broken −10, MTU < 1400 −10, Wi-Fi signal), as deductions.

Offline gives a score of 0 and the grade "Offline".

### States

| State          | What shows                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------ |
| Running        | Rows switch from shimmer to values as checks finish. The ring shows progress, as in Speed Test   |
| Done           | Score, grade, verdict                                                                            |
| Offline        | Grade "Offline", the verdict for the failing local check, and no internet rows (skipped, greyed) |
| A tool missing | The row says "needs `nmcli`" with Ctrl+K → install via Package Manager                           |
| Cancelled      | Closing the tool cancels running commands (`kill` on spawned pings)                              |

### Keyboard Shortcuts

| Key            | Action                                                          |
| -------------- | --------------------------------------------------------------- |
| `Enter`        | Run the checks again (or run the selected row's next step)      |
| `↑` `↓`        | Move between checks (hold to repeat)                            |
| `Ctrl` `C`     | Copy a plain-text report, with IP addresses masked by default   |
| `Ctrl` `⇧` `C` | Copy the report with addresses (for your own admin)             |
| `Ctrl` `K`     | Menu: Speed Test, Quick Settings (Wi-Fi), open network settings |

### Examples

**Example 1 — Slow page loads:** system DNS 380 ms, public DNS 11 ms. Verdict: "Your DNS server is slow …". Score 62 (Average).

**Example 2 — Hotel Wi-Fi:** the captive portal check gets a 302 to a login page. Enter opens it in the browser.

**Example 3 — Video calls stutter:** gateway loss 0 %, internet loss 0 %, but jitter to the gateway is 35 ms on 2.4 GHz with 9 neighbouring networks on channel 6. Verdict: "Wi-Fi is congested on channel 6. Use the 5 GHz network."

---

## Settings

| Key             | Type   | Default                         | Description                                                                 |
| --------------- | ------ | ------------------------------- | --------------------------------------------------------------------------- |
| `pingTarget`    | text   | `1.1.1.1`                       | Host for the internet, MTU and public DNS checks (e.g. `9.9.9.9` for Quad9) |
| `dnsDomains`    | text   | `cloudflare.com, wikipedia.org` | Domains under which the random names are resolved                           |
| `keepHistory`   | toggle | `true`                          | Keep the last 30 reports for comparison                                     |
| `maskAddresses` | toggle | `true`                          | Mask IP and MAC addresses in copied reports                                 |

---

## Permissions

| Permission | Used for                                                            |
| ---------- | ------------------------------------------------------------------- |
| `shell`    | `ip`, `ping`, `nmcli`, `getent`, `dig`, `timedatectl`, `resolvectl` |
| `network`  | The HTTPS, captive portal and IPv6 checks (`fetch`)                 |
| `storage`  | Report history                                                      |

---

## Privacy & Safety

- **Endpoints contacted:** `1.1.1.1` (or the configured target), `cp.cloudflare.com`, the configured DNS domains, and the gateway. Nothing else.
- Random DNS labels contain no identifiers.
- **Reports** mask private data by default: IPv4/IPv6 addresses become `A.B.C.D` / `xxxx::xxxx`, MAC addresses and SSIDs are masked.
- **History** stays local (`core.storage`) and is never sent anywhere.
- **No changes to the system.** Commands that would change something (`timedatectl set-ntp true`, DNS changes) are only shown, with a copy action.

---

## Performance

- **A full run** takes about 5 s, bounded by the two 20-packet pings in parallel (4 s) and the MTU search (≤ 9 probes).
- **Data:** under 50 kB.
- `core.shell.exec` has no timeout of its own, so every command gets one: `ping -W 1`, `dig +time=2 +tries=1`. A watchdog kills a spawned command after 10 s.
- **Nothing runs in the background,** and nothing runs while the tool is closed.

---

## Localization

| Locale | Language          |
| ------ | ----------------- |
| `en`   | English (default) |
| `tr`   | Turkish           |
| `ja`   | Japanese          |

---

## Platform & Environment

| Platform              | Supported | Notes                                                                                |
| --------------------- | --------- | ------------------------------------------------------------------------------------ |
| Linux (X11 / Wayland) | Yes       |                                                                                      |
| macOS                 | Later     | `route -n get default`, `networksetup`, `scutil --dns`, `ping -D` instead of `-M do` |

- **Interface choice:** Docker / libvirt bridges (`docker0`, `br-*`, `virbr*`) and `veth*` are never chosen. The interface comes from the default route.
- **Without NetworkManager** the Wi-Fi check reads `/proc/net/wireless` (signal only), or is skipped.

---

## Requirements

| Requirement                 | Notes                                               |
| --------------------------- | --------------------------------------------------- |
| `iproute2` (`ip`)           | All mainstream distributions                        |
| `iputils` (`ping`)          | Unprivileged ICMP (default on modern distributions) |
| `glibc` (`getent`)          | Always present                                      |
| NetworkManager (`nmcli`)    | Optional: Wi-Fi details                             |
| `bind` / `dnsutils` (`dig`) | Optional: public resolver comparison                |

---

## Cross-Extension Integration

- **Speed Test:** Ctrl+K → Speed Test. The two reports appear side by side in history (planned).
- **Quick Settings:** Ctrl+K → Wi-Fi networks when not connected (`openTool('com.nuxy.quick-settings', 'wifi')`).
- **Package Manager:** "install `nmcli` / `dig`" actions (`openTool('com.nuxy.packages', 'networkmanager bind')`).

---

## Architecture

```
network-doctor/
  manifest.json  settings.json  backend.ts  controller.ts  frontend.ts
  nuxy-tool-network-doctor.ts  types.ts
  utils/
    parse-ip.ts         ip -j route/addr → Interface
    parse-ping.ts       iputils summary → { sent, received, min, avg, max, mdev }
    parse-nmcli.ts      nmcli -t (escaped ':') → WifiInfo, neighbours per channel
    parse-dig.ts        dig +stats → query time, status
    checks.ts           the check table: id, stage, deps, run(ctx) → CheckResult
    runner.ts           runs stages, parallel within a stage, cancellation
    diagnose.ts         CheckResult[] → Verdict (ordered rules)
    score.ts            → HealthScore (shared metricScore)
    report.ts           → plain text, with masking
    thresholds.ts
  locales/ en.json tr.json ja.json
  tests/
```

- **Types:** `CheckId`, `CheckStatus = 'running' | 'pass' | 'warn' | 'fail' | 'skipped'`, `CheckResult { id, status, value, details: Record<string, string | number>, error? }`, `Verdict { rule, params, nextStep? }`, `RunSnapshot { status, results, verdict, score, startedAt, finishedAt }`.
- **IPC (private):** `run` → snapshot; `status` → snapshot (polled every 200 ms while running, as in Speed Test); `cancel`; `history`; `clearHistory`. Public: `eval` for the provider.
- **Shared code:** `median`, `jitter`, `metricScore` and `gradeOf` move from Speed Test to `extensions/shared/measure.ts` (AGENTS.md §6) when this extension is built. Both extensions then import from there.

---

## Implementation Phases

| Phase | Scope                                                                                                                                                                      | Done when                                                                                                        |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1     | Interface, gateway, system DNS, internet ping, HTTPS, captive portal; diagnosis, score, copy report                                                                        | A run on Ethernet, Wi-Fi and offline gives the right verdict (manual check), and all parsers pass their fixtures |
| 2     | Wi-Fi details and channel congestion, public DNS comparison, IPv6, MTU, clock, VPN / proxy context; history                                                                | Each verdict rule has a test case                                                                                |
| 3     | **Watch mode:** ping the gateway and the internet every second for up to 10 minutes and chart drops. This catches intermittent Wi-Fi dropouts that a 5-second check misses | A simulated 3-second outage shows in the timeline                                                                |

---

## Test Plan

- **Parsers:** fixtures recorded from real machines (with addresses replaced):
  - `ip -j`: Ethernet, Wi-Fi, no default route, two default routes, WireGuard.
  - `ping`: all replies, partial loss, 100 % loss, "Network is unreachable".
  - `nmcli`: escaped `\:` in SSIDs, no Wi-Fi device.
  - `dig`: NOERROR, NXDOMAIN, timeout.
- **`diagnose.ts`:** one case per rule, plus ordering ("captive portal beats weak Wi-Fi") and "router ignores ping".
- **`score.ts`:** perfect, offline, bufferbloat-like jitter, broken IPv6.
- **Runner:** stage ordering, parallelism, cancellation kills spawned commands, the 10 s watchdog, a missing command → `skipped` with a reason.
- **Report masking:** no IPv4, IPv6 or MAC address survives in the default copy.
- **Controller:** row states, verdict text, key actions (`activeOn`).

---

## Open Questions

- Should watch mode notify when the connection drops while the tool is closed? That needs a background listener. NetworkManager's D-Bus `StateChanged` signal is event-driven (no polling), so it could be cheap enough.
- Should IPv6 be scored or stay informational?

---

## Manifest Reference (planned)

```json
{
  "id": "com.nuxy.network-doctor",
  "name": "Network Doctor",
  "version": "0.1.0",
  "type": "tool",
  "category": "system",
  "icon": "globe",
  "permissions": ["shell", "network", "storage"],
  "capabilities": { "callable": true, "caller": false },
  "ipc": {
    "public": ["eval"],
    "samples": { "eval": { "text": "internet" } }
  },
  "entry": {
    "backend": "backend.ts",
    "frontend": "frontend.ts",
    "element": "nuxy-tool-network-doctor",
    "settings": "settings.json"
  },
  "locales": { "default": "en", "supported": ["en", "tr", "ja"] }
}
```
