import { describe, it, expect } from 'vitest'
import { parseClipboardFilePaths } from './host-handlers.js'

describe('parseClipboardFilePaths', () => {
  it('parses a plain text/uri-list', () => {
    expect(parseClipboardFilePaths('file:///home/user/a.png\nfile:///tmp/b.txt\n')).toEqual([
      '/home/user/a.png',
      '/tmp/b.txt',
    ])
  })

  it('strips the nautilus copy/cut header', () => {
    expect(
      parseClipboardFilePaths('copy\nfile:///home/user/photo.png\nfile:///home/user/doc.pdf\n')
    ).toEqual(['/home/user/photo.png', '/home/user/doc.pdf'])
    expect(parseClipboardFilePaths('cut\nfile:///tmp/x.mp3\n')).toEqual(['/tmp/x.mp3'])
  })

  it('skips comments and non-file lines', () => {
    expect(
      parseClipboardFilePaths('# comment\nhttps://example.com/x\nfile:///only/keep.me\n')
    ).toEqual(['/only/keep.me'])
  })

  it('decodes percent-encoded paths', () => {
    expect(parseClipboardFilePaths('file:///home/user/my%20file.png\n')).toEqual([
      '/home/user/my file.png',
    ])
  })

  it('returns [] for empty or non-file payloads', () => {
    expect(parseClipboardFilePaths('')).toEqual([])
    expect(parseClipboardFilePaths('hello world')).toEqual([])
  })
  it('skips file URLs on a remote host (not a local path)', () => {
    expect(parseClipboardFilePaths('file://nas/share/a.mkv\nfile://localhost/tmp/b.txt\n')).toEqual(
      ['/tmp/b.txt']
    )
  })
})
