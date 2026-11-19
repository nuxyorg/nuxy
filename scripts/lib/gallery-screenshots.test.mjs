import { describe, expect, it } from 'vitest'
import {
  MAX_SOCKET_PATH,
  parseScreenshotArgs,
  screenshotName,
  shortSocketPath,
} from './gallery-screenshots.mjs'

describe('parseScreenshotArgs', () => {
  it('uses defaults: running pnpm dev server, all entries, menu shots, xvfb', () => {
    expect(parseScreenshotArgs([], { tmpdir: '/tmp' })).toEqual({
      theme: '',
      out: '/tmp/nuxy-gallery-default',
      url: 'http://localhost:6899/',
      count: Infinity,
      menu: true,
      xvfb: true,
      deprecated: false,
    })
  })

  it('--deprecated also captures deprecated components', () => {
    expect(parseScreenshotArgs(['--deprecated'], { tmpdir: '/tmp' }).deprecated).toBe(true)
  })

  it('takes the theme as a positional argument or --theme', () => {
    expect(parseScreenshotArgs(['sakura'], { tmpdir: '/tmp' })).toMatchObject({
      theme: 'sakura',
      out: '/tmp/nuxy-gallery-sakura',
    })
    expect(parseScreenshotArgs(['--theme', 'dark'], { tmpdir: '/tmp' }).theme).toBe('dark')
    expect(parseScreenshotArgs(['--theme=light'], { tmpdir: '/tmp' }).theme).toBe('light')
  })

  it('reads --out, --url, --count, --no-menu and --no-xvfb', () => {
    expect(
      parseScreenshotArgs(
        [
          'cursor',
          '--out',
          'shots',
          '--url=http://localhost:7000',
          '--count',
          '3',
          '--no-menu',
          '--no-xvfb',
        ],
        { tmpdir: '/tmp', cwd: '/repo' }
      )
    ).toEqual({
      theme: 'cursor',
      out: '/repo/shots',
      url: 'http://localhost:7000/',
      count: 3,
      menu: false,
      xvfb: false,
      deprecated: false,
    })
  })

  it('rejects unknown flags, a bad count and a missing value', () => {
    expect(() => parseScreenshotArgs(['--nope'])).toThrow(/Unknown option/)
    expect(() => parseScreenshotArgs(['--count', '0'])).toThrow(/--count/)
    expect(() => parseScreenshotArgs(['--count', 'x'])).toThrow(/--count/)
    expect(() => parseScreenshotArgs(['--out'])).toThrow(/--out/)
    expect(() => parseScreenshotArgs(['a', 'b'])).toThrow(/one theme/)
  })

  it('accepts --help', () => {
    expect(parseScreenshotArgs(['--help'])).toEqual({ help: true })
  })
})

describe('shortSocketPath', () => {
  it('stays under the unix socket limit even with a long runtime dir', () => {
    const long = `/run/user/1000/${'x'.repeat(200)}`
    const p = shortSocketPath(4242, { runtimeDir: long, tmpdir: '/tmp' })
    expect(p).toBe('/tmp/nxg-4242.sock')
    expect(Buffer.byteLength(p)).toBeLessThan(MAX_SOCKET_PATH)
  })

  it('prefers the runtime dir when it is short', () => {
    expect(shortSocketPath(7, { runtimeDir: '/run/user/1000', tmpdir: '/tmp' })).toBe(
      '/run/user/1000/nxg-7.sock'
    )
  })

  it('falls back to /tmp when both candidates are too long', () => {
    const long = `/${'y'.repeat(150)}`
    expect(shortSocketPath(7, { runtimeDir: long, tmpdir: long })).toBe('/tmp/nxg-7.sock')
  })
})

describe('screenshotName', () => {
  it('numbers entries and slugs the label', () => {
    expect(screenshotName(3, 'Poster card')).toBe('03-poster-card.png')
    expect(screenshotName(12, 'Nested menu (4 levels)')).toBe('12-nested-menu-4-levels.png')
    expect(screenshotName(0, '')).toBe('00.png')
  })
})
