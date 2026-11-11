# 03-quick-settings (`com.nuxy.quick-settings`, category system)

## Surfaces

- **Inline (action provider):**
  - A keyword is enough for a single toggle item: "Night light: Off → On". Enter applies it with no confirmation.
  - Keywords (TR/EN, diacritic-insensitive):
    - gece ışığı/night light
    - rahatsız etme/dnd/bildirim
    - karanlık/dark
    - performans/dengeli/tasarruf/power mode
    - uçak/airplane
    - wifi
    - bluetooth
    - ses/volume
    - mikrofon/mic
  - `ses 40` → "Volume 40%", and Enter sets it.
  - `wifi ev` → "Connect to: EvAğı", from the known networks.
- **Tool:** the panel.
- **Ctrl+K:** sections, refresh, open GNOME settings for the relevant page (`gnome-control-center wifi|bluetooth|sound|power`).
- **Glance:** none.

## Tool layout (two panels)

- **Left list, with section headers:**
  - **Quick:** Wi-Fi, Bluetooth, Airplane mode, Night light, Do not disturb, Dark style, Idle lock. Each row has an On/Off tag, and Enter/Space toggles it.
  - **Power mode:** Power saver / Balanced / Performance (radio), from `powerprofilesctl list`.
  - **Sound output:** devices (radio). The default device row shows a volume bar.
  - **Microphone:** the same.
  - **Wi-Fi networks:** signal bars, lock icon, connected/known tags.
  - **Bluetooth devices:** paired devices, connected state, battery.
- **Right panel:**
  - **Wi-Fi:** SSID, signal %, frequency/channel, security, IP/gateway (`nmcli -t dev show`), and the "Forget" action.
  - **New secured network:** a password form, using `nuxy-input type=password`. The password goes through a 0600 temp file to `nmcli dev wifi connect SSID passwd-file F`, and the file is deleted.
  - **Bluetooth:** address, battery, trust state, and the "Remove pairing" action.
  - **Audio:** volume slider (shown), mute, device name.
- **Query language:**
  - Free text filters rows.
  - Tokens: `@wifi @bluetooth @audio @power @toggles` jump straight to a section, which is how inline items open the tool on their section.

## Keys

- Enter/Space toggle or select.
- ←/→ change volume by 5% on audio rows (Shift: 1%). M mutes.
- Hold Delete forgets the selected Wi-Fi network or removes the Bluetooth pairing.
- Ctrl+R refreshes and rescans Wi-Fi.
- Multi-select: N/A, since the list is a set of single-choice settings. **Justification:** there is no bulk action. The only exception would be forgetting several Wi-Fi networks at once, which is not in this wave.

## Data and commands (`utils/*`: a pure parser plus a command builder, unit tested)

- **gsettings:**
  - Night light: `org.gnome.settings-daemon.plugins.color night-light-enabled`.
  - Do not disturb: `org.gnome.desktop.notifications show-banners`, inverted.
  - Dark style: `org.gnome.desktop.interface color-scheme` (`prefer-dark`/`default`).
  - Idle lock: `org.gnome.desktop.screensaver lock-enabled`.
  - A key is hidden if its schema is missing.
- **Power:** `powerprofilesctl list/get/set`.
- **Wi-Fi:**
  - `nmcli -t -e yes -f IN-USE,SSID,SIGNAL,SECURITY,CHAN dev wifi list`, with escaped colons parsed correctly.
  - `nmcli -t -f NAME,TYPE con show` gives the known networks.
  - `nmcli radio wifi on|off`, `nmcli con up id X`, `nmcli con delete id X`.
- **Bluetooth:** `bluetoothctl show`, `devices Paired`, `info MAC` (battery percentage), `power on|off`, `connect/disconnect/remove`.
- **Audio:** parse `wpctl status` (Sinks/Sources with `*` marking the default), `wpctl get-volume`, `set-default ID`, `set-volume ID 0.4`, `set-mute ID toggle`.
- **Airplane mode:** `nmcli radio all off` plus `bluetoothctl power off`. The previous state is stored and restored when airplane mode is turned off.

## Live updates

- Every 3 s while the tool is open: toggle states and connections.
- On open, and on Ctrl+R: Wi-Fi rescan.

## Tests

- Fixture outputs for each parser.
- Command builders, including escaping.
- Controller: section navigation, volume keys, and the password form flow (temp file deleted).
- Keyword matching.
