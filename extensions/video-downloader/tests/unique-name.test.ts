import { describe, it, expect } from 'vitest'
import { candidateFileName, pickFreeBase } from '../utils/unique-name.ts'

describe('candidateFileName', () => {
  it('returns the name unchanged for the first attempt', () => {
    expect(candidateFileName('file.iso', 1)).toBe('file.iso')
  })

  it('numbers later attempts before the extension', () => {
    expect(candidateFileName('file.iso', 2)).toBe('file (2).iso')
    expect(candidateFileName('file.iso', 10)).toBe('file (10).iso')
  })

  it('keeps compound archive extensions together', () => {
    expect(candidateFileName('archive.tar.gz', 2)).toBe('archive (2).tar.gz')
    expect(candidateFileName('backup.TAR.ZST', 3)).toBe('backup (3).TAR.ZST')
  })

  it('numbers a name without an extension at the end', () => {
    expect(candidateFileName('download', 2)).toBe('download (2)')
  })

  it('treats a leading dot as part of the name, not an extension', () => {
    expect(candidateFileName('.bashrc', 2)).toBe('.bashrc (2)')
  })

  it('uses only the last extension for other multi-dot names', () => {
    expect(candidateFileName('my.report.v2.pdf', 2)).toBe('my.report.v2 (2).pdf')
  })
})

describe('pickFreeBase', () => {
  it('keeps the base when no file starts with it', () => {
    expect(pickFreeBase('Clip', ['Other.mp4', 'Clipper.mp4'])).toBe('Clip')
  })

  it('treats any extension of the base as taken', () => {
    expect(pickFreeBase('Clip', ['Clip.mp4'])).toBe('Clip (2)')
    expect(pickFreeBase('Clip', ['Clip.webm', 'Clip (2).m4a'])).toBe('Clip (3)')
  })

  it('treats a bare name and yt-dlp part files as taken', () => {
    expect(pickFreeBase('Clip', ['Clip'])).toBe('Clip (2)')
    expect(pickFreeBase('Clip', ['Clip.mp4.part'])).toBe('Clip (2)')
  })
})
