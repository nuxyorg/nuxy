# 08-update (in the existing `com.nuxy.packages`)

- **`buildUpdateScript(kind)`** (`extensions/packages/utils/terminal.ts`):
  - **`system`:** `cachy-update`, falling back to `arch-update`, then `yay -Syu`, then `paru -Syu`, then `sudo pacman -Syu`. Detection happens in the script with `command -v`.
  - **`firmware`:** `fwupdmgr refresh; fwupdmgr get-updates && fwupdmgr update`.
  - **`flatpak`:** `flatpak update` (only if flatpak is installed).
- **Backend:**
  - A public `update` channel that uses `runInTerminal`, with the same `$1` prompt structure.
  - Registered as a provider (`providerGroup: actions`). Keywords `güncelle/update/upgrade/yükselt/sistem güncelle/firmware/flatpak` → 3 items.
  - The subtitle names the tool: "cachy-update — Arch news, pacnew, kernel reboot check".
- **Inside the tool:**
  - The `@updates` view header shows "N updates · Update all", wired to the Ctrl+K "Update system" item.
  - In `@updates`, multi-select plus Enter updates **only the selected ones** (`yay -S --needed` + targets). Partial upgrades are risky on Arch, so a warning alert is shown and the default is "Update all".
- **Glance:** when `checkupdates` is cached, "12 updates". It is computed lazily at most once per hour, with no auto-checking.
- **Tests:** script generation for each helper, keyword matching, the update channel, and the partial-update warning state.
