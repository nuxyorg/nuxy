import { describe, it, expect } from 'vitest'
import {
  parseInstalledOutput,
  parseSyncInstalledRepos,
  parseOwners,
  parseDesktopCategories,
  parseUpdates,
  parseSize,
} from '../utils/parse.ts'
import { buildLocalRows, filterRemoteRows, collectFacets } from '../utils/filter.ts'
import { parseQuery } from '../utils/query.ts'
import type { InstalledPackage, PackageGroup } from '../types.ts'

const QI = `Name            : mpv
Version         : 1:0.41.0-7.1
Description     : a free media player
URL             : https://mpv.io/
Groups          : None
Depends On      : ffmpeg  libva.so
Required By     : mpvqt  stremio
Installed Size  : 7.50 MiB
Install Date    : Mon Nov  9 21:56:03 2026
Install Reason  : Installed as a dependency for another package

Name            : fish
Version         : 4.0-1
Description     : Smart shell
Groups          : fish-plugins  cachyos
Required By     : None
Installed Size  : 32.00 KiB
Install Date    : Sun Nov  1 10:00:00 2026
Install Reason  : Explicitly installed
`

describe('local parsers', () => {
  it('parseSize converts pacman sizes to bytes', () => {
    expect(parseSize('7.50 MiB')).toBe(7.5 * 1024 * 1024)
    expect(parseSize('32.00 KiB')).toBe(32 * 1024)
    expect(parseSize('1.00 GiB')).toBe(1024 ** 3)
    expect(parseSize('12 B')).toBe(12)
    expect(parseSize('?')).toBe(0)
  })

  it('parseInstalledOutput reads every -Qi record', () => {
    const [mpv, fish] = parseInstalledOutput(QI)
    expect(mpv).toMatchObject({
      name: 'mpv',
      version: '1:0.41.0-7.1',
      description: 'a free media player',
      explicit: false,
      installedSize: 7.5 * 1024 * 1024,
      installDate: new Date('Mon Nov  9 21:56:03 2026').getTime(),
      groups: [],
      requiredBy: ['mpvqt', 'stremio'],
    })
    expect(mpv.fields.map((f) => f.id)).toContain('installDate')
    expect(mpv.fields.find((f) => f.id === 'depends')?.value).toBe('ffmpeg')
    expect(fish).toMatchObject({
      name: 'fish',
      explicit: true,
      groups: ['fish-plugins', 'cachyos'],
    })
  })

  it('parseSyncInstalledRepos picks the repo whose version is installed', () => {
    const sl = `extra mpv 1:0.41.0-7 [installed: 1:0.41.0-7.1]
cachyos-extra-znver4 mpv 1:0.41.0-7.1 [installed]
extra vlc 3.0-1
core fish 4.0-1 [installed]
`
    expect(parseSyncInstalledRepos(sl)).toEqual(
      new Map([
        ['mpv', 'cachyos-extra-znver4'],
        ['fish', 'core'],
      ])
    )
  })

  it('parseOwners maps files to owning packages', () => {
    const out = `/usr/share/applications/mpv.desktop is owned by mpv 1:0.41.0-7.1
error: No package owns /usr/share/applications/x.desktop
`
    expect(parseOwners(out)).toEqual(new Map([['/usr/share/applications/mpv.desktop', 'mpv']]))
  })

  it('parseDesktopCategories reads grep -H output, dropping empty entries', () => {
    const out = `/usr/share/applications/mpv.desktop:Categories=AudioVideo;Audio;Video;Player;
/usr/share/applications/a.desktop:Categories=
`
    expect(parseDesktopCategories(out)).toEqual(
      new Map([['/usr/share/applications/mpv.desktop', ['AudioVideo', 'Audio', 'Video', 'Player']]])
    )
  })

  it('parseUpdates reads "name old -> new" lines', () => {
    expect(parseUpdates('mpv 1:0.41-1 -> 1:0.42-1\nfoo 1 -> 2\n')).toEqual(
      new Map([
        ['mpv', { current: '1:0.41-1', latest: '1:0.42-1' }],
        ['foo', { current: '1', latest: '2' }],
      ])
    )
  })
})

function pkg(name: string, overrides: Partial<InstalledPackage> = {}): InstalledPackage {
  return {
    name,
    version: '1',
    description: `${name} description`,
    repo: 'extra',
    foreign: false,
    explicit: true,
    orphan: false,
    installDate: 0,
    installedSize: 0,
    groups: [],
    categories: [],
    requiredBy: [],
    fields: [],
    ...overrides,
  }
}

const INSTALLED = [
  pkg('mpv', { installDate: 300, installedSize: 10, categories: ['AudioVideo'] }),
  pkg('ffmpeg', { explicit: false, installDate: 100, installedSize: 50 }),
  pkg('yay-bin', { repo: 'aur', foreign: true, installDate: 200, installedSize: 5 }),
  pkg('old-lib', { explicit: false, orphan: true, installDate: 50 }),
  pkg('gnome-shell', { groups: ['gnome'], installDate: 10, installedSize: 99 }),
]

describe('buildLocalRows', () => {
  const names = (q: string, updates = new Map()) =>
    buildLocalRows(INSTALLED, parseQuery(q), updates).map((r) => r.name)

  it('defaults to explicitly installed packages, newest first', () => {
    expect(names('')).toEqual(['mpv', 'yay-bin', 'gnome-shell'])
  })

  it('supports every set filter', () => {
    expect(names('@installed')).toEqual(['mpv', 'yay-bin', 'ffmpeg', 'old-lib', 'gnome-shell'])
    expect(names('@deps')).toEqual(['ffmpeg', 'old-lib'])
    expect(names('@aur')).toEqual(['yay-bin'])
    expect(names('@orphans')).toEqual(['old-lib'])
    expect(names('@updates', new Map([['ffmpeg', { current: '1', latest: '2' }]]))).toEqual([
      'ffmpeg',
    ])
  })

  it('filters by text, repo, group and category', () => {
    expect(names('@installed ff')).toEqual(['ffmpeg'])
    expect(names('@installed description yay')).toEqual(['yay-bin'])
    expect(names('@repo:aur')).toEqual(['yay-bin'])
    expect(names('@group:gnome')).toEqual(['gnome-shell'])
    expect(names('@category:audiovideo')).toEqual(['mpv'])
  })

  it('sorts by size, name or install date', () => {
    expect(names('@installed @sort:size')).toEqual([
      'gnome-shell',
      'ffmpeg',
      'mpv',
      'yay-bin',
      'old-lib',
    ])
    expect(names('@sort:name')).toEqual(['gnome-shell', 'mpv', 'yay-bin'])
  })

  it('builds rows with a single installed source and update info', () => {
    const [row] = buildLocalRows(
      INSTALLED,
      parseQuery('@aur'),
      new Map([['yay-bin', { current: '1', latest: '2' }]])
    )
    expect(row).toMatchObject({
      name: 'yay-bin',
      installed: true,
      sources: [{ repo: 'aur', version: '1', installed: true }],
      update: { current: '1', latest: '2' },
    })
    expect(row.local?.name).toBe('yay-bin')
  })
})

describe('filterRemoteRows', () => {
  const groups: PackageGroup[] = [
    {
      name: 'b',
      description: '',
      installed: false,
      sources: [{ repo: 'aur', version: '1', installed: false }],
    },
    {
      name: 'a',
      description: '',
      installed: false,
      sources: [
        { repo: 'extra', version: '1', installed: false },
        { repo: 'cachyos', version: '1', installed: false },
      ],
    },
  ]

  it('keeps relevance order by default and narrows sources by repo', () => {
    expect(filterRemoteRows(groups, parseQuery('x')).map((g) => g.name)).toEqual(['b', 'a'])
    const [a] = filterRemoteRows(groups, parseQuery('@repo:extra x'))
    expect(a.sources.map((s) => s.repo)).toEqual(['extra'])
  })

  it('sorts by name when asked', () => {
    expect(filterRemoteRows(groups, parseQuery('@sort:name x')).map((g) => g.name)).toEqual([
      'a',
      'b',
    ])
  })
})

describe('collectFacets', () => {
  it('counts repos, groups and categories across installed packages', () => {
    const f = collectFacets(INSTALLED)
    expect(f.repos).toEqual([
      { value: 'extra', count: 4 },
      { value: 'aur', count: 1 },
    ])
    expect(f.groups).toEqual([{ value: 'gnome', count: 1 }])
    expect(f.categories).toEqual([{ value: 'AudioVideo', count: 1 }])
  })
})

describe('comma-separated text filter', () => {
  const pkg = (name: string, description = ''): InstalledPackage =>
    ({
      name,
      version: '1',
      description,
      repo: 'extra',
      foreign: false,
      explicit: true,
      orphan: false,
      installDate: 0,
      installedSize: 0,
      groups: [],
      categories: [],
      requiredBy: [],
      fields: [],
    }) as InstalledPackage

  it('shows packages matching any comma group (AND within a group)', () => {
    const installed = [
      pkg('mpv', 'a free media player'),
      pkg('fish', 'smart shell'),
      pkg('ffmpeg', 'video converter'),
    ]
    const rows = buildLocalRows(installed, parseQuery('@installed mpv, ffmpeg'), new Map())
    expect(rows.map((r) => r.name).sort()).toEqual(['ffmpeg', 'mpv'])
    const andRows = buildLocalRows(
      installed,
      parseQuery('@installed media player, fish'),
      new Map()
    )
    expect(andRows.map((r) => r.name).sort()).toEqual(['fish', 'mpv'])
  })
})
