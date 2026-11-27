<!-- cspell:words ahosts sparkline bağlantı dnsutils getent mdev neighbouring neighbours networksetup NOERROR NXDOMAIN resolv resolvectl synchronised Synchronised timedatectl virbr -->

# Network Doctor

> Finds out why the internet is slow or down. It checks the connection layer by layer, from your machine outward, and says in one sentence which layer is at fault and what to do about it.

> **Status: phases 1 and 2 done (0.1.0).** Phase 3 (watch mode) is planned; it needs the `nuxy-sparkline` component. See [`docs/extension-roadmap.md`](../../docs/extension-roadmap.md).

**Type:** `tool` (+ `provider`)
**Version:** 0.1.0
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

- **Left: the list.** A **Summary** row first (score and grade), then one row per check with its status (running, pass, warn, fail, skipped) and a short value (`8.1 ms · 0 % loss`), and last an **Earlier results** row when there are any.
- **Right: the selected row.** For Summary: a ring colored by grade (green → amber → red) with a mark in the middle (✓, ⚠, !, or Wi-Fi off), the health score, the grade (Great / Good / Average / Poor / Offline), and the one-sentence diagnosis. For Earlier results: past runs with their score and diagnosis. For a check: a properties panel with its raw numbers and what they mean.

### Checks

They are listed in this order. They run in three waves (`WAVES` in `utils/runner.ts`): the local checks first (everything needs the interface), then the router, DNS and internet stages together (so the two 4-second pings overlap), then the MTU search (it needs the internet check). Within a wave, checks run in parallel; a check waits only for its declared `deps`. A failed check still lets later checks run when that can tell more. If the gateway does not answer ping but the internet check passes, the router simply ignores ping.

| #   | Stage    | Check               | How                                                                                                                                    | Pass                                                 | Warn                                                               | Fail                                                  |
| --- | -------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------- |
| 1   | Local    | **Interface**       | `ip -j route show default` → `dev`, then `ip -j addr show <dev>`                                                                       | Default route and an address                         | Several default routes with the same metric                        | No default route / no address                         |
| 2   | Local    | **Link**            | Ethernet: speed and duplex from `/sys/class/net/<dev>/speed`. Wi-Fi: `nmcli -t -f IN-USE,SSID,SIGNAL,CHAN,FREQ,RATE,SECURITY dev wifi` | Signal ≥ 60 %, Ethernet ≥ 1000 Mb/s                  | Signal 40–59 %, 2.4 GHz channel with ≥ 5 neighbours, link 100 Mb/s | Signal < 40 %                                         |
| 3   | Local    | **Clock**           | `timedatectl show -p NTPSynchronized -p TimeUSec`                                                                                      | Synchronised                                         | Not synchronised, offset unknown                                   | — (used to explain TLS failures)                      |
| 4   | Local    | **VPN / proxy**     | `ip -j route get <target>` (or the default route) through `wg*`, `tun*`, `tailscale*`, `proton*`; proxy variable names (never values)  | —                                                    | Shown as context ("through WireGuard")                             | —                                                     |
| 5   | Router   | **Gateway**         | `ping -n -c 20 -i 0.2 -W 1 <gateway>`                                                                                                  | Loss 0 %, median ≤ 5 ms (Ethernet) / ≤ 15 ms (Wi-Fi) | Loss ≤ 2 %, or jitter > 10 ms                                      | Loss > 2 %, or no reply while the internet also fails |
| 6   | DNS      | **System resolver** | 5 lookups of random, uncached names (see [DNS method](#dns-method)), timed                                                             | Median ≤ 60 ms, no failure                           | ≤ 150 ms                                                           | > 150 ms, or failures                                 |
| 7   | DNS      | **Public resolver** | The same names via `1.1.1.1` (`dig @1.1.1.1`, or skipped without `dig`)                                                                | —                                                    | —                                                                  | Used for comparison only                              |
| 8   | Internet | **Reachability**    | `ping -n -c 20 -i 0.2 -W 1 1.1.1.1`                                                                                                    | Loss 0 %, median ≤ 40 ms                             | Loss ≤ 1 %, median ≤ 100 ms                                        | Loss > 1 % or median > 100 ms                         |
| 9   | Internet | **HTTPS**           | `fetch('https://1.1.1.1/cdn-cgi/trace')` and `https://cloudflare.com/cdn-cgi/trace`, timed (5 s limit each)                            | < 400 ms                                             | < 1 s                                                              | Error (with the TLS / DNS / timeout cause)            |
| 10  | Internet | **Captive portal**  | `fetch('http://cp.cloudflare.com/', { redirect: 'manual' })` must be `204`                                                             | 204                                                  | —                                                                  | Any other answer: "sign in to this network"           |
| 11  | Internet | **IPv6**            | Global IPv6 address present, then `fetch('https://[2606:4700:4700::1111]/cdn-cgi/trace')`                                              | Works                                                | Address present but unreachable (informational, not scored)        | — (no IPv6 is "skipped", not a fault)                 |
| 12  | Path     | **MTU**             | `ping -M do -s <n> -c 1 -W 1 1.1.1.1` for 9 common sizes in parallel, plus the size a router reports (`mtu = N`)                       | ≥ 1472 (MTU 1500)                                    | 1400–1471 (VPN, PPPoE: normal)                                     | < 1400                                                |

The thresholds live in one table in `utils/thresholds.ts`, so they are easy to tune.

A program that is not installed never crashes a check: it is skipped and its row says "Needs `dig`" (exit code 127 of `sh` / `timeout`). Ctrl+K then offers to install it through the Package Manager (`nmcli` → `networkmanager`, `dig` → `bind`). On Wi-Fi without `nmcli`, the link check reads the signal from `/proc/net/wireless` first.

### DNS method

`getent ahosts example.com` measures the **cache** of `systemd-resolved` after the first run, not the DNS server. Each run therefore resolves names that cannot be cached: `nd-<random>.cloudflare.com` and `nd-<random>.wikipedia.org`. These are NXDOMAIN (or empty NOERROR) answers that need a full lookup at the upstream resolver, are never cached, and touch no one's server but the domain's authoritative DNS.

- **System resolver:** 5 lookups in parallel with `timeout 3 getent ahosts <name>` (what applications use). Each lookup is timed by its own process. Exit code 124 (timed out) or a killed process is a failure; any other exit code is an answer (2 = no such name).
- **Public resolver:** 5 lookups in parallel with `dig +tries=1 +time=2 +noall +comments +stats @1.1.1.1 <name> A`, using `dig`'s own query time, when `dig` is installed. It uses other random names than the system check, so 1.1.1.1 cannot answer from a cache the system lookups just filled.
- The DNS servers in use come from `resolvectl dns` (the default interface's servers, else the global ones) or `/etc/resolv.conf`.

### Diagnosis

The verdict is the first rule that matches, in this order. Each rule has a message and a next step:

| Rule                                                            | Message (en)                                                     | Next step                                                                     |
| --------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| No interface / no address                                       | "You are not connected to any network."                          | Shows Wi-Fi networks (Ctrl+K → Quick Settings)                                |
| Captive portal                                                  | "This network wants you to sign in."                             | Ctrl+Enter opens the portal page                                              |
| Clock not synchronised and HTTPS fails with a certificate error | "Your system clock is wrong, so secure sites fail."              | `timedatectl set-ntp true` (shown, not run)                                   |
| Wi-Fi signal < 40 %                                             | "Wi-Fi signal is weak (28 %)."                                   | "Move closer to the router or use the 5 GHz network."                         |
| Gateway loss > 2 %                                              | "Your router is dropping packets (6 %)."                         | "Restart the router. If it continues, check the cable or Wi-Fi interference." |
| 2.4 GHz, ≥ 5 networks on the channel, gateway jitter > 10 ms    | "Wi-Fi is congested on channel 6 (9 networks nearby)."           | "Use the 5 GHz network."                                                      |
| Gateway fine, internet loss/latency bad                         | "The router is fine, but the connection beyond it is not."       | "Likely a provider problem. Check your provider's status page."               |
| System DNS: ≥ half the lookups fail, public DNS works           | "Your DNS server is not answering."                              | "Switch to 1.1.1.1 or 9.9.9.9 in the network settings."                       |
| System DNS not "pass" and ≥ 3× slower than public DNS           | "Your DNS server is slow (420 ms per lookup, 1.1.1.1: 12 ms)."   | Same                                                                          |
| HTTPS fails, ping works                                         | "Secure connections fail (TLS / proxy)."                         | Names the proxy variable or VPN if one is set                                 |
| IPv6 broken                                                     | "IPv6 is configured but does not work; some sites will be slow." | "Disable IPv6 on this connection or ask your provider."                       |
| MTU < 1400                                                      | "Packets larger than N bytes are dropped (MTU)."                 | "Lower the MTU of the VPN interface to N + 28."                               |
| Any other failed check                                          | "A check found a problem: System DNS."                           | "The System DNS row has the details."                                         |
| No failure (warnings such as MTU 1492 on PPPoE are fine)        | "Everything looks healthy."                                      | Ctrl+K → Speed Test                                                           |

When the gateway does not answer ping but the internet check passes, the gateway row says "router ignores ping". That is not counted as a fault (nor as loss in the score).

Without `dig` there is nothing to compare with: system DNS that fails on speed alone (> 150 ms) still gives "Your DNS server is slow (N ms per lookup)."

### Health score

The score uses Speed Test's method (`metricScore`: 100 at the "great" threshold, 75 at "good", 50 at "average", 0 at the zero point; half mean, half worst):

- **Connectivity** (gateway loss 0 / 1 / 2 / 10 %, internet loss 0 / 0.5 / 1 / 10 %), each counted twice: loss dominates the experience.
- **Latency:** gateway median (Ethernet 5 / 10 / 20 / 100 ms, Wi-Fi 15 / 30 / 60 / 300 ms), internet median (40 / 70 / 100 / 400 ms), the worse jitter of the two (5 / 10 / 20 / 80 ms).
- **DNS:** system resolver median (60 / 100 / 150 / 1000 ms), scaled by the share of lookups that answered.
- **HTTPS:** the slower of the two requests (400 / 700 / 1000 / 5000 ms); an error scores 0.
- **Hygiene deductions:** MTU < 1400 −10, Wi-Fi signal < 40 % −15, < 60 % −5.
- **IPv6 is informational and not scored.**
- A router that ignores ping and skipped checks (no `dig`, no IPv6) are left out.

Offline (no interface, or 100 % internet loss and HTTPS failing) gives a score of 0 and the grade "Offline".

### States

| State          | What shows                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------ |
| Running        | Rows switch from shimmer to values as checks finish. The ring shows the share of finished checks |
| Done           | Score, grade, verdict                                                                            |
| Offline        | Grade "Offline", the verdict for the failing local check, and no internet rows (skipped, greyed) |
| A tool missing | The row says "Needs `nmcli`" with Ctrl+K → install via Package Manager                           |
| Cancelled      | Closing the tool cancels running commands (`kill` on spawned pings)                              |

### Keyboard Shortcuts

| Key            | Action                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Ctrl` `R`     | Run the checks again; stops a running check                                                                              |
| `Ctrl` `Enter` | The verdict's next step: open the sign-in page (captive portal) or copy the fix command (clock, MTU). Never starts a run |
| `↑` `↓`        | Move between Summary, the checks and Earlier results (hold to repeat); the selected row shows on the right               |
| `Enter` / `→`  | Focus the right panel, only when it overflows (e.g. a long history); otherwise the key does nothing and is not shown     |
| `↑` `↓`        | With the right panel focused: scroll it                                                                                  |
| `←` / `Esc`    | Back to the list                                                                                                         |
| `Ctrl` `C`     | Copy a plain-text report, with IP / MAC addresses and the Wi-Fi name masked by default (setting `maskAddresses`)         |
| `Ctrl` `⇧` `C` | Copy the report with addresses (for your own admin)                                                                      |
| `Ctrl` `K`     | Menu: Speed Test, Wi-Fi networks (Quick Settings), install missing programs, copy report, clear history (hold `Del`)     |

Opening the tool starts a run, unless the last one finished less than a minute ago (coming back from Speed Test shows it). Closing the tool cancels a running check.

### Examples

**Example 1 — Slow page loads:** system DNS 380 ms, public DNS 11 ms. Verdict: "Your DNS server is slow …". Score 62 (Average).

**Example 2 — Hotel Wi-Fi:** the captive portal check gets a 302 to a login page. Ctrl+Enter opens it in the browser.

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

- **Endpoints contacted:** `1.1.1.1` (or the configured target), `cloudflare.com` (HTTPS by name), `cp.cloudflare.com` (captive portal), `2606:4700:4700::1111` (only when the machine has a global IPv6 address), the configured DNS domains, and the gateway. Nothing else.
- **Proxy variables:** only their names are read (`env | cut -d= -f1`), never their values, which can hold credentials.
- Random DNS labels contain no identifiers.
- **Reports** mask private data by default: IPv4/IPv6 addresses become `A.B.C.D` / `xxxx::xxxx`, MAC addresses and SSIDs are masked.
- **History** stays local (`core.storage`) and is never sent anywhere.
- **No changes to the system.** Commands that would change something (`timedatectl set-ntp true`, DNS changes) are only shown, with a copy action.

---

## Performance

- **A full run** takes about 5 s (measured on the development machine), bounded by the two 20-packet pings in parallel (4 s) and the MTU probes (9 in parallel, ≤ 1 s, plus one when a router reports its MTU).
- **Data:** under 50 kB.
- `core.shell.exec` has no timeout of its own, so every command gets one: `ping -W 1`, `dig +time=2 +tries=1`, `timeout 3 getent`. Commands run through `core.shell.spawn` (`sh -c 'exec "$0" "$@" 2>&1' <cmd> <args…>`: arguments are passed separately, never parsed by a shell), so a watchdog can kill any of them after 10 s and cancelling kills them all.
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

- **Speed Test:** Ctrl+K → Speed Test. Showing the two reports side by side in history is still planned.
- **Quick Settings:** Ctrl+K → Wi-Fi networks when not connected (`openTool('com.nuxy.quick-settings', 'wifi')`).
- **Package Manager:** "install `nmcli` / `dig`" actions (`openTool('com.nuxy.packages', 'networkmanager bind')`).

---

## Architecture

```
network-doctor/
  manifest.json  settings.json  backend.ts  controller.ts  frontend.ts
  nuxy-tool-network-doctor.ts  types.ts
  utils/
    parse-ip.ts         ip -j route/addr/route get → routes, addresses, interface kind
    parse-ping.ts       iputils output → { sent, received, lossPct, rtts, min, avg, max, mdev, mtuHint }
    parse-nmcli.ts      nmcli -t (escaped ':') → Wi-Fi list, neighbours per channel; /proc/net/wireless
    parse-dig.ts        dig +stats → query time, status, timeout
    parse-system.ts     timedatectl, resolvectl, resolv.conf, proxy variable names
    checks.ts           the check table: id, stage, deps, skip(results), run(ctx) → outcome
    runner.ts           the waves and check context for the shared runner, then reconcile
    diagnose.ts         CheckResult[] → Verdict (ordered rules)
    score.ts            → HealthScore (shared metricScore / combineScores)
    report.ts           → plain text, with masking
    settings.ts         settings validation (the ping target never starts with '-')
    thresholds.ts
    ipc.ts
  locales/ en.json tr.json ja.json
  tests/  one file per module; fixtures/ holds recorded command output (addresses replaced)
```

- **Types:** `CheckId`, `CheckStatus = 'running' | 'pass' | 'warn' | 'fail' | 'skipped'`, `CheckResult { id, status, details: Record<string, string | number | boolean | null>, reason?, error? }`, `Verdict { rule, params, nextStep? }`, `RunSnapshot { status, results, verdict, score, startedAt, finishedAt, error }`. The backend returns raw values only; the controller formats the short row text (`value`) in the user's language.
- **IPC (private):** `run` → snapshot; `status` → `{ run, history, maskAddresses }` (polled every 200 ms while running, as in Speed Test); `cancel`; `clearHistory`; `openPortal` (opens only the portal URL the finished run found; the payload is ignored). Public: `eval` for the provider, `open` (its `execute` target, returns `{ toolId }`) and `diagSummary` for the PC Health hub: the latest verdict and score. It never starts a run (`extensions/shared/diag-summary.ts`).
- **Shared code:** `median`, `jitter`, `metricScore`, `gradeOf` and `combineScores` live in `extensions/shared/measure.ts` (AGENTS.md §6). Speed Test and Network Doctor import them from there; the `nxt` bundles inline them. The command wrapper (`shell-exec.ts`), the wave runner and results reader (`check-runner.ts`), the run lifecycle and history (`run-session.ts`) and the status polling (`run-view.ts`) are shared with PC Health and Speed Test the same way.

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

## Decisions (0.1.0)

- **IPv6 is informational and not scored.** A broken IPv6 is a warning and still gets its own verdict, but never changes the score.
- **No background notifications.** Nothing listens while the tool is closed in this version, not even NetworkManager's D-Bus `StateChanged`.
- **Waves instead of strict stages,** so a run stays near 5 s (see Checks).
- **MTU:** 9 common sizes in parallel instead of a binary search. A lost probe costs the whole `-W 1`, so a sequential search took up to 4 s on a PPPoE line. The result is "at least N"; a size a router reports is verified exactly.
- **"DNS not answering"** needs at least half the lookups to fail. One lost lookup out of five on a busy local resolver is not that.
- **HTTPS by name** uses `cloudflare.com`, whatever the ping target, as `/cdn-cgi/trace` exists there.
- **Ctrl+Enter** runs the next step only when it is a local, safe one: opening the portal page or copying a command. Opening another tool (Wi-Fi networks, Speed Test) is in the Ctrl+K menu.
- **Interface kind** comes from the name (`wl*` Wi-Fi, VPN prefixes, else Ethernet), as in the README's VPN rule.
- **"Open network settings"** is not in the menu: it depends on the desktop (GNOME, KDE…). Wi-Fi networks go through Quick Settings.

## Open Questions

- Phase 3 watch mode: should it notify when the connection drops while the tool is closed? That needs a background listener. NetworkManager's D-Bus `StateChanged` signal is event-driven (no polling), so it could be cheap enough. Not in 0.1.0 (see Decisions).

---

## Manifest Reference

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
    "public": ["eval", "open"],
    "samples": { "eval": { "text": "internet" }, "open": {} }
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
