// cspell:words normalised gjs
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { createColorTool, EXT_ID, MAX_RECENTS, PICK_WAIT_MS } from '../backend.ts'
import manifest from '../manifest.json'
import { encodePng, threeBlocks } from './png-fixture.ts'
import { t } from './helpers.ts'

const SHA = 'a'.repeat(40)
const PNG_PATH = `/home/user/.cache/nuxy/attachments/${SHA}.png`
const JPG_PATH = `/home/user/.cache/nuxy/attachments/${SHA}.jpg`

type ExecResult = { stdout: string; stderr?: string; code: number }
type Program = (args: string[]) => ExecResult | Promise<ExecResult>

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let settings: Record<string, unknown>
let stored: unknown
let programs: Record<string, Program>
let calls: Array<{ prog: string; args: string[]; secs: number }>

function setup(
  env: Record<string, string> = { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'GNOME' }
) {
  settings = {}
  stored = null
  calls = []
  programs = {}
  ;({ core, handlers, publicChannels } = createMockCore({
    settings: { read: vi.fn(async (k: string) => settings[k] ?? null), write: vi.fn() },
    storage: {
      read: vi.fn(async () => stored),
      write: vi.fn(async (_f: string, data: unknown) => {
        stored = data
      }),
    },
    fs: {
      readFileBinary: vi.fn(async (p: string) => {
        if (p === PNG_PATH) return await encodePng(100, 10, (x) => threeBlocks(x, 100))
        return new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
      }),
    },
    shell: {
      open: vi.fn(),
      exec: vi.fn(async (cmd: string, args: string[]) => {
        expect(cmd).toBe('timeout')
        const [, , secs, prog, ...rest] = args
        calls.push({ prog, args: rest, secs: Number(secs) })
        const h = programs[prog]
        if (!h)
          return {
            stdout: '',
            stderr: `timeout: failed to run command '${prog}': No such file or directory`,
            code: 127,
          }
        return h(rest)
      }),
    },
  }))
  core.i18n.t = vi.fn(t)
  createColorTool(core, { env })
}

const evaluate = (text: string, extra: object = {}) => handlers.eval({ text, ...extra })
const image = (path = PNG_PATH) => ({
  kind: 'image',
  path,
  mime: path.endsWith('.png') ? 'image/png' : 'image/jpeg',
  width: 100,
  height: 10,
  size: 1,
  sha1: SHA,
})

describe('color-tool backend', () => {
  beforeEach(() => setup())
  afterEach(() => vi.useRealTimers())

  it('registers a tool and a provider; public channels match the manifest', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'color-tool' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'color-tool' })
    expect([...publicChannels].sort()).toEqual([...manifest.ipc.public].sort())
    expect(manifest.id).toBe(EXT_ID)
    expect(manifest.providerAccepts).toEqual(['image'])
  })

  it('a typed color answers in one row; Enter copies, ⇧Enter opens the tool', async () => {
    const res = await evaluate('#ff8800')
    expect(res.items).toEqual([
      {
        id: `${EXT_ID}:color`,
        title: '#ff8800',
        subtitle: 'rgb(255 136 0) · oklch(0.7442 0.1812 56.46)',
        value: '#ff8800',
        icon: 'contrast',
        confidence: 0.9,
        openTool: EXT_ID,
        toolQuery: '#ff8800',
      },
    ])
  })

  it('the copied value follows defaultFormat and hexCase', async () => {
    settings = { defaultFormat: 'oklch', hexCase: 'upper' }
    const [item] = (await evaluate('rgb(255 136 0)')).items
    expect(item.title).toBe('#FF8800')
    expect(item.value).toBe('oklch(0.7442 0.1812 56.46)')
  })

  it('a pair answers with its contrast', async () => {
    const [item] = (await evaluate('#9ca3af on #ffffff')).items
    expect(item.title).toBe(t('provider.pair', { ratio: '2.53 : 1', verdict: t('contrast.fails') }))
    expect(item.value).toBe('2.53 : 1')
  })

  it('stays silent for names, bare numbers, invalid text and the glance', async () => {
    for (const text of ['tomato', '16746496', 'hello', ''])
      expect((await evaluate(text)).items).toEqual([])
    expect((await evaluate('#ff8800', { glance: true })).items).toEqual([])
  })

  it('an image attachment gives a palette row that opens the tool; decoded once', async () => {
    const res = await evaluate('', { attachments: [image()] })
    expect(res.items).toEqual([
      expect.objectContaining({
        id: `${EXT_ID}:palette`,
        title: t('provider.palette'),
        subtitle: '#ff8800 · #7c3aed · #ffffff',
        execute: { channel: 'palette:open', payload: {} },
        icon: 'contrast',
      }),
    ])
    expect(await handlers['palette:open']({})).toEqual({ toolId: EXT_ID, query: '' })
    expect(await handlers.palette({ path: PNG_PATH })).toEqual({
      status: 'ok',
      colors: [
        { hex: '#ff8800', share: 0.5 },
        { hex: '#7c3aed', share: 0.3 },
        { hex: '#ffffff', share: 0.2 },
      ],
    })
    expect(core.fs.readFileBinary).toHaveBeenCalledTimes(1)
  })

  it('never reads a path outside the attachment cache', async () => {
    expect((await evaluate('', { attachments: [image('/etc/passwd')] })).items).toEqual([])
    expect(await handlers.palette({ path: '/etc/passwd' })).toEqual({ status: 'failed' })
    expect(core.fs.readFileBinary).not.toHaveBeenCalled()
  })

  it('other image types go through ImageMagick under a time limit; missing → "required"', async () => {
    const missing = await handlers.palette({ path: JPG_PATH })
    expect(missing).toEqual({
      status: 'missing',
      missing: { program: 'magick', pkg: 'imagemagick' },
    })
    programs.magick = () => ({ stdout: 'P3\n2 1\n255\n255 136 0\n255 136 0\n', code: 0 })
    const ok = await handlers.palette({ path: JPG_PATH })
    expect(ok).toEqual({ status: 'ok', colors: [{ hex: '#ff8800', share: 1 }] })
    const magick = calls.filter((c) => c.prog === 'magick')
    expect(magick.at(-1)!.args).toEqual([
      JPG_PATH,
      '-resize',
      '128x128>',
      '-depth',
      '8',
      '-compress',
      'none',
      'ppm:-',
    ])
    expect(magick.every((c) => c.secs > 0 && c.secs <= 15)).toBe(true)
  })

  it('pick: the portal on GNOME, every command under timeout; the color becomes a recent', async () => {
    programs.gjs = (args) => {
      expect(args[0]).toBe('-c')
      expect(args[1]).toContain('PickColor')
      return { stdout: 'RESPONSE 0 0 1 0\n', code: 0 }
    }
    const res = await handlers.pick({})
    expect(res).toEqual({ status: 'ok', hex: '#00ff00', method: 'portal' })
    expect(calls.map((c) => c.prog)).toEqual(['gjs'])
    expect(calls.every((c) => c.secs > 0 && c.secs <= 70)).toBe(true)
    expect((await handlers.colors()).recents).toEqual(['#00ff00'])
  })

  it('pick: nothing installed reports what is required', async () => {
    const res = await handlers.pick({})
    expect(res.status).toBe('missing')
    expect(res.missing.map((m: { program: string }) => m.program)).toEqual([
      'gjs',
      'hyprpicker',
      'grim',
    ])
  })

  it('pick: a slow pick answers pending within the invoke limit; polls collect the color', async () => {
    vi.useFakeTimers()
    let answer: (r: ExecResult) => void = () => {}
    programs.gjs = () => new Promise<ExecResult>((resolve) => (answer = resolve))
    const first = handlers.pick({})
    await vi.advanceTimersByTimeAsync(PICK_WAIT_MS)
    expect(await first).toEqual({ status: 'pending' })
    expect(PICK_WAIT_MS).toBeLessThan(15_000)

    const poll = handlers.pick({ poll: true })
    await vi.advanceTimersByTimeAsync(1000)
    answer({ stdout: 'RESPONSE 0 0 1 0\n', code: 0 })
    expect(await poll).toEqual({ status: 'ok', hex: '#00ff00', method: 'portal' })
    // One picker run for the whole pick.
    expect(calls.filter((c) => c.prog === 'gjs')).toHaveLength(1)
    // Nothing left to collect.
    expect(await handlers.pick({ poll: true })).toEqual({
      status: 'failed',
      message: 'no pick in progress',
    })
  })

  it('pick: a new pick never returns the stale result of an abandoned one', async () => {
    vi.useFakeTimers()
    let answer: (r: ExecResult) => void = () => {}
    programs.gjs = () => new Promise<ExecResult>((resolve) => (answer = resolve))
    const first = handlers.pick({})
    await vi.advanceTimersByTimeAsync(PICK_WAIT_MS)
    expect(await first).toEqual({ status: 'pending' })
    answer({ stdout: 'RESPONSE 0 0 1 0\n', code: 0 })
    await vi.advanceTimersByTimeAsync(0)

    programs.gjs = () => ({ stdout: 'RESPONSE 0 1 0 0\n', code: 0 })
    expect(await handlers.pick({})).toEqual({ status: 'ok', hex: '#ff0000', method: 'portal' })
  })

  it('recents: newest first, no duplicates, at most MAX_RECENTS, only valid colors', async () => {
    for (let i = 0; i < MAX_RECENTS + 3; i++)
      await handlers.addRecent({ hex: `#0000${i.toString(16).padStart(2, '0')}` })
    await handlers.addRecent({ hex: '#000001' })
    await handlers.addRecent({ hex: 'javascript:alert(1)' })
    const { recents } = await handlers.colors()
    expect(recents).toHaveLength(MAX_RECENTS)
    expect(recents[0]).toBe('#000001')
    expect(new Set(recents).size).toBe(recents.length)
  })

  it('favourites toggle', async () => {
    expect(await handlers.toggleFavourite({ hex: '#FF8800' })).toEqual({ favourite: true })
    expect((await handlers.colors()).favourites).toEqual(['#ff8800'])
    expect(await handlers.toggleFavourite({ hex: '#ff8800' })).toEqual({ favourite: false })
    expect((await handlers.colors()).favourites).toEqual([])
  })

  it('settings are normalised', async () => {
    settings = { hexCase: 'upper', picker: 'bogus' }
    expect(await handlers.settings()).toMatchObject({ hexCase: 'upper', picker: 'auto' })
  })
})
