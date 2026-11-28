// cspell:words gece ışığı
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import manifest from '../manifest.json'
import {
  BLUETOOTHCTL_INFO,
  BLUETOOTHCTL_PAIRED,
  BLUETOOTHCTL_SHOW,
  NMCLI_CON_ADD,
  NMCLI_CONNECTIONS,
  NMCLI_CONNECTIONS_FULL,
  NMCLI_DEV_SHOW,
  NMCLI_DEVICES,
  NMCLI_WIFI_LIST,
  POWERPROFILES_LIST,
  WPCTL_STATUS,
} from './fixtures.ts'

type Exec = { stdout: string; stderr: string; code: number }
type Handler = (cmd: string, args: string[]) => Exec | Error

const ok = (stdout = ''): Exec => ({ stdout, stderr: '', code: 0 })
const fail = (stderr = 'failed', code = 1): Exec => ({ stdout: '', stderr, code })
const enoent = (): Error => Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })

const GSETTINGS: Record<string, string> = {
  'night-light-enabled': 'false\n',
  'show-banners': 'true\n',
  'color-scheme': "'prefer-dark'\n",
  'lock-enabled': 'false\n',
}

/** Answers like this machine: Wi-Fi radio enabled for the test, BT powered. */
function defaultSystem(radio = 'enabled:enabled:missing:enabled\n'): Handler {
  return (cmd, args) => {
    const a = args.join(' ')
    if (cmd === 'gsettings' && args[0] === 'get') return ok(GSETTINGS[args[2]] ?? '')
    if (cmd === 'gsettings') return ok()
    if (cmd === 'powerprofilesctl' && args[0] === 'list') return ok(POWERPROFILES_LIST)
    if (cmd === 'wpctl' && args[0] === 'status') return ok(WPCTL_STATUS)
    if (cmd === 'nmcli' && a === '-t radio') return ok(radio)
    if (cmd === 'nmcli' && a === '-t -f DEVICE,TYPE device') return ok(NMCLI_DEVICES)
    if (cmd === 'nmcli' && a === '-t -f NAME,TYPE connection show') return ok(NMCLI_CONNECTIONS)
    if (cmd === 'nmcli' && a === '-t -e yes -f NAME,UUID,TYPE,ACTIVE,FILENAME connection show') {
      return ok(NMCLI_CONNECTIONS_FULL)
    }
    if (cmd === 'nmcli' && a.includes('device wifi list')) return ok(NMCLI_WIFI_LIST)
    if (cmd === 'nmcli' && a.includes('device show')) return ok(NMCLI_DEV_SHOW)
    if (cmd === 'systemctl' && args.includes('list-units')) {
      return ok('wg-quick@home.service loaded active exited WireGuard via wg-quick(8) for home\n')
    }
    if (cmd === 'bluetoothctl' && a === 'show') return ok(BLUETOOTHCTL_SHOW)
    if (cmd === 'bluetoothctl' && a === 'devices Paired') return ok(BLUETOOTHCTL_PAIRED)
    if (cmd === 'bluetoothctl' && args[0] === 'info') {
      return ok(BLUETOOTHCTL_INFO.replace('00:11:22:33:44:01', args[1]))
    }
    return ok()
  }
}

describe('quick-settings backend', () => {
  let core: any
  let handlers: Record<string, (payload?: any, ctx?: any) => Promise<any>>
  let publicChannels: Set<string>
  let system: Handler
  let calls: Array<{ cmd: string; args: string[] }>
  let storage: Record<string, unknown>

  const ran = (cmd: string, ...args: string[]): boolean =>
    calls.some((c) => c.cmd === cmd && c.args.join(' ') === args.join(' '))

  beforeEach(async () => {
    ;({ core, handlers, publicChannels } = createMockCore())
    core.i18n.t = (key: string, vars?: Record<string, string | number>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key
    calls = []
    storage = {}
    system = defaultSystem()
    core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
      calls.push({ cmd, args })
      const res = system(cmd, args)
      if (res instanceof Error) throw res
      return res
    })
    core.shell.spawn.mockReturnValue({ onData: vi.fn(), onClose: vi.fn(), kill: vi.fn() })
    core.storage.read.mockImplementation(async (f: string) => storage[f] ?? null)
    core.storage.write.mockImplementation(async (f: string, d: unknown) => {
      storage[f] = d
    })
    core.fs.writeFile = vi.fn().mockResolvedValue(undefined)
    core.fs.rm = vi.fn().mockResolvedValue(undefined)
    register(core)
    // Let the start-up cache warm-up finish, then count only the test's own commands.
    for (let i = 0; i < 20; i++) await Promise.resolve()
    calls = []
  })

  it('registers as a tool and exposes exactly the manifest public channels', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'quick-settings' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'quick-settings' })
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
    for (const ch of manifest.ipc.public) expect(manifest.ipc.samples).toHaveProperty(ch)
  })

  describe('cached snapshot (instant reopen)', () => {
    it('is warmed at startup, before the tool is ever opened', async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve()
      const cached = await handlers.cached({})
      expect(cached).not.toBeNull()
      expect(cached.toggles.length).toBeGreaterThan(0)
    })

    it('returns the latest snapshot that state produced', async () => {
      const snap = await handlers.state({})
      expect(await handlers.cached({})).toEqual(snap)
    })
  })

  describe('state', () => {
    it('collects every section from the CLIs', async () => {
      const snap = await handlers.state({})
      expect(snap.missing).toEqual([])
      expect(snap.toggles).toEqual([
        { id: 'wifi', on: true },
        { id: 'bluetooth', on: true },
        { id: 'airplane', on: false },
        { id: 'nightLight', on: false },
        { id: 'dnd', on: false },
        { id: 'darkStyle', on: true },
        { id: 'idleLock', on: false },
      ])
      expect(snap.power.find((p: any) => p.active).name).toBe('performance')
      expect(snap.audio.sinks).toHaveLength(2)
      expect(snap.wifi.device).toBe('wlan0')
      expect(snap.wifi.networks[0]).toMatchObject({ ssid: 'Nexus', inUse: true, known: true })
      expect(snap.bluetooth.devices).toHaveLength(4)
      expect(snap.bluetooth.devices[3]).toMatchObject({ name: 'TestPods', connected: true })
      expect(snap.vpn.map((v: any) => [v.name, v.active, v.managedBy])).toEqual([
        ['home', true, 'wg-quick'],
        ['wg0', true, 'networkmanager'],
        ['Office', false, 'networkmanager'],
      ])
    })

    it('reports no VPN list when neither nmcli nor wg-quick tunnels exist', async () => {
      const base = defaultSystem()
      system = (cmd, args) => (cmd === 'nmcli' || cmd === 'systemctl' ? enoent() : base(cmd, args))
      const snap = await handlers.state({})
      expect(snap.vpn).toBeNull()
    })

    it('scans Wi-Fi only when asked', async () => {
      const rescanned = (): boolean => calls.some((c) => c.args.join(' ').endsWith('--rescan yes'))
      await handlers.state({})
      expect(rescanned()).toBe(false)
      await handlers.state({ rescan: true })
      expect(rescanned()).toBe(true)
    })

    it('does not list networks while the Wi-Fi radio is off', async () => {
      system = defaultSystem('enabled:disabled:missing:enabled\n')
      const snap = await handlers.state({})
      expect(snap.wifi).toMatchObject({ enabled: false, networks: [] })
      expect(calls.some((c) => c.cmd === 'nmcli' && c.args.includes('list'))).toBe(false)
    })

    it('hides sections whose CLI is missing and reports them', async () => {
      const base = defaultSystem()
      system = (cmd, args) =>
        cmd === 'bluetoothctl' || cmd === 'wpctl' ? enoent() : base(cmd, args)
      const snap = await handlers.state({})
      expect(snap.bluetooth).toBeNull()
      expect(snap.audio).toBeNull()
      expect(snap.missing).toEqual(['wpctl', 'bluetoothctl'])
      expect(snap.toggles.map((t: any) => t.id)).not.toContain('bluetooth')
    })

    it('hides gsettings toggles whose schema is missing', async () => {
      const base = defaultSystem()
      system = (cmd, args) =>
        cmd === 'gsettings' && args[2] === 'night-light-enabled'
          ? fail('No such schema')
          : base(cmd, args)
      const snap = await handlers.state({})
      expect(snap.toggles.map((t: any) => t.id)).not.toContain('nightLight')
      expect(snap.toggles.map((t: any) => t.id)).toContain('dnd')
    })
  })

  describe('toggles', () => {
    it('writes gsettings', async () => {
      await handlers.toggle({ id: 'nightLight', on: true })
      expect(
        ran(
          'gsettings',
          'set',
          'org.gnome.settings-daemon.plugins.color',
          'night-light-enabled',
          'true'
        )
      ).toBe(true)
      await handlers.toggle({ id: 'dnd', on: true })
      expect(
        ran('gsettings', 'set', 'org.gnome.desktop.notifications', 'show-banners', 'false')
      ).toBe(true)
    })

    it('switches radios', async () => {
      await handlers.toggle({ id: 'wifi', on: false })
      expect(ran('nmcli', 'radio', 'wifi', 'off')).toBe(true)
      await handlers.toggle({ id: 'bluetooth', on: true })
      expect(ran('bluetoothctl', 'power', 'on')).toBe(true)
    })

    it('airplane mode remembers and restores the previous radios', async () => {
      system = defaultSystem('enabled:disabled:missing:enabled\n')
      await handlers.toggle({ id: 'airplane', on: true })
      expect(ran('nmcli', 'radio', 'all', 'off')).toBe(true)
      expect(ran('bluetoothctl', 'power', 'off')).toBe(true)
      expect(storage['airplane.json']).toEqual({ wifi: false, wwan: true, bluetooth: true })

      calls = []
      await handlers.toggle({ id: 'airplane', on: false })
      expect(ran('nmcli', 'radio', 'wifi', 'off')).toBe(true)
      expect(ran('nmcli', 'radio', 'wwan', 'on')).toBe(true)
      expect(ran('bluetoothctl', 'power', 'on')).toBe(true)
      expect(storage['airplane.json']).toBeNull()
    })

    it('rejects unknown toggles', async () => {
      await expect(handlers.toggle({ id: 'rm -rf', on: true })).rejects.toThrow()
      expect(calls).toEqual([])
    })

    it('surfaces command failures', async () => {
      system = () => fail('Not authorized')
      await expect(handlers.toggle({ id: 'wifi', on: true })).rejects.toThrow('Not authorized')
    })
  })

  describe('power, audio, bluetooth', () => {
    it('sets a power profile', async () => {
      await handlers['power:set']({ profile: 'balanced' })
      expect(ran('powerprofilesctl', 'set', 'balanced')).toBe(true)
      await expect(handlers['power:set']({ profile: '--x' })).rejects.toThrow()
    })

    it('controls audio devices by id', async () => {
      await handlers['audio:default']({ id: 76 })
      await handlers['audio:volume']({ id: 79, percent: 35 })
      await handlers['audio:mute']({ id: 34 })
      expect(ran('wpctl', 'set-default', '76')).toBe(true)
      expect(ran('wpctl', 'set-volume', '79', '0.35')).toBe(true)
      expect(ran('wpctl', 'set-mute', '34', 'toggle')).toBe(true)
    })

    it('connects, disconnects and removes Bluetooth devices', async () => {
      await handlers['bt:connect']({ mac: '00:11:22:33:44:01' })
      await handlers['bt:disconnect']({ mac: '00:11:22:33:44:01' })
      await handlers['bt:remove']({ mac: '00:11:22:33:44:01' })
      expect(ran('bluetoothctl', 'connect', '00:11:22:33:44:01')).toBe(true)
      expect(ran('bluetoothctl', 'disconnect', '00:11:22:33:44:01')).toBe(true)
      expect(ran('bluetoothctl', 'remove', '00:11:22:33:44:01')).toBe(true)
      await expect(handlers['bt:remove']({ mac: 'nope' })).rejects.toThrow()
    })

    it('opens GNOME Settings on a whitelisted page', async () => {
      await handlers.openSettings({ page: 'bluetooth' })
      expect(core.shell.spawn).toHaveBeenCalledWith('gnome-control-center', ['bluetooth'])
      for (const page of ['display', 'notifications', 'background', 'privacy']) {
        await handlers.openSettings({ page })
        expect(core.shell.spawn).toHaveBeenCalledWith('gnome-control-center', [page])
      }
      await expect(handlers.openSettings({ page: '--evil' })).rejects.toThrow()
    })
  })

  describe('vpn', () => {
    const OFFICE = '5a1b2c3d-0000-4000-8000-000000000003'
    const WG = '5a1b2c3d-0000-4000-8000-000000000002'

    it('brings a VPN up and down by uuid', async () => {
      await handlers['vpn:up']({ uuid: OFFICE })
      expect(ran('nmcli', '--wait', '30', 'connection', 'up', 'uuid', OFFICE)).toBe(true)
      await handlers['vpn:down']({ uuid: WG })
      expect(ran('nmcli', 'connection', 'down', 'uuid', WG)).toBe(true)
    })

    it('refuses connections that are not VPNs (e.g. Wi-Fi), mirrored wg-quick tunnels and junk', async () => {
      await expect(
        handlers['vpn:down']({ uuid: '5a1b2c3d-0000-4000-8000-000000000005' })
      ).rejects.toThrow()
      await expect(
        handlers['vpn:up']({ uuid: '5a1b2c3d-0000-4000-8000-000000000004' })
      ).rejects.toThrow()
      await expect(handlers['vpn:down']({ uuid: 'x; reboot' })).rejects.toThrow()
      expect(calls.some((c) => c.args.includes('up') || c.args.includes('down'))).toBe(false)
    })
  })

  describe('wg-quick tunnels', () => {
    let closeSpawn: (code: number) => void
    let spawnOut: (data: string) => void

    beforeEach(() => {
      core.shell.spawn.mockImplementation(() => ({
        onData: (cb: (d: string) => void) => (spawnOut = cb),
        onClose: (cb: (code: number) => void) => (closeSpawn = cb),
        kill: vi.fn(),
      }))
    })

    it('starts / stops through systemctl (polkit asks for the password) without waiting', async () => {
      const res = await handlers['tunnel:set']({ name: 'home', on: false })
      expect(core.shell.spawn).toHaveBeenCalledWith('systemctl', ['stop', 'wg-quick@home.service'])
      expect(res).toEqual({ id: expect.any(Number) })
      const snap = await handlers.state({})
      expect(snap.tunnelOp).toMatchObject({ name: 'home', on: false, state: 'pending' })
      closeSpawn(0)
      expect((await handlers.state({})).tunnelOp).toBeNull()
    })

    it('reports a failure (e.g. the password dialog was cancelled) in the next state', async () => {
      await handlers['tunnel:set']({ name: 'home', on: false })
      spawnOut('Failed to stop wg-quick@home.service: Access denied\n')
      closeSpawn(1)
      const snap = await handlers.state({})
      expect(snap.tunnelOp).toMatchObject({
        name: 'home',
        state: 'failed',
        error: 'Failed to stop wg-quick@home.service: Access denied',
      })
    })

    it('refuses unknown or invalid tunnels and a second request while one is pending', async () => {
      await expect(handlers['tunnel:set']({ name: 'other', on: true })).rejects.toThrow()
      await expect(handlers['tunnel:set']({ name: 'x;y', on: true })).rejects.toThrow()
      expect(core.shell.spawn).not.toHaveBeenCalled()
      await handlers['tunnel:set']({ name: 'home', on: false })
      await expect(handlers['tunnel:set']({ name: 'home', on: true })).rejects.toThrow()
    })
  })

  describe('wifi', () => {
    it('connects known networks by profile and open ones directly', async () => {
      await handlers['wifi:connect']({ ssid: 'Vega' })
      expect(ran('nmcli', '--wait', '30', 'connection', 'up', 'id', 'Vega')).toBe(true)
      await handlers['wifi:connect']({ ssid: 'Cafe:Guest' })
      expect(ran('nmcli', '--wait', '30', 'device', 'wifi', 'connect', 'Cafe:Guest')).toBe(true)
    })

    it('asks for a password for unknown secured networks', async () => {
      await expect(handlers['wifi:connect']({ ssid: 'EvAğı' })).resolves.toEqual({
        needsPassword: true,
      })
    })

    it('returns details for the connected network', async () => {
      expect(await handlers['wifi:details']({})).toMatchObject({
        connection: 'Nexus',
        gateway: '192.168.1.1',
      })
    })

    it('forgets a saved network', async () => {
      await handlers['wifi:forget']({ ssid: 'Nexus' })
      expect(ran('nmcli', 'connection', 'delete', 'id', 'Nexus')).toBe(true)
      await expect(handlers['wifi:forget']({ ssid: 'Unknown' })).rejects.toThrow()
    })

    describe('new secured network', () => {
      const SECRET = 'hunter2hunter2'

      function withNewNetwork(up: Exec): void {
        const base = defaultSystem()
        system = (cmd, args) => {
          if (cmd === 'mktemp') return ok('/tmp/nuxy-wifi.AbC123\n')
          if (cmd === 'nmcli' && args[1] === 'add') return ok(NMCLI_CON_ADD)
          if (cmd === 'nmcli' && args.includes('passwd-file')) return up
          return base(cmd, args)
        }
      }

      it('passes the password through a 0600 temp file and deletes it', async () => {
        withNewNetwork(ok())
        await handlers['wifi:connectNew']({
          ssid: 'EvAğı',
          security: 'WPA1 WPA2',
          password: SECRET,
        })
        expect(ran('mktemp', '-t', 'nuxy-wifi.XXXXXXXX')).toBe(true)
        expect(core.fs.writeFile).toHaveBeenCalledWith(
          '/tmp/nuxy-wifi.AbC123',
          `802-11-wireless-security.psk:${SECRET}\n`
        )
        expect(
          ran(
            'nmcli',
            '--wait',
            '45',
            'connection',
            'up',
            'uuid',
            '5b0c6c3e-8c6f-4b8e-9d9f-2f1d2c3b4a5e',
            'passwd-file',
            '/tmp/nuxy-wifi.AbC123'
          )
        ).toBe(true)
        expect(core.fs.rm).toHaveBeenCalledWith('/tmp/nuxy-wifi.AbC123')
        expect(calls.some((c) => c.args.some((a) => a.includes(SECRET)))).toBe(false)
      })

      it('removes the half-created profile and the file when activation fails', async () => {
        withNewNetwork(fail('Secrets were required, but not provided', 4))
        await expect(
          handlers['wifi:connectNew']({ ssid: 'EvAğı', security: 'WPA2', password: SECRET })
        ).rejects.toThrow('Secrets were required')
        expect(core.fs.rm).toHaveBeenCalledWith('/tmp/nuxy-wifi.AbC123')
        expect(
          ran('nmcli', 'connection', 'delete', 'uuid', '5b0c6c3e-8c6f-4b8e-9d9f-2f1d2c3b4a5e')
        ).toBe(true)
      })

      it('rejects bad passwords and enterprise networks before touching anything', async () => {
        await expect(
          handlers['wifi:connectNew']({ ssid: 'EvAğı', security: 'WPA2', password: 'short' })
        ).rejects.toThrow()
        await expect(
          handlers['wifi:connectNew']({ ssid: 'Campus', security: 'WPA2 802.1X', password: SECRET })
        ).rejects.toThrow()
        expect(calls).toEqual([])
        expect(core.fs.writeFile).not.toHaveBeenCalled()
      })
    })
  })

  describe('inline eval', () => {
    it('returns nothing for unrelated text or the glance call', async () => {
      expect(await handlers.eval({ text: 'firefox' })).toEqual({ items: [] })
      expect(await handlers.eval({ text: '', glance: true })).toEqual({ items: [] })
    })

    it('offers a one-step toggle with the current state', async () => {
      const { items } = await handlers.eval({ text: 'gece ışığı' })
      expect(items).toEqual([
        expect.objectContaining({
          id: 'com.nuxy.quick-settings',
          title: expect.stringContaining('"from":"state.off","to":"state.on"'),
          execute: {
            channel: 'qs:apply',
            payload: { kind: 'toggle', id: 'nightLight', on: true },
          },
        }),
      ])
    })

    it('sets the volume from "ses 40"', async () => {
      const { items } = await handlers.eval({ text: 'ses 40' })
      expect(items[0].execute).toEqual({
        channel: 'qs:apply',
        payload: { kind: 'volume', target: 'sink', percent: 40 },
      })
    })

    it('connects to a matching known network from "wifi nex"', async () => {
      const { items } = await handlers.eval({ text: 'wifi nex' })
      expect(items).toEqual([
        expect.objectContaining({
          execute: { channel: 'qs:apply', payload: { kind: 'wifi-connect', name: 'Nexus' } },
        }),
      ])
    })

    it('offers the other power profiles', async () => {
      const { items } = await handlers.eval({ text: 'power mode' })
      expect(items.map((i: any) => i.execute.payload.profile)).toEqual(['power-saver', 'balanced'])
    })

    it('"wifi" alone toggles the radio and opens the networks section', async () => {
      const { items } = await handlers.eval({ text: 'wifi' })
      expect(items.map((i: any) => i.execute)).toEqual([
        { channel: 'qs:apply', payload: { kind: 'toggle', id: 'wifi', on: false } },
        { channel: 'qs:open', payload: { section: 'wifi' } },
      ])
    })

    it('qs:apply runs validated actions', async () => {
      await handlers['qs:apply']({ kind: 'volume', target: 'sink', percent: 40 })
      expect(ran('wpctl', 'set-volume', '79', '0.40')).toBe(true)
      await handlers['qs:apply']({ kind: 'power', profile: 'balanced' })
      expect(ran('powerprofilesctl', 'set', 'balanced')).toBe(true)
      await handlers['qs:apply']({ kind: 'wifi-connect', name: 'Nexus' })
      expect(ran('nmcli', '--wait', '30', 'connection', 'up', 'id', 'Nexus')).toBe(true)
      await expect(handlers['qs:apply']({ kind: 'wifi-connect', name: 'Evil' })).rejects.toThrow()
      await expect(
        handlers['qs:apply']({ kind: 'volume', target: 'sink', percent: 500 })
      ).rejects.toThrow()
    })

    it('qs:open opens the tool on a section', async () => {
      expect(await handlers['qs:open']({ section: 'audio' })).toEqual({
        toolId: 'com.nuxy.quick-settings',
        query: '@audio',
      })
      await expect(handlers['qs:open']({ section: 'x' })).rejects.toThrow()
    })
  })
})
