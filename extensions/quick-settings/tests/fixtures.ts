// cspell:words nmconnection Distribu pipi Toshiaki
/**
 * Command outputs used as parser fixtures.
 *
 * Captured read-only on the development machine (GNOME, CachyOS) unless marked
 * "synthetic": the Wi-Fi radio was off there, so the scan list is written by hand
 * in the exact `nmcli -t -e yes` format (escaped `\:` and `\\`).
 */

/** `wpctl status` (real; stream list trimmed). */
export const WPCTL_STATUS = String.raw`PipeWire 'pipewire-0' [1.6.10, user@host, cookie:1580972606]
 └─ Clients:
        32. WirePlumber                         [1.6.10, user@host, pid:1168]
        33. pipewire                            [1.6.10, user@host, pid:1169]
        44. WEBRTC VoiceEngine                  [1.6.10, user@host, pid:242933]
        47. WirePlumber [client]                [1.6.10, user@host, pid:1168]
        66. GNOME Volume Control Media Keys     [1.6.10, user@host, pid:1720]
        67. gnome-shell                         [1.6.10, user@host, pid:1312]
        70. GNOME Shell Volume Control          [1.6.10, user@host, pid:1312]
        71. xdg-desktop-portal                  [1.6.10, user@host, pid:1969]
        74. speech-dispatcher-dummy             [1.6.10, user@host, pid:113572]
        77. discord                             [1.6.10, user@host, pid:243048]
        81. Zen                                 [1.6.10, user@host, pid:15443]
        82. Zen                                 [1.6.10, user@host, pid:15443]
        84. Mutter                              [1.6.10, user@host, pid:1312]
        88. WEBRTC VoiceEngine                  [1.6.10, user@host, pid:242933]
        94. discord_hardware_mute               [1.6.10, user@host, pid:242933]
       121. wpctl                               [1.6.10, user@host, pid:606470]
       126. discord_capture                     [1.6.10, user@host, pid:242933]
       130. Steam Voice Settings                [1.6.10, user@host, pid:372891]
       153. WirePlumber [client]                [1.6.10, user@host, pid:1168]
       171. Steam                               [1.6.10, user@host, pid:372891]

Audio
 ├─ Devices:
 │      45. TestPods                            [bluez5]
 │      48. AD104 High Definition Audio Controller [alsa]
 │      49. BRIO 4K Stream Edition              [alsa]
 │      50. Radeon High Definition Audio Controller [alsa]
 │      51. RØDE PodMic USB                    [alsa]
 │      52. Ryzen HD Audio Controller           [alsa]
 │  
 ├─ Sinks:
 │      76. AD104 High Definition Audio Controller Digital Stereo (HDMI) [AORUS FO32U2] [vol: 0.00 MUTED]
 │  *   79. TestPods                            [vol: 0.42]
 │  
 ├─ Sources:
 │  *   34. RØDE PodMic USB Mono               [vol: 0.80]
 │  
 ├─ Filters:
 │    - loopback-1168-19                                            
 │      98. bluez_input.00:11:22:33:44:01                                [Audio/Source]
 │     108. bluez_capture_internal.00:11:22:33:44:01                     [Stream/Input/Audio/Internal]
 │  
 └─ Streams:
        43. Zen                                                         
             83. output_FR       > TestPods:playback_FR	[active]
             85. output_FL       > TestPods:playback_FL	[active]
        91. speech-dispatcher-dummy                                     
             89. output_FR       > TestPods:playback_FR	[init]
             90. output_FL       > TestPods:playback_FL	[init]

Video
 ├─ Devices:
 │      56. Logi 4K Stream Edition              [v4l2]
 │      60. Logi 4K Stream Edition              [v4l2]
 │      61. Logi 4K Stream Edition              [v4l2]
 │      62. Logi 4K Stream Edition              [v4l2]
 │      63. OBS Virtual Camera                  [v4l2]
 │  
 ├─ Sinks:
 │  
 ├─ Sources:
 │  *   68. Logi 4K Stream Edition (V4L2)      
 │      72. Logi 4K Stream Edition (V4L2)      
 │  
 ├─ Filters:
 │  
 └─ Streams:

Settings
 └─ Default Configured Devices:
         0. Audio/Sink    bluez_output.00_11_22_33_44_01.1
         1. Audio/Source  alsa_input.usb-R__DE_R__DE_PodMic_USB_E7D54FFD-00.mono-fallback
`

/** `wpctl get-volume @DEFAULT_AUDIO_SINK@` (real). */
export const WPCTL_GET_VOLUME = 'Volume: 0.42\n'
/** `wpctl get-volume 76` (real, muted HDMI sink). */
export const WPCTL_GET_VOLUME_MUTED = 'Volume: 0.00 [MUTED]\n'

/** `powerprofilesctl list` (real). */
export const POWERPROFILES_LIST = `* performance:
    CpuDriver:\tamd_pstate
    Degraded:   no

  balanced:
    CpuDriver:\tamd_pstate
    PlatformDriver:\tplaceholder

  power-saver:
    CpuDriver:\tamd_pstate
    PlatformDriver:\tplaceholder
`

/** `bluetoothctl show` (real). */
export const BLUETOOTHCTL_SHOW = String.raw`Controller 00:11:22:33:44:05 (public)
	Manufacturer: 0x005d (93)
	Version: 0x0a (10)
	Name: host
	Alias: host
	Class: 0x007c0104 (8126724)
	Powered: yes
	PowerState: on
	Discoverable: no
	DiscoverableTimeout: 0x000000b4 (180)
	Pairable: no
	UUID: Message Notification Se.. (00001133-0000-1000-8000-00805f9b34fb)
	UUID: A/V Remote Control        (0000110e-0000-1000-8000-00805f9b34fb)
	UUID: Vendor specific           (03b80e5a-ede8-4b33-a751-6ce34ec4c700)
	UUID: OBEX Object Push          (00001105-0000-1000-8000-00805f9b34fb)
	UUID: Message Access Server     (00001132-0000-1000-8000-00805f9b34fb)
	UUID: PnP Information           (00001200-0000-1000-8000-00805f9b34fb)
	UUID: IrMC Sync                 (00001104-0000-1000-8000-00805f9b34fb)
	UUID: Vendor specific           (00005005-0000-1000-8000-0002ee000001)
	UUID: A/V Remote Control Target (0000110c-0000-1000-8000-00805f9b34fb)
	UUID: Generic Attribute Profile (00001801-0000-1000-8000-00805f9b34fb)
	UUID: Phonebook Access Server   (0000112f-0000-1000-8000-00805f9b34fb)
	UUID: Audio Sink                (0000110b-0000-1000-8000-00805f9b34fb)
	UUID: Device Information        (0000180a-0000-1000-8000-00805f9b34fb)
	UUID: Generic Access Profile    (00001800-0000-1000-8000-00805f9b34fb)
	UUID: Phonebook Access Client   (0000112e-0000-1000-8000-00805f9b34fb)
	UUID: Handsfree Audio Gateway   (0000111f-0000-1000-8000-00805f9b34fb)
	UUID: Audio Source              (0000110a-0000-1000-8000-00805f9b34fb)
	UUID: OBEX File Transfer        (00001106-0000-1000-8000-00805f9b34fb)
	UUID: Handsfree                 (0000111e-0000-1000-8000-00805f9b34fb)
	Modalias: usb:v1D6Bp0246d0557
	Discovering: no
	Roles: central
	Roles: peripheral
Advertising Features:
	ActiveInstances: 0x00 (0)
	SupportedInstances: 0x04 (4)
	SupportedIncludes: tx-power
	SupportedIncludes: appearance
	SupportedIncludes: local-name
	SupportedSecondaryChannels: 1M
	SupportedSecondaryChannels: 2M
	SupportedSecondaryChannels: Coded
	SupportedCapabilities.MinTxPower: 0xffffffed (-19)
	SupportedCapabilities.MaxTxPower: 0x0017 (23)
	SupportedCapabilities.MaxAdvLen: 0xfb (251)
	SupportedCapabilities.MaxScnRspLen: 0xfb (251)
	SupportedFeatures: CanSetTxPower
	SupportedFeatures: HardwareOffload
`

/** `bluetoothctl show` without an adapter. */
export const BLUETOOTHCTL_NO_CONTROLLER = 'No default controller available\n'

/** `bluetoothctl devices Paired` (real). */
export const BLUETOOTHCTL_PAIRED = `Device 00:11:22:33:44:04 DualSense Wireless Controller
Device 00:11:22:33:44:03 ToshiakiのMagic Trackpad
Device 00:11:22:33:44:02 pipi
Device 00:11:22:33:44:01 TestPods
`

/** `bluetoothctl info 00:11:22:33:44:01` (real, connected headphones). */
export const BLUETOOTHCTL_INFO = String.raw`Device 00:11:22:33:44:01 (public)
	Name: TestPods
	Alias: TestPods
	Class: 0x00240418 (2360344)
	Icon: audio-headphones
	Paired: yes
	Bonded: yes
	Trusted: yes
	Blocked: no
	Connected: yes
	LegacyPairing: no
	CablePairing: no
	UUID: Service Discovery Serve.. (00001000-0000-1000-8000-00805f9b34fb)
	UUID: Audio Sink                (0000110b-0000-1000-8000-00805f9b34fb)
	UUID: A/V Remote Control Target (0000110c-0000-1000-8000-00805f9b34fb)
	UUID: Advanced Audio Distribu.. (0000110d-0000-1000-8000-00805f9b34fb)
	UUID: A/V Remote Control        (0000110e-0000-1000-8000-00805f9b34fb)
	UUID: Handsfree                 (0000111e-0000-1000-8000-00805f9b34fb)
	UUID: PnP Information           (00001200-0000-1000-8000-00805f9b34fb)
	UUID: Generic Attribute Profile (00001801-0000-1000-8000-00805f9b34fb)
	UUID: Vendor specific           (4715650b-5e9d-4ac2-b898-a4fc0aa5df78)
	UUID: Vendor specific           (74ec2172-0bad-4d01-8f77-997b2be0722a)
	Modalias: bluetooth:v004Cp2027d215C
`

/** `bluetoothctl info` with a battery line (synthetic: the real devices report none). */
export const BLUETOOTHCTL_INFO_BATTERY = `Device 00:11:22:33:44:04 (public)
\tName: DualSense Wireless Controller
\tAlias: DualSense Wireless Controller
\tIcon: input-gaming
\tPaired: yes
\tBonded: yes
\tTrusted: no
\tBlocked: no
\tConnected: yes
\tBattery Percentage: 0x4b (75)
`

/** `nmcli -t radio` (real: Wi-Fi hardware on, Wi-Fi radio off). */
export const NMCLI_RADIO = 'enabled:disabled:missing:enabled\n'

/** `nmcli -t -f DEVICE,TYPE dev` (real, trimmed). */
export const NMCLI_DEVICES = `eno1:ethernet
br-521f1639a52a:bridge
lo:loopback
wlan0:wifi
veth0606e6a:ethernet
`

/** `nmcli -t -f NAME,TYPE con show` (real). */
export const NMCLI_CONNECTIONS = `Wired connection 1:802-3-ethernet
br-521f1639a52a:bridge
lo:loopback
docker0:bridge
Hotspot:802-11-wireless
Nexus:802-11-wireless
Vega:802-11-wireless
Wired connection 2:802-3-ethernet
`

/** `nmcli -t -e yes -f NAME,UUID,TYPE,ACTIVE,FILENAME connection show` (synthetic VPN rows). */
export const NMCLI_CONNECTIONS_FULL = `Wired connection 1:5a1b2c3d-0000-4000-8000-000000000001:802-3-ethernet:yes:/etc/NetworkManager/system-connections/Wired.nmconnection
wg0:5a1b2c3d-0000-4000-8000-000000000002:wireguard:yes:/etc/NetworkManager/system-connections/wg0.nmconnection
Office:5a1b2c3d-0000-4000-8000-000000000003:vpn:no:/etc/NetworkManager/system-connections/Office.nmconnection
Nexus:5a1b2c3d-0000-4000-8000-000000000004:802-11-wireless:yes:/etc/NetworkManager/system-connections/Nexus.nmconnection
wg-quick:5a1b2c3d-0000-4000-8000-000000000005:wireguard:yes:/run/NetworkManager/system-connections/wg-quick.nmconnection
`

/**
 * `nmcli -t -e yes -f IN-USE,SSID,SIGNAL,SECURITY,CHAN,FREQ dev wifi list` (synthetic).
 * Covers: in-use row, escaped colon and backslash in SSIDs, a hidden network,
 * a duplicate SSID on two bands, an open network, WPA3 and 802.1X.
 */
export const NMCLI_WIFI_LIST = String.raw`*:Nexus:82:WPA2:36:5180 MHz
:Nexus:64:WPA2:6:2437 MHz
:EvAğı:71:WPA1 WPA2:11:2462 MHz
:Cafe\:Guest:55::1:2412 MHz
:Back\\slash:40:WPA3:44:5220 MHz
::30:WPA2:6:2437 MHz
:Campus:48:WPA2 802.1X:1:2412 MHz
:Vega:22:WPA2:149:5745 MHz
`

/** `nmcli -t -f GENERAL.CONNECTION,IP4.ADDRESS,IP4.GATEWAY,IP4.DNS dev show wlan0` (real format, addresses changed). */
export const NMCLI_DEV_SHOW = `GENERAL.CONNECTION:Nexus
IP4.ADDRESS[1]:192.168.1.152/24
IP4.GATEWAY:192.168.1.1
IP4.DNS[1]:192.168.1.1
IP4.DNS[2]:1.1.1.1
`

/** `nmcli con add …` success line. */
export const NMCLI_CON_ADD =
  "Connection 'EvAğı' (5b0c6c3e-8c6f-4b8e-9d9f-2f1d2c3b4a5e) successfully added.\n"
