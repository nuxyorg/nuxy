import { describe, it, expect } from 'vitest'
import {
  detectFamily,
  extOf,
  findTarget,
  findTargetForPaths,
  isImageBatch,
  missingPackages,
  targetsFor,
  targetsForPaths,
} from '../utils/formats.ts'

describe('extOf / detectFamily', () => {
  it('reads the last extension', () => {
    expect(extOf('/a/b/photo.PNG')).toBe('png')
    expect(extOf('C:\\x\\y.WebP')).toBe('webp')
    expect(extOf('/noext')).toBe('')
  })

  it('classifies media families', () => {
    expect(detectFamily('/x/a.jpg')).toBe('image')
    expect(detectFamily('/x/a.mp3')).toBe('audio')
    expect(detectFamily('/x/a.mkv')).toBe('video')
    expect(detectFamily('/x/a.pdf')).toBe('pdf')
    expect(detectFamily('/x/a.md')).toBe('text')
    expect(detectFamily('/x/a.bin')).toBe('unknown')
  })
})

describe('targetsFor', () => {
  it('lists image targets excluding the source format, including PDF', () => {
    const ids = targetsFor('/tmp/a.png').map((t) => t.id)
    expect(ids).toContain('jpeg')
    expect(ids).toContain('webp')
    expect(ids).toContain('pdf')
    expect(ids).not.toContain('png')
  })

  it('offers zip, combine, and N→N targets for multiple images', () => {
    const rows = targetsForPaths(['/a.png', '/b.png'])
    const ids = rows.map((t) => t.id)
    expect(ids).toContain('zip')
    expect(ids).toContain('pdf')
    expect(ids).toContain('each-webp')
    expect(ids).not.toContain('each-png')
    expect(findTargetForPaths(['/a.png', '/b.png'], 'pdf')?.mode).toBe('combine')
    expect(findTargetForPaths(['/a.png', '/b.png'], 'each-jpeg')?.mode).toBe('each')
    expect(isImageBatch(['/a.png', '/b.png'])).toBe(true)
  })

  it('offers ZIP for mixed files', () => {
    const rows = targetsForPaths(['/a.png', '/notes.txt', '/track.wav'])
    expect(rows.map((t) => t.id)).toEqual(['zip'])
    expect(rows[0]?.mode).toBe('archive')
  })

  it('treats jpg and jpeg as the same source format', () => {
    expect(targetsFor('/tmp/a.jpg').some((t) => t.id === 'jpeg')).toBe(false)
    expect(targetsFor('/tmp/a.jpeg').some((t) => t.ext === 'jpg')).toBe(false)
  })

  it('lists audio / video / pdf targets', () => {
    expect(targetsFor('/tmp/a.wav').map((t) => t.id)).toContain('mp3')
    expect(targetsFor('/tmp/a.mp4').map((t) => t.id)).toContain('webm')
    expect(targetsFor('/tmp/a.pdf').map((t) => t.id)).toEqual(['png', 'jpeg'])
  })

  it('returns no targets for text / unknown', () => {
    expect(targetsFor('/tmp/a.txt')).toEqual([])
    expect(targetsFor('/tmp/a.bin')).toEqual([])
  })

  it('findTarget returns a row or null', () => {
    expect(findTarget('/tmp/a.png', 'webp')?.ext).toBe('webp')
    expect(findTarget('/tmp/a.png', 'png')).toBeNull()
  })

  it('missingPackages maps binaries to install names', () => {
    expect(missingPackages('magick')).toEqual(['imagemagick'])
    expect(missingPackages('ffmpeg')).toEqual(['ffmpeg'])
    expect(missingPackages('pdftoppm')).toEqual(['poppler'])
  })
})
