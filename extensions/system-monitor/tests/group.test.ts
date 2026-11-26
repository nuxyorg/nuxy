// cspell:words konsole qbittorrent Handy Dosyalar
import { describe, it, expect } from 'vitest'
import {
  appIdOfUnit,
  cgroupPath,
  desktopCandidates,
  groupOf,
  parseDesktopName,
  prettyAppName,
} from '../utils/group.ts'
import {
  CGROUP_DOCKER,
  CGROUP_GHOSTTY,
  CGROUP_KERNEL,
  CGROUP_NUXY,
  CGROUP_QBT_SCOPE,
  CGROUP_QBT_SERVICE,
  CGROUP_SESSION,
  CGROUP_SHELL,
  CGROUP_SYSTEM_SERVICE,
} from './fixtures.ts'

const proc = (comm = 'proc', pid = 100, ppid = 1) => ({ pid, ppid, comm })
const user = (leaf: string) =>
  `0::/user.slice/user-1000.slice/user@1000.service/app.slice/${leaf}\n`

describe('cgroupPath', () => {
  it('reads the unified line, else the systemd v1 line', () => {
    expect(cgroupPath(CGROUP_SYSTEM_SERVICE)).toBe('/system.slice/smb.service')
    expect(
      cgroupPath('12:cpuset:/\n1:name=systemd:/user.slice/user-1000.slice/session-2.scope\n0::/\n')
    ).toBe('/user.slice/user-1000.slice/session-2.scope')
  })
})

describe('appIdOfUnit', () => {
  it('GNOME scopes: app-gnome-<id>-<pid>.scope', () => {
    expect(appIdOfUnit('app-gnome-firefox-1234.scope')).toBe('firefox')
    expect(appIdOfUnit('app-gnome-org.qbittorrent.qBittorrent-573799.scope')).toBe(
      'org.qbittorrent.qBittorrent'
    )
    expect(appIdOfUnit('app-gnome-org.gnome.Nautilus-5.scope')).toBe('org.gnome.Nautilus')
  })

  it('unescapes systemd names (\\x2d is a dash)', () => {
    expect(appIdOfUnit('app-gnome-google\\x2dchrome-4242.scope')).toBe('google-chrome')
  })

  it('KDE: app-<id>@<random>.service and app-<id>-<random>.scope', () => {
    expect(appIdOfUnit('app-org.kde.konsole@a1b2c3.service')).toBe('org.kde.konsole')
    expect(appIdOfUnit('app-org.kde.dolphin-a1b2c3d4e5.scope')).toBe('org.kde.dolphin')
  })

  it('Flatpak: app-flatpak-<id>-<pid>.scope', () => {
    expect(appIdOfUnit('app-flatpak-org.mozilla.firefox-77.scope')).toBe('org.mozilla.firefox')
  })

  it('Snap: snap.<name>.<app>-<uuid>.scope', () => {
    expect(appIdOfUnit('snap.firefox.firefox-0f1e2d3c-aaaa-bbbb-cccc-1234567890ab.scope')).toBe(
      'firefox'
    )
  })

  it('terminal surfaces and other transient scopes are not apps', () => {
    expect(appIdOfUnit('app-ghostty-surface-transient-1634617.scope')).toBeNull()
    expect(appIdOfUnit('vte-spawn-0a1b2c3d-1111-2222-3333-444455556666.scope')).toBeNull()
    expect(appIdOfUnit('run-u123.scope')).toBeNull()
    expect(appIdOfUnit('session-2.scope')).toBeNull()
    expect(appIdOfUnit('smb.service')).toBeNull()
  })
})

describe('groupOf', () => {
  it('a GNOME app scope groups by app and can be stopped as a user unit', () => {
    expect(groupOf(CGROUP_QBT_SCOPE, proc('qbittorrent'))).toEqual({
      key: 'app:org.qbittorrent.qBittorrent',
      kind: 'app',
      id: 'org.qbittorrent.qBittorrent',
      unit: { name: 'app-gnome-org.qbittorrent.qBittorrent-573799.scope', user: true },
      container: null,
      system: false,
    })
  })

  it('all processes of one app share a group, whatever their executable', () => {
    const a = groupOf(user('app-gnome-firefox-1234.scope'), proc('firefox'))
    const b = groupOf(user('app-gnome-firefox-1234.scope'), proc('Isolated Web Co'))
    expect(a.key).toBe(b.key)
  })

  it('a Flatpak app groups by its id', () => {
    expect(groupOf(user('app-flatpak-org.mozilla.firefox-77.scope'), proc()).key).toBe(
      'app:org.mozilla.firefox'
    )
  })

  it('a terminal-launched process groups by its executable', () => {
    expect(groupOf(CGROUP_GHOSTTY, proc('node'))).toEqual({
      key: 'exe:node',
      kind: 'exe',
      id: 'node',
      unit: null,
      container: null,
      system: false,
    })
  })

  it('user and system services group by unit', () => {
    expect(groupOf(CGROUP_QBT_SERVICE, proc('qbittorrent-nox'))).toEqual({
      key: 'service:qbittorrent.service',
      kind: 'service',
      id: 'qbittorrent.service',
      unit: { name: 'qbittorrent.service', user: true },
      container: null,
      system: false,
    })
    expect(groupOf(CGROUP_SYSTEM_SERVICE, proc('smbd'))).toMatchObject({
      key: 'service:smb.service',
      unit: { name: 'smb.service', user: false },
    })
    expect(groupOf(CGROUP_SHELL, proc('gnome-shell')).key).toBe(
      'service:org.gnome.Shell@user.service'
    )
  })

  it('a container groups by container id', () => {
    expect(groupOf(CGROUP_DOCKER, proc('postgres'))).toEqual({
      key: 'container:d98bd032fff7',
      kind: 'container',
      id: 'd98bd032fff7',
      unit: null,
      container: {
        runtime: 'docker',
        id: 'd98bd032fff783237d19c35a40c656adf0e637a801c95f1cdbac0932b7c97683',
        name: 'd98bd032fff7',
      },
      system: false,
    })
    expect(
      groupOf(
        '0::/user.slice/user-1000.slice/user@1000.service/user.slice/libpod-0123456789abcdef.scope/container\n',
        proc()
      ).container?.runtime
    ).toBe('podman')
  })

  it('kernel threads form one group', () => {
    expect(groupOf(CGROUP_KERNEL, proc('kworker/0:1', 77, 2)).kind).toBe('kernel')
    expect(groupOf(CGROUP_KERNEL, proc('kthreadd', 2, 0)).kind).toBe('kernel')
  })

  it('login session processes and processes in the user manager group by executable', () => {
    expect(groupOf(CGROUP_SESSION, proc('gdm-wayland-ses')).key).toBe('exe:gdm-wayland-ses')
    expect(
      groupOf('0::/user.slice/user-1000.slice/user@1000.service/init.scope\n', proc('systemd')).key
    ).toBe('exe:systemd')
  })

  it('system: the desktop session, system services, the login session and the kernel', () => {
    const session = (leaf: string) =>
      `0::/user.slice/user-1000.slice/user@1000.service/session.slice/${leaf}\n`
    expect(groupOf(CGROUP_SHELL, proc('gnome-shell')).system).toBe(true)
    expect(groupOf(session('pipewire.service'), proc('pipewire')).system).toBe(true)
    expect(
      groupOf(
        user('app-gnome-session-manager.slice/gnome-session-manager@gnome.service'),
        proc('gnome-session-c')
      ).system
    ).toBe(true)
    expect(groupOf(CGROUP_SYSTEM_SERVICE, proc('smbd')).system).toBe(true)
    expect(groupOf(CGROUP_SESSION, proc('gdm-wayland-ses')).system).toBe(true)
    expect(
      groupOf('0::/user.slice/user-1000.slice/user@1000.service/init.scope\n', proc('systemd'))
        .system
    ).toBe(true)
    expect(groupOf(CGROUP_KERNEL, proc('kworker/0:1', 77, 2)).system).toBe(true)
  })

  it("not system: the user's apps, user services in app.slice, terminal processes", () => {
    expect(groupOf(CGROUP_QBT_SCOPE, proc('qbittorrent')).system).toBe(false)
    expect(groupOf(user('speech-dispatcher.service'), proc('speech-dispatch')).system).toBe(false)
    expect(groupOf(CGROUP_GHOSTTY, proc('node')).system).toBe(false)
  })

  it("Nuxy's own scope is an app like any other (the stop logic protects it)", () => {
    expect(groupOf(CGROUP_NUXY, proc('nuxy')).key).toBe('app:nuxy-desktop')
  })

  it('an unreadable cgroup falls back to the executable', () => {
    expect(groupOf('', proc('bash')).key).toBe('exe:bash')
  })
})

describe('names', () => {
  it('reads Name= from the [Desktop Entry] group, localized when possible', () => {
    const text = `[Desktop Entry]
Type=Application
Name=Files
Name[tr]=Dosyalar
GenericName=File Manager

[Desktop Action new-window]
Name=New Window
`
    expect(parseDesktopName(text, 'en')).toBe('Files')
    expect(parseDesktopName(text, 'tr')).toBe('Dosyalar')
    expect(parseDesktopName(text, 'tr-TR')).toBe('Dosyalar')
    expect(parseDesktopName('[Desktop Entry]\nType=Application\n', 'en')).toBeNull()
  })

  it('looks for the desktop file in the system, user, Flatpak and Snap locations', () => {
    expect(desktopCandidates('org.mozilla.firefox', '/home/u')).toEqual([
      '/usr/share/applications/org.mozilla.firefox.desktop',
      '/usr/local/share/applications/org.mozilla.firefox.desktop',
      '/home/u/.local/share/applications/org.mozilla.firefox.desktop',
      '/var/lib/flatpak/exports/share/applications/org.mozilla.firefox.desktop',
      '/home/u/.local/share/flatpak/exports/share/applications/org.mozilla.firefox.desktop',
      '/var/lib/snapd/desktop/applications/org.mozilla.firefox_org.mozilla.firefox.desktop',
    ])
    expect(desktopCandidates('../etc/passwd', '/home/u')).toEqual([])
  })

  it('prettifies an id without a desktop file', () => {
    expect(prettyAppName('org.qbittorrent.qBittorrent')).toBe('qBittorrent')
    expect(prettyAppName('discord')).toBe('discord')
    expect(prettyAppName('qbittorrent.service')).toBe('qbittorrent')
  })
})
