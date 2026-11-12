/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import manifest from '../manifest.json'

const SHA = 'cd'.repeat(20)
const PATH = `/home/user/.cache/nuxy/attachments/${SHA}.png`
const IMAGE = {
  kind: 'image',
  path: PATH,
  mime: 'image/png',
  width: 4,
  height: 4,
  size: 3,
  sha1: SHA,
}
const BYTES = new Uint8Array([1, 2, 3])

/** Captured on this machine: only afr + osd are installed. */
const LANGS_AFR = 'List of available languages in "/usr/share/tessdata/" (2):\nafr\nosd\n'
const LANGS_FULL = 'List of available languages in "/usr/share/tessdata/" (3):\neng\nosd\ntur\n'

describe('image-actions backend', () => {
  let core: any
  let handlers: Record<string, (payload?: any) => Promise<any>>
  let publicChannels: Set<string>
  let langsOut: string | Error
  let tesseractOut: { stdout: string; stderr?: string; code: number }

  beforeEach(() => {
    ;({ core, handlers, publicChannels } = createMockCore())
    core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key
    langsOut = LANGS_FULL
    tesseractOut = { stdout: 'Hello\nworld\n\nSecond\n', stderr: '', code: 0 }
    core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'tesseract' && args[0] === '--list-langs') {
        if (langsOut instanceof Error) throw langsOut
        return { stdout: langsOut, stderr: '', code: 0 }
      }
      if (cmd === 'tesseract') return tesseractOut
      if (cmd === 'xdg-user-dir') return { stdout: '/home/user/Resimler\n', code: 0 }
      return { stdout: '', stderr: '', code: 0 }
    })
    core.fs.readFileBinary.mockResolvedValue(BYTES)
    core.fs.fileExists.mockResolvedValue(false)
    register(core)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('registers as tool and provider', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'image-actions' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'image-actions' })
  })

  it('exposes exactly the manifest public channels', () => {
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
  })

  it('manifest accepts images and declares the needed permissions', () => {
    expect(manifest.providerAccepts).toEqual(['image'])
    expect(manifest.category).toBe('utilities')
    expect(manifest.permissions).toEqual(
      expect.arrayContaining(['shell', 'clipboard', 'fs', 'network'])
    )
  })

  describe('eval', () => {
    it('returns nothing without an image', async () => {
      expect(await handlers.eval({ text: 'ocr' })).toEqual({ items: [] })
      expect(
        await handlers.eval({ text: '', attachments: [{ ...IMAGE, path: '/etc/passwd' }] })
      ).toEqual({ items: [] })
    })

    it('lists OCR, Lens, Copy and Save for an image with empty text', async () => {
      const { items } = await handlers.eval({ text: '', attachments: [IMAGE] })
      expect(items.map((i: any) => i.execute.channel)).toEqual(['ocr:open', 'lens', 'copy', 'save'])
      expect(items.every((i: any) => i.id === 'com.nuxy.image-actions')).toBe(true)
      expect(items[1].subtitle).toContain('provider.lensSubtitle')
      expect(items[2].execute.payload).toEqual({ path: PATH, mime: 'image/png' })
    })

    it('typed keywords rank the actions', async () => {
      const save = await handlers.eval({ text: 'kaydet', attachments: [IMAGE] })
      expect(save.items[0].execute.channel).toBe('save')
      const lens = await handlers.eval({ text: 'lens', attachments: [IMAGE] })
      expect(lens.items[0].execute.channel).toBe('lens')
      const ask = await handlers.eval({ text: 'sor bu ne', attachments: [IMAGE] })
      expect(ask.items[0].execute).toEqual({ channel: 'ask', payload: { text: 'bu ne' } })
    })

    it('offers "Install OCR languages" when the wanted languages are missing', async () => {
      langsOut = LANGS_AFR
      const { items } = await handlers.eval({ text: '', attachments: [IMAGE] })
      expect(items[0].title).toBe('actions.installOcr')
      expect(items[0].execute).toEqual({
        channel: 'ocr:install',
        payload: { packages: ['tesseract-data-tur', 'tesseract-data-eng'] },
      })
    })

    it('adds tesseract itself when the binary is missing', async () => {
      langsOut = Object.assign(new Error('spawn tesseract ENOENT'), { code: 'ENOENT' })
      const { items } = await handlers.eval({ text: '', attachments: [IMAGE] })
      expect(items[0].execute.payload.packages).toEqual([
        'tesseract',
        'tesseract-data-tur',
        'tesseract-data-eng',
      ])
    })

    it('honours the ocrLanguages setting', async () => {
      core.settings.read.mockImplementation(async (k: string) =>
        k === 'ocrLanguages' ? 'deu+eng' : null
      )
      const { items } = await handlers.eval({ text: '', attachments: [IMAGE] })
      // eng is installed: OCR runs with it, and the missing deu is offered last.
      expect(items[0].execute.channel).toBe('ocr:open')
      expect(items[0].subtitle).toContain('"langs":"eng"')
      expect(items.at(-1).execute).toEqual({
        channel: 'ocr:install',
        payload: { packages: ['tesseract-data-deu'] },
      })
    })
  })

  it('ocr:install opens the Package Manager with the packages', async () => {
    expect(
      await handlers['ocr:install']({ packages: ['tesseract-data-tur', 'tesseract-data-eng'] })
    ).toEqual({ toolId: 'com.nuxy.packages', query: 'tesseract-data-tur, tesseract-data-eng' })
    await expect(handlers['ocr:install']({ packages: ['linux; rm'] })).rejects.toThrow()
  })

  it('ocr:open opens the OCR tool', async () => {
    expect(await handlers['ocr:open']({})).toEqual({ toolId: 'com.nuxy.image-actions', query: '' })
  })

  it('ask hands the question to Ollama', async () => {
    expect(await handlers.ask({ text: 'what is it' })).toEqual({
      toolId: 'com.nuxy.ollama',
      query: 'what is it',
    })
  })

  describe('ocr', () => {
    it('runs tesseract with the installed wanted languages', async () => {
      const res = await handlers.ocr({ path: PATH })
      expect(core.shell.exec).toHaveBeenCalledWith(
        'tesseract',
        [PATH, '-', '-l', 'tur+eng'],
        expect.objectContaining({ maxBuffer: expect.any(Number) })
      )
      expect(res).toEqual({
        status: 'ok',
        text: 'Hello\nworld\n\nSecond\n',
        paragraphs: ['Hello world', 'Second'],
        langs: ['tur', 'eng'],
      })
    })

    it('reports missing languages', async () => {
      langsOut = LANGS_AFR
      expect(await handlers.ocr({ path: PATH })).toEqual({
        status: 'missing',
        packages: ['tesseract-data-tur', 'tesseract-data-eng'],
      })
    })

    it('reports tesseract failures', async () => {
      tesseractOut = { stdout: '', stderr: 'Error: bad image', code: 1 }
      expect(await handlers.ocr({ path: PATH })).toEqual({
        status: 'error',
        message: 'Error: bad image',
      })
    })

    it('refuses paths outside the attachment cache', async () => {
      await expect(handlers.ocr({ path: '/etc/shadow' })).rejects.toThrow()
    })
  })

  it('copy writes the image to the clipboard', async () => {
    expect(await handlers.copy({ path: PATH, mime: 'image/png' })).toEqual({ hide: true })
    expect(core.clipboard.writeImage).toHaveBeenCalledWith('data:image/png;base64,AQID')
  })

  it('copyText writes text', async () => {
    await handlers.copyText({ text: 'abc' })
    expect(core.clipboard.writeText).toHaveBeenCalledWith('abc')
  })

  it('save writes to <Pictures>/Nuxy/<timestamp>.<ext> and reveals the folder', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 10, 8, 9, 10))
    const res = await handlers.save({ path: PATH })
    const dest = '/home/user/Resimler/Nuxy/2026-11-10_080910.png'
    expect(core.fs.mkdir).toHaveBeenCalledWith('/home/user/Resimler/Nuxy', { recursive: true })
    expect(core.fs.writeFile).toHaveBeenCalledWith(dest, BYTES)
    expect(core.shell.exec).toHaveBeenCalledWith('gio', ['open', '/home/user/Resimler/Nuxy'])
    expect(res).toEqual({ hide: true, path: dest })
  })

  it('save falls back to ~/Pictures when xdg-user-dir is unavailable', async () => {
    core.shell.exec.mockImplementation(async (cmd: string) => {
      if (cmd === 'xdg-user-dir') throw new Error('ENOENT')
      return { stdout: '', code: 0 }
    })
    const res = await handlers.save({ path: PATH })
    expect(res.path).toMatch(/^\/home\/user\/Pictures\/Nuxy\/\d{4}-\d{2}-\d{2}_\d{6}\.png$/)
  })

  describe('lens', () => {
    it('uploads and opens the result page', async () => {
      const fetchMock = vi.fn(async () => ({
        status: 302,
        ok: false,
        url: '',
        headers: new Headers({ location: 'https://lens.google.com/search?p=1' }),
      }))
      vi.stubGlobal('fetch', fetchMock)
      expect(await handlers.lens({ path: PATH, mime: 'image/png' })).toEqual({
        hide: true,
        fallback: false,
      })
      expect(core.shell.open).toHaveBeenCalledWith('https://lens.google.com/search?p=1')
      expect(core.clipboard.writeImage).not.toHaveBeenCalled()
    })

    it('falls back to clipboard + lens.google.com when the upload fails', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new Error('network down')
        })
      )
      expect(await handlers.lens({ path: PATH, mime: 'image/png' })).toEqual({
        hide: true,
        fallback: true,
      })
      expect(core.clipboard.writeImage).toHaveBeenCalledWith('data:image/png;base64,AQID')
      expect(core.shell.open).toHaveBeenCalledWith('https://lens.google.com/')
    })
  })
})
