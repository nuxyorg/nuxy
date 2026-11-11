// cspell:words Candau mextra mfirefox Zhang
import { describe, it, expect } from 'vitest'
import {
  parseSearchOutput,
  rankPackages,
  isValidPackageName,
  groupPackages,
  parseInfoOutput,
  preferredSource,
  applyInstalledVersions,
  parseQueryOutput,
} from '../utils/parse.ts'

const YAY_OUTPUT = `extra/firefox 132.0-1 (65.2 MiB 239.1 MiB) (Installed)
    Fast, Private & Safe Web Browser
aur/firefox-nightly 134.0a1-1 (+12 0.50) (Out-of-date: 2024-01-01)
    Nightly build
\u001b[1mextra/\u001b[0mfirefox-i18n-tr 132.0-1 (600 KiB)
    Turkish language pack for Firefox
`

const PACMAN_OUTPUT = `extra/ripgrep 14.1.1-1 [installed]
    A search tool that combines the usability of ag with the raw speed of grep
extra/ripgrep-all 0.10.6-1
    rga: ripgrep, but also search in PDFs, E-Books, Office documents, zip, tar.gz, etc.
`

describe('parseSearchOutput', () => {
  it('parses yay output, stripping ANSI codes and detecting installed state', () => {
    expect(parseSearchOutput(YAY_OUTPUT)).toEqual([
      {
        repo: 'extra',
        name: 'firefox',
        version: '132.0-1',
        description: 'Fast, Private & Safe Web Browser',
        installed: true,
      },
      {
        repo: 'aur',
        name: 'firefox-nightly',
        version: '134.0a1-1',
        description: 'Nightly build',
        installed: false,
      },
      {
        repo: 'extra',
        name: 'firefox-i18n-tr',
        version: '132.0-1',
        description: 'Turkish language pack for Firefox',
        installed: false,
      },
    ])
  })

  it('parses pacman output with lowercase [installed]', () => {
    const res = parseSearchOutput(PACMAN_OUTPUT)
    expect(res.map((p) => [p.name, p.installed])).toEqual([
      ['ripgrep', true],
      ['ripgrep-all', false],
    ])
  })

  it('returns an empty list for empty output', () => {
    expect(parseSearchOutput('')).toEqual([])
  })
})

describe('rankPackages', () => {
  it('puts exact matches first, then prefix matches, keeping order otherwise', () => {
    const pkgs = ['a-firefox', 'firefox-nightly', 'firefox', 'zfox'].map((name) => ({
      repo: 'extra',
      name,
      version: '1',
      description: '',
      installed: false,
    }))
    expect(rankPackages(pkgs, 'firefox').map((p) => p.name)).toEqual([
      'firefox',
      'firefox-nightly',
      'a-firefox',
      'zfox',
    ])
  })
})

describe('isValidPackageName', () => {
  it('accepts arch package names', () => {
    expect(isValidPackageName('firefox')).toBe(true)
    expect(isValidPackageName('lib32-gcc-libs')).toBe(true)
    expect(isValidPackageName('python3.12+extra_x@1')).toBe(true)
  })

  it('rejects shell metacharacters, options and empty input', () => {
    expect(isValidPackageName('')).toBe(false)
    expect(isValidPackageName('foo; rm -rf ~')).toBe(false)
    expect(isValidPackageName('$(id)')).toBe(false)
    expect(isValidPackageName('-Syu')).toBe(false)
  })
})

describe('groupPackages', () => {
  const pkg = (repo: string, name: string, version: string, installed = false) => ({
    repo,
    name,
    version,
    description: `${name} desc`,
    installed,
  })

  it('merges the same package name from several repos into one group, keeping order', () => {
    const groups = groupPackages([
      pkg('extra', 'mpv', '1:0.41.0-7', true),
      pkg('cachyos-extra-znver4', 'mpv', '1:0.41.0-7.1', true),
      pkg('aur', 'mpv-memo-git', 'r39-1'),
    ])
    expect(groups).toEqual([
      {
        name: 'mpv',
        description: 'mpv desc',
        installed: true,
        sources: [
          { repo: 'extra', version: '1:0.41.0-7', installed: true },
          { repo: 'cachyos-extra-znver4', version: '1:0.41.0-7.1', installed: true },
        ],
      },
      {
        name: 'mpv-memo-git',
        description: 'mpv-memo-git desc',
        installed: false,
        sources: [{ repo: 'aur', version: 'r39-1', installed: false }],
      },
    ])
  })

  it('marks the group installed when any source is installed', () => {
    const [g] = groupPackages([pkg('extra', 'a', '1'), pkg('cachyos', 'a', '2', true)])
    expect(g.installed).toBe(true)
  })
})

describe('preferredSource', () => {
  it('prefers the installed source, then the first one', () => {
    const sources = [
      { repo: 'extra', version: '1', installed: false },
      { repo: 'cachyos', version: '2', installed: true },
    ]
    expect(preferredSource(sources)).toEqual(sources[1])
    expect(preferredSource([sources[0]])).toEqual(sources[0])
  })
})

describe('parseInfoOutput', () => {
  const OUT = `Repository      : extra
Name            : mpv
Version         : 1:0.41.0-7
Description     : a free, open source, and cross-platform media player
URL             : https://mpv.io/
Licenses        : GPL-2.0-or-later AND LGPL-2.1-or-later
Groups          : None
Depends On      : alsa-lib  ffmpeg  glibc  libasound.so=2-64  libva.so
Optional Deps   : yt-dlp: for video-sharing websites playback
                  lua52: scripting [installed]
Installed Size  : 6500.51 KiB
Packager        : Robin Candau <antiz@archlinux.org>
`

  it('returns known fields in a fixed order, skipping None/unknown keys', () => {
    expect(parseInfoOutput(OUT)).toEqual([
      { id: 'version', value: '1:0.41.0-7' },
      { id: 'url', value: 'https://mpv.io/' },
      { id: 'licenses', value: 'GPL-2.0-or-later AND LGPL-2.1-or-later' },
      { id: 'depends', value: 'alsa-lib, ffmpeg, glibc' },
      {
        id: 'optionalDeps',
        value: 'yt-dlp: for video-sharing websites playback\nlua52: scripting [installed]',
      },
      { id: 'installedSize', value: '6500.51 KiB' },
      { id: 'packager', value: 'Robin Candau <antiz@archlinux.org>' },
    ])
  })

  it('reads AUR-only fields', () => {
    const aur = `Repository                    : aur
Name                          : mpv-memo-git
Version                       : r39-1
AUR URL                       : https://aur.archlinux.org/packages/mpv-memo-git
Maintainer                    : ZhangHua
Votes                         : 0
Popularity                    : 0.000000
Out-of-date                   : No
`
    expect(parseInfoOutput(aur).map((f) => f.id)).toEqual([
      'version',
      'maintainer',
      'votes',
      'popularity',
      'aurUrl',
      'outOfDate',
    ])
  })

  it('returns an empty list for empty output', () => {
    expect(parseInfoOutput('')).toEqual([])
  })
})

describe('parseQueryOutput', () => {
  it('maps installed package names to versions', () => {
    expect(parseQueryOutput('mpv 1:0.41.0-7.1\nvim 9.1-1\n')).toEqual(
      new Map([
        ['mpv', '1:0.41.0-7.1'],
        ['vim', '9.1-1'],
      ])
    )
  })
})

describe('applyInstalledVersions', () => {
  const group = {
    name: 'mpv',
    description: '',
    installed: true,
    sources: [
      { repo: 'extra', version: '1:0.41.0-7', installed: true },
      { repo: 'cachyos-extra-znver4', version: '1:0.41.0-7.1', installed: true },
    ],
  }

  it('keeps "installed" only on the source matching the installed version', () => {
    const [g] = applyInstalledVersions([group], new Map([['mpv', '1:0.41.0-7.1']]))
    expect(g.sources.map((s) => s.installed)).toEqual([false, true])
    expect(g.installed).toBe(true)
  })

  it('leaves groups alone when no source matches (e.g. an older build is installed)', () => {
    const [g] = applyInstalledVersions([group], new Map([['mpv', '1:0.40.0-1']]))
    expect(g.sources.map((s) => s.installed)).toEqual([true, true])
  })
})
