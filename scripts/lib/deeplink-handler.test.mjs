import { describe, expect, it } from 'vitest'
import { buildDesktopEntry, removeMimeDefault } from './deeplink-handler.mjs'

describe('buildDesktopEntry', () => {
  it('registers x-scheme-handler/nuxy with absolute node and script paths', () => {
    const entry = buildDesktopEntry('/usr/bin/node', '/home/u/nuxy/scripts/nuxy-open.mjs')
    expect(entry).toContain('MimeType=x-scheme-handler/nuxy;')
    expect(entry).toContain('Exec="/usr/bin/node" "/home/u/nuxy/scripts/nuxy-open.mjs" %u')
    expect(entry).toContain('NoDisplay=true')
    expect(entry.startsWith('[Desktop Entry]\n')).toBe(true)
  })
})

describe('removeMimeDefault', () => {
  it('removes only our x-scheme-handler/nuxy default', () => {
    const list = [
      '[Default Applications]',
      'x-scheme-handler/magnet=nuxy-torrent.desktop',
      'x-scheme-handler/nuxy=nuxy-open.desktop',
      '',
      '[Added Associations]',
      'x-scheme-handler/nuxy=nuxy-open.desktop;',
      'text/plain=gedit.desktop',
      '',
    ].join('\n')
    expect(removeMimeDefault(list)).toBe(
      [
        '[Default Applications]',
        'x-scheme-handler/magnet=nuxy-torrent.desktop',
        '',
        '[Added Associations]',
        'text/plain=gedit.desktop',
        '',
      ].join('\n')
    )
  })

  it('keeps a nuxy handler that belongs to another desktop file', () => {
    const list = 'x-scheme-handler/nuxy=nuxy2.desktop\n'
    expect(removeMimeDefault(list)).toBe(list)
  })
})
