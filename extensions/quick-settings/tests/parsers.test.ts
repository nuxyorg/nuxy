// cspell:words cret Navi nmconnection pipi Toshiaki
import { describe, it, expect } from 'vitest'
import {
  BLUETOOTHCTL_INFO,
  BLUETOOTHCTL_INFO_BATTERY,
  BLUETOOTHCTL_NO_CONTROLLER,
  BLUETOOTHCTL_PAIRED,
  BLUETOOTHCTL_SHOW,
  NMCLI_CON_ADD,
  NMCLI_CONNECTIONS,
  NMCLI_DEV_SHOW,
  NMCLI_DEVICES,
  NMCLI_RADIO,
  NMCLI_WIFI_LIST,
  POWERPROFILES_LIST,
  WPCTL_GET_VOLUME,
  WPCTL_GET_VOLUME_MUTED,
  WPCTL_STATUS,
} from './fixtures.ts'
import {
  parseGetVolume,
  parseWpctlStatus,
  wpctlSetDefault,
  wpctlSetVolume,
  wpctlToggleMute,
  clampPercent,
  shortDeviceName,
} from '../utils/wpctl.ts'
import {
  splitTerse,
  parseWifiList,
  parseKnownWifi,
  parseRadio,
  parseWifiDevice,
  parseDevShow,
  securityKind,
  parseConAddUuid,
  passwdFileContent,
  isValidPassword,
  nmcliConnectKnown,
  nmcliForget,
  nmcliRadio,
  nmcliConnectOpen,
  nmcliAddProfile,
  nmcliUpWithPasswdFile,
  parseVpnList,
  nmcliVpnUp,
  nmcliVpnDown,
  isValidUuid,
} from '../utils/nmcli.ts'
import {
  parseBluetoothShow,
  parsePairedDevices,
  parseBluetoothInfo,
  isValidMac,
  bluetoothctl,
} from '../utils/bluetooth.ts'
import { parsePowerProfiles, powerProfileSet } from '../utils/power-profiles.ts'
import {
  isValidTunnelName,
  parseWgQuickUnits,
  systemctlTunnel,
  WG_QUICK_LIST,
} from '../utils/wg-quick.ts'
import { GSETTINGS_TOGGLES, gsettingsIsOn, gsettingsSetArgs } from '../utils/gsettings.ts'

describe('wpctl', () => {
  it('parses audio sinks and sources from wpctl status, ignoring video', () => {
    const audio = parseWpctlStatus(WPCTL_STATUS)
    expect(audio.sinks).toEqual([
      {
        id: 76,
        name: 'AD104 High Definition Audio Controller Digital Stereo (HDMI) [AORUS FO32U2]',
        volume: 0,
        muted: true,
        isDefault: false,
      },
      { id: 79, name: 'TestPods', volume: 0.42, muted: false, isDefault: true },
    ])
    expect(audio.sources).toEqual([
      { id: 34, name: 'RØDE PodMic USB Mono', volume: 0.8, muted: false, isDefault: true },
    ])
  })

  it('returns empty lists for unrelated output', () => {
    expect(parseWpctlStatus('')).toEqual({ sinks: [], sources: [] })
  })

  it('parses get-volume', () => {
    expect(parseGetVolume(WPCTL_GET_VOLUME)).toEqual({ volume: 0.42, muted: false })
    expect(parseGetVolume(WPCTL_GET_VOLUME_MUTED)).toEqual({ volume: 0, muted: true })
    expect(parseGetVolume('garbage')).toBeNull()
  })

  it('builds commands with numeric ids only', () => {
    expect(wpctlSetDefault(79)).toEqual({ cmd: 'wpctl', args: ['set-default', '79'] })
    expect(wpctlSetVolume(79, 40)).toEqual({ cmd: 'wpctl', args: ['set-volume', '79', '0.40'] })
    expect(wpctlToggleMute(34)).toEqual({ cmd: 'wpctl', args: ['set-mute', '34', 'toggle'] })
    expect(() => wpctlSetDefault(-1)).toThrow()
    expect(() => wpctlSetVolume(Number.NaN, 10)).toThrow()
  })

  it('clamps percentages', () => {
    expect(clampPercent(-5)).toBe(0)
    expect(clampPercent(42.4)).toBe(42)
    expect(clampPercent(400)).toBe(150)
  })
})

describe('shortDeviceName', () => {
  it('uses the monitor name in brackets for HDMI / DisplayPort outputs', () => {
    expect(
      shortDeviceName('AD104 High Definition Audio Controller Digital Stereo (HDMI) [AORUS FO32U2]')
    ).toBe('AORUS FO32U2')
  })

  it('drops the generic controller / profile words', () => {
    expect(shortDeviceName('Ryzen HD Audio Controller Analog Stereo')).toBe('Ryzen')
    expect(shortDeviceName('Navi 21/23 HDMI/DP Audio Controller Digital Stereo (HDMI 2)')).toBe(
      'Navi 21/23 HDMI/DP'
    )
  })

  it('keeps names that are already short', () => {
    expect(shortDeviceName('TestPods')).toBe('TestPods')
    expect(shortDeviceName('RØDE PodMic USB Mono')).toBe('RØDE PodMic USB Mono')
    expect(shortDeviceName('Audio Controller')).toBe('Audio Controller')
  })
})

describe('nmcli', () => {
  it('splits terse lines on unescaped colons only', () => {
    expect(splitTerse(String.raw`:Cafe\:Guest:55::1`)).toEqual(['', 'Cafe:Guest', '55', '', '1'])
    expect(splitTerse(String.raw`a\\:b`)).toEqual(['a\\', 'b'])
  })

  it('parses the Wi-Fi list: dedupes SSIDs, drops hidden ones, marks known and in-use', () => {
    const nets = parseWifiList(NMCLI_WIFI_LIST, ['Nexus', 'Vega', 'Hotspot'])
    expect(nets.map((n) => n.ssid)).toEqual([
      'Nexus',
      'EvAğı',
      'Cafe:Guest',
      'Campus',
      'Back\\slash',
      'Vega',
    ])
    expect(nets[0]).toEqual({
      ssid: 'Nexus',
      signal: 82,
      security: 'WPA2',
      channel: 36,
      frequency: 5180,
      inUse: true,
      known: true,
    })
    expect(nets.find((n) => n.ssid === 'Cafe:Guest')).toMatchObject({ security: '', known: false })
  })

  it('parses saved Wi-Fi profiles', () => {
    expect(parseKnownWifi(NMCLI_CONNECTIONS)).toEqual(['Hotspot', 'Nexus', 'Vega'])
  })

  it('parses radio state', () => {
    expect(parseRadio(NMCLI_RADIO)).toEqual({
      wifiHw: true,
      wifi: false,
      wwanHw: false,
      wwan: true,
    })
    expect(parseRadio('')).toBeNull()
  })

  it('finds the Wi-Fi interface', () => {
    expect(parseWifiDevice(NMCLI_DEVICES)).toBe('wlan0')
    expect(parseWifiDevice('eno1:ethernet\n')).toBeNull()
  })

  it('parses device details', () => {
    expect(parseDevShow(NMCLI_DEV_SHOW)).toEqual({
      connection: 'Nexus',
      addresses: ['192.168.1.152/24'],
      gateway: '192.168.1.1',
      dns: ['192.168.1.1', '1.1.1.1'],
    })
  })

  it('classifies security', () => {
    expect(securityKind('')).toBe('open')
    expect(securityKind('--')).toBe('open')
    expect(securityKind('WPA1 WPA2')).toBe('psk')
    expect(securityKind('WPA2 WPA3')).toBe('psk')
    expect(securityKind('WPA3')).toBe('sae')
    expect(securityKind('WPA2 802.1X')).toBe('enterprise')
    expect(securityKind('WEP')).toBe('wep')
  })

  it('validates passwords and writes the passwd-file line', () => {
    expect(isValidPassword('short')).toBe(false)
    expect(isValidPassword('correct horse')).toBe(true)
    expect(isValidPassword('line\nbreak!')).toBe(false)
    expect(isValidPassword('x'.repeat(64))).toBe(true)
    expect(isValidPassword('x'.repeat(65))).toBe(false)
    expect(passwdFileContent('s3cret pass')).toBe('802-11-wireless-security.psk:s3cret pass\n')
  })

  it('parses the uuid from con add', () => {
    expect(parseConAddUuid(NMCLI_CON_ADD)).toBe('5b0c6c3e-8c6f-4b8e-9d9f-2f1d2c3b4a5e')
    expect(parseConAddUuid('nope')).toBeNull()
  })

  it('builds commands with the SSID as a single argument (no shell)', () => {
    const evil = 'x; rm -rf ~ $(id)'
    expect(nmcliConnectKnown(evil)).toEqual({
      cmd: 'nmcli',
      args: ['--wait', '30', 'connection', 'up', 'id', evil],
    })
    expect(nmcliForget('Nexus')).toEqual({
      cmd: 'nmcli',
      args: ['connection', 'delete', 'id', 'Nexus'],
    })
    expect(nmcliRadio('wifi', false)).toEqual({ cmd: 'nmcli', args: ['radio', 'wifi', 'off'] })
    expect(nmcliConnectOpen(evil)).toEqual({
      cmd: 'nmcli',
      args: ['--wait', '30', 'device', 'wifi', 'connect', evil],
    })
    expect(nmcliAddProfile('EvAğı', 'psk')).toEqual({
      cmd: 'nmcli',
      args: [
        'connection',
        'add',
        'type',
        'wifi',
        'con-name',
        'EvAğı',
        'ssid',
        'EvAğı',
        'wifi-sec.key-mgmt',
        'wpa-psk',
      ],
    })
    expect(nmcliAddProfile('W3', 'sae').args.at(-1)).toBe('sae')
    expect(nmcliUpWithPasswdFile('uuid-1', '/tmp/nuxy-wifi.abc')).toEqual({
      cmd: 'nmcli',
      args: [
        '--wait',
        '45',
        'connection',
        'up',
        'uuid',
        'uuid-1',
        'passwd-file',
        '/tmp/nuxy-wifi.abc',
      ],
    })
  })

  it('never puts a password into argv', () => {
    const cmd = nmcliUpWithPasswdFile('uuid-1', '/tmp/f')
    expect(cmd.args.join(' ')).not.toContain('psk:')
  })
})

describe('nmcli VPN', () => {
  it('lists saved VPN and WireGuard profiles (escaped names), active first, then by name', () => {
    const out = [
      'Wired connection 1:11111111-1111-1111-1111-111111111111:802-3-ethernet:yes:/etc/NetworkManager/system-connections/Wired.nmconnection',
      'wg0:22222222-2222-2222-2222-222222222222:wireguard:yes:/etc/NetworkManager/system-connections/wg0.nmconnection',
      'Office\\: Berlin:33333333-3333-3333-3333-333333333333:vpn:no:/etc/NetworkManager/system-connections/Office.nmconnection',
      'Home:44444444-4444-4444-4444-444444444444:vpn:no:/usr/lib/NetworkManager/system-connections/Home.nmconnection',
      '',
    ].join('\n')
    expect(parseVpnList(out)).toEqual([
      {
        name: 'wg0',
        uuid: '22222222-2222-2222-2222-222222222222',
        type: 'wireguard',
        active: true,
        managedBy: 'networkmanager',
      },
      {
        name: 'Home',
        uuid: '44444444-4444-4444-4444-444444444444',
        type: 'vpn',
        active: false,
        managedBy: 'networkmanager',
      },
      {
        name: 'Office: Berlin',
        uuid: '33333333-3333-3333-3333-333333333333',
        type: 'vpn',
        active: false,
        managedBy: 'networkmanager',
      },
    ])
    expect(parseVpnList('')).toEqual([])
  })

  it('skips tunnels NetworkManager only mirrors (wg-quick: in-memory under /run, or no file)', () => {
    // Taking such an "external" connection down strips the interface's address and
    // routes while wg-quick still owns it, and NetworkManager then forgets it.
    const out = [
      'wg0:22222222-2222-2222-2222-222222222222:wireguard:yes:/run/NetworkManager/system-connections/wg0.nmconnection',
      'wg1:55555555-5555-5555-5555-555555555555:wireguard:yes:',
    ].join('\n')
    expect(parseVpnList(out)).toEqual([])
  })

  it('brings connections up / down by uuid only', () => {
    const uuid = '22222222-2222-2222-2222-222222222222'
    expect(isValidUuid(uuid)).toBe(true)
    expect(isValidUuid('wg0; rm -rf /')).toBe(false)
    expect(nmcliVpnUp(uuid)).toEqual({
      cmd: 'nmcli',
      args: ['--wait', '30', 'connection', 'up', 'uuid', uuid],
    })
    expect(nmcliVpnDown(uuid)).toEqual({ cmd: 'nmcli', args: ['connection', 'down', 'uuid', uuid] })
    expect(() => nmcliVpnUp('nope')).toThrow()
  })
})

describe('wg-quick', () => {
  it('lists wg-quick@ instances with their state', () => {
    const out = [
      'wg-quick@wg0.service loaded active exited WireGuard via wg-quick(8) for wg0',
      'wg-quick@office.service loaded inactive dead WireGuard via wg-quick(8) for office',
      'wg-quick@bad.service not-found inactive dead wg-quick@bad.service',
      '',
    ].join('\n')
    expect(parseWgQuickUnits(out)).toEqual([
      { name: 'wg0', active: true },
      { name: 'office', active: false },
    ])
    expect(parseWgQuickUnits('')).toEqual([])
  })

  it('lists units without a pager and builds start / stop for checked names only', () => {
    expect(WG_QUICK_LIST.args).toContain('--no-pager')
    expect(isValidTunnelName('wg0')).toBe(true)
    expect(isValidTunnelName('wg0; reboot')).toBe(false)
    expect(isValidTunnelName('a'.repeat(16))).toBe(false)
    expect(systemctlTunnel('wg0', true)).toEqual({
      cmd: 'systemctl',
      args: ['start', 'wg-quick@wg0.service'],
    })
    expect(systemctlTunnel('wg0', false).args[0]).toBe('stop')
    expect(() => systemctlTunnel('../x', true)).toThrow()
  })
})

describe('bluetoothctl', () => {
  it('parses adapter power', () => {
    expect(parseBluetoothShow(BLUETOOTHCTL_SHOW)).toEqual({ powered: true })
    expect(parseBluetoothShow(BLUETOOTHCTL_NO_CONTROLLER)).toBeNull()
  })

  it('parses paired devices including non-ASCII names', () => {
    expect(parsePairedDevices(BLUETOOTHCTL_PAIRED)).toEqual([
      { mac: '00:11:22:33:44:04', name: 'DualSense Wireless Controller' },
      { mac: '00:11:22:33:44:03', name: 'ToshiakiのMagic Trackpad' },
      { mac: '00:11:22:33:44:02', name: 'pipi' },
      { mac: '00:11:22:33:44:01', name: 'TestPods' },
    ])
  })

  it('parses device info', () => {
    expect(parseBluetoothInfo(BLUETOOTHCTL_INFO)).toEqual({
      mac: '00:11:22:33:44:01',
      name: 'TestPods',
      connected: true,
      paired: true,
      trusted: true,
      battery: null,
      icon: 'audio-headphones',
    })
    expect(parseBluetoothInfo(BLUETOOTHCTL_INFO_BATTERY)).toMatchObject({
      battery: 75,
      trusted: false,
      icon: 'input-gaming',
    })
  })

  it('validates MACs before building commands', () => {
    expect(isValidMac('00:11:22:33:44:01')).toBe(true)
    expect(isValidMac('34:0E:22:0C:56')).toBe(false)
    expect(isValidMac('--help')).toBe(false)
    expect(bluetoothctl('connect', '00:11:22:33:44:01')).toEqual({
      cmd: 'bluetoothctl',
      args: ['connect', '00:11:22:33:44:01'],
    })
    expect(() => bluetoothctl('remove', 'bad')).toThrow()
    expect(bluetoothctl('power', 'off')).toEqual({ cmd: 'bluetoothctl', args: ['power', 'off'] })
  })
})

describe('powerprofilesctl', () => {
  it('parses profiles with the active one', () => {
    expect(parsePowerProfiles(POWERPROFILES_LIST)).toEqual([
      { name: 'power-saver', active: false, degraded: null },
      { name: 'balanced', active: false, degraded: null },
      { name: 'performance', active: true, degraded: null },
    ])
  })

  it('reports degradation', () => {
    const out = '* performance:\n    Degraded:   yes (high-operating-temperature)\n\n  balanced:\n'
    expect(parsePowerProfiles(out)[1]).toEqual({
      name: 'performance',
      active: true,
      degraded: 'high-operating-temperature',
    })
  })

  it('builds set with validated names', () => {
    expect(powerProfileSet('balanced')).toEqual({
      cmd: 'powerprofilesctl',
      args: ['set', 'balanced'],
    })
    expect(() => powerProfileSet('--foo')).toThrow()
  })
})

describe('gsettings', () => {
  it('maps values to on/off, with DND inverted', () => {
    expect(gsettingsIsOn('nightLight', 'false\n')).toBe(false)
    expect(gsettingsIsOn('nightLight', 'true\n')).toBe(true)
    expect(gsettingsIsOn('dnd', 'true\n')).toBe(false)
    expect(gsettingsIsOn('dnd', 'false\n')).toBe(true)
    expect(gsettingsIsOn('darkStyle', "'prefer-dark'\n")).toBe(true)
    expect(gsettingsIsOn('darkStyle', "'default'\n")).toBe(false)
    expect(gsettingsIsOn('darkStyle', "'prefer-light'\n")).toBe(false)
    expect(gsettingsIsOn('idleLock', 'false\n')).toBe(false)
  })

  it('builds set arguments', () => {
    expect(gsettingsSetArgs('nightLight', true)).toEqual([
      'set',
      'org.gnome.settings-daemon.plugins.color',
      'night-light-enabled',
      'true',
    ])
    expect(gsettingsSetArgs('dnd', true)).toEqual([
      'set',
      'org.gnome.desktop.notifications',
      'show-banners',
      'false',
    ])
    expect(gsettingsSetArgs('darkStyle', false)).toEqual([
      'set',
      'org.gnome.desktop.interface',
      'color-scheme',
      'default',
    ])
    expect(GSETTINGS_TOGGLES.idleLock.schema).toBe('org.gnome.desktop.screensaver')
  })
})
