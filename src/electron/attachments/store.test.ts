import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'

const electron = vi.hoisted(() => ({
  nativeSize: null as { width: number; height: number } | null,
  clipboardPng: null as Buffer | null,
}))

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: vi.fn(() => ({
      isEmpty: () => electron.nativeSize === null,
      getSize: () => electron.nativeSize ?? { width: 0, height: 0 },
    })),
  },
  clipboard: {
    readImage: vi.fn(() => ({
      isEmpty: () => electron.clipboardPng === null,
      toPNG: () => electron.clipboardPng ?? Buffer.alloc(0),
    })),
  },
}))

import {
  saveAttachment,
  cleanupAttachments,
  resolveAttachmentFile,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_AGE_MS,
} from './store.js'

function png(width: number, height: number, extra = 0): Buffer {
  const buf = Buffer.alloc(33 + extra)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

const sha1 = (buf: Buffer) => crypto.createHash('sha1').update(buf).digest('hex')

describe('attachments store', () => {
  let dir: string
  let srcDir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuxy-att-'))
    srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuxy-att-src-'))
    electron.nativeSize = null
    electron.clipboardPng = null
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(srcDir, { recursive: true, force: true })
  })

  describe('saveAttachment from a data URL', () => {
    it('writes <sha1>.<ext> and returns a QueryAttachment', async () => {
      const buf = png(64, 32)
      const dataUrl = `data:image/png;base64,${buf.toString('base64')}`
      const res = await saveAttachment({ dataUrl }, { dir })
      expect(res).toEqual({
        success: true,
        data: {
          kind: 'image',
          path: path.join(dir, `${sha1(buf)}.png`),
          mime: 'image/png',
          width: 64,
          height: 32,
          size: buf.length,
          sha1: sha1(buf),
        },
      })
      expect(fs.readFileSync(path.join(dir, `${sha1(buf)}.png`))).toEqual(buf)
    })

    it('prefers nativeImage dimensions when it can decode the image', async () => {
      electron.nativeSize = { width: 10, height: 20 }
      const buf = png(64, 32)
      const res = await saveAttachment(
        { dataUrl: `data:image/png;base64,${buf.toString('base64')}` },
        { dir }
      )
      expect(res.success && (res.data as any).width).toBe(10)
    })

    it('uses the sniffed format, not the claimed mime type', async () => {
      const buf = png(4, 4)
      const res = await saveAttachment(
        { dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` },
        { dir }
      )
      expect(res.success && (res.data as any).mime).toBe('image/png')
    })

    it('rejects non-image content', async () => {
      const res = await saveAttachment(
        { dataUrl: `data:image/png;base64,${Buffer.from('nope').toString('base64')}` },
        { dir }
      )
      expect(res).toMatchObject({ success: false, code: 'UNSUPPORTED_IMAGE' })
    })

    it('rejects malformed data URLs', async () => {
      const res = await saveAttachment({ dataUrl: 'data:text/plain,hello' }, { dir })
      expect(res).toMatchObject({ success: false, code: 'INVALID_ARGS' })
    })

    it('rejects images over the 20 MB limit without decoding them', async () => {
      const big = 'A'.repeat(Math.ceil(((ATTACHMENT_MAX_BYTES + 10) * 4) / 3))
      const res = await saveAttachment({ dataUrl: `data:image/png;base64,${big}` }, { dir })
      expect(res).toMatchObject({ success: false, code: 'TOO_LARGE' })
      expect(fs.readdirSync(dir)).toEqual([])
    })
  })

  describe('saveAttachment from a file path', () => {
    it('copies the file into the cache dir', async () => {
      const buf = png(5, 6)
      const src = path.join(srcDir, 'shot.png')
      fs.writeFileSync(src, buf)
      const res = await saveAttachment({ path: src }, { dir })
      expect(res).toMatchObject({
        success: true,
        data: { path: path.join(dir, `${sha1(buf)}.png`), width: 5, height: 6 },
      })
    })

    it('accepts file:// URIs', async () => {
      const buf = png(5, 6)
      const src = path.join(srcDir, 'my shot.png')
      fs.writeFileSync(src, buf)
      const res = await saveAttachment({ path: `file://${encodeURI(src)}` }, { dir })
      expect(res.success).toBe(true)
    })

    it('rejects missing files and relative paths', async () => {
      expect(await saveAttachment({ path: path.join(srcDir, 'nope.png') }, { dir })).toMatchObject({
        success: false,
        code: 'NOT_FOUND',
      })
      expect(await saveAttachment({ path: 'relative.png' }, { dir })).toMatchObject({
        success: false,
        code: 'INVALID_ARGS',
      })
    })

    it('rejects files over the size limit', async () => {
      const src = path.join(srcDir, 'big.png')
      fs.writeFileSync(src, png(1, 1))
      const statSpy = vi.spyOn(fs.promises, 'stat').mockResolvedValueOnce({
        isFile: () => true,
        size: ATTACHMENT_MAX_BYTES + 1,
      } as fs.Stats)
      const res = await saveAttachment({ path: src }, { dir })
      expect(res).toMatchObject({ success: false, code: 'TOO_LARGE' })
      statSpy.mockRestore()
    })
  })

  describe('saveAttachment from the clipboard', () => {
    it('stores the clipboard image as PNG', async () => {
      const buf = png(7, 8)
      electron.clipboardPng = buf
      const res = await saveAttachment({ clipboard: true }, { dir })
      expect(res).toMatchObject({ success: true, data: { mime: 'image/png', sha1: sha1(buf) } })
    })

    it('reports NO_IMAGE when the clipboard holds no image', async () => {
      const res = await saveAttachment({ clipboard: true }, { dir })
      expect(res).toMatchObject({ success: false, code: 'NO_IMAGE' })
    })
  })

  it('rejects an empty payload', async () => {
    expect(await saveAttachment({}, { dir })).toMatchObject({
      success: false,
      code: 'INVALID_ARGS',
    })
    expect(await saveAttachment(null, { dir })).toMatchObject({
      success: false,
      code: 'INVALID_ARGS',
    })
  })

  describe('cleanupAttachments', () => {
    it('removes files older than 24 hours and keeps fresh ones', () => {
      const now = Date.now()
      const oldFile = path.join(dir, 'a'.repeat(40) + '.png')
      const newFile = path.join(dir, 'b'.repeat(40) + '.png')
      fs.writeFileSync(oldFile, 'x')
      fs.writeFileSync(newFile, 'x')
      const old = new Date(now - ATTACHMENT_MAX_AGE_MS - 1000)
      fs.utimesSync(oldFile, old, old)

      const removed = cleanupAttachments({ dir, now })
      expect(removed).toBe(1)
      expect(fs.existsSync(oldFile)).toBe(false)
      expect(fs.existsSync(newFile)).toBe(true)
    })

    it('does nothing when the directory does not exist', () => {
      expect(cleanupAttachments({ dir: path.join(dir, 'missing') })).toBe(0)
    })
  })

  describe('resolveAttachmentFile', () => {
    it('resolves stored attachment names only', () => {
      const name = 'c'.repeat(40) + '.png'
      fs.writeFileSync(path.join(dir, name), 'x')
      expect(resolveAttachmentFile(name, dir)).toBe(path.join(dir, name))
      expect(resolveAttachmentFile('../etc/passwd', dir)).toBeNull()
      expect(resolveAttachmentFile('d'.repeat(40) + '.png', dir)).toBeNull()
      expect(resolveAttachmentFile('foo.png', dir)).toBeNull()
    })
  })
})
