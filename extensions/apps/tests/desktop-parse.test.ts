import { describe, it, expect } from 'vitest'
import { parseDesktopEntry, localizedValue } from '../utils/desktop-parse.ts'

const FIREFOX = `
[Desktop Entry]
Type=Application
Name=Firefox
Name[tr]=Firefox Tarayıcı
GenericName=Web Browser
GenericName[tr]=Web Tarayıcısı
Comment=Browse the Web
Icon=firefox
Categories=Network;WebBrowser;
Exec=firefox %u
StartupWMClass=firefox
`

const HIDDEN = `
[Desktop Entry]
Type=Application
Name=Hidden App
NoDisplay=true
Exec=true
`

const NOT_APP = `
[Desktop Entry]
Type=Link
Name=Docs
URL=https://example.com
`

const FLATPAK = `
[Desktop Entry]
Type=Application
Name=Signal
Icon=org.signal.Signal
Categories=Network;InstantMessaging;
X-Flatpak=org.signal.Signal
Exec=/usr/bin/flatpak run org.signal.Signal
`

describe('localizedValue', () => {
  it('prefers Name[lang_REGION], then lang, then plain Name=', () => {
    const map = new Map([
      ['', 'Firefox'],
      ['tr', 'Firefox TR'],
      ['tr_TR', 'Firefox Region'],
    ])
    expect(localizedValue(map, 'tr_TR')).toBe('Firefox Region')
    expect(localizedValue(map, 'tr')).toBe('Firefox TR')
    expect(localizedValue(map, 'de')).toBe('Firefox')
  })
})

describe('parseDesktopEntry', () => {
  it('parses a normal application entry with localized name', () => {
    const app = parseDesktopEntry(FIREFOX, '/usr/share/applications/firefox.desktop', 'tr')
    expect(app).toMatchObject({
      id: 'firefox',
      name: 'Firefox Tarayıcı',
      genericName: 'Web Tarayıcısı',
      icon: 'firefox',
      desktopPath: '/usr/share/applications/firefox.desktop',
      source: 'system',
      flatpakId: null,
    })
    expect(app!.categories).toEqual(['Network', 'WebBrowser'])
  })

  it('returns null for NoDisplay / Hidden / non-Application', () => {
    expect(parseDesktopEntry(HIDDEN, '/usr/share/applications/h.desktop', 'en')).toBeNull()
    expect(
      parseDesktopEntry(
        '[Desktop Entry]\nType=Application\nName=X\nHidden=true\n',
        '/usr/share/applications/x.desktop',
        'en'
      )
    ).toBeNull()
    expect(parseDesktopEntry(NOT_APP, '/usr/share/applications/docs.desktop', 'en')).toBeNull()
  })

  it('reads X-Flatpak and marks flatpak source from path', () => {
    const path = '/var/lib/flatpak/exports/share/applications/org.signal.Signal.desktop'
    const app = parseDesktopEntry(FLATPAK, path, 'en')
    expect(app).toMatchObject({
      id: 'org.signal.Signal',
      source: 'flatpak',
      flatpakId: 'org.signal.Signal',
    })
  })

  it('detects user and snap sources from path', () => {
    const user = parseDesktopEntry(
      '[Desktop Entry]\nType=Application\nName=Mine\nExec=mine\n',
      '/home/user/.local/share/applications/mine.desktop',
      'en'
    )
    expect(user?.source).toBe('user')

    const snap = parseDesktopEntry(
      '[Desktop Entry]\nType=Application\nName=SnapApp\nExec=snap\n',
      '/var/lib/snapd/desktop/applications/code_code.desktop',
      'en'
    )
    expect(snap?.source).toBe('snap')
    expect(snap?.id).toBe('code_code')
  })
})
