import { describe, it, expect } from 'vitest'
import {
  aria2Args,
  clampConnections,
  createAria2OutputParser,
  parseAria2Size,
} from '../utils/aria2.ts'

describe('parseAria2Size', () => {
  it('reads plain bytes and binary units', () => {
    expect(parseAria2Size('0B')).toBe(0)
    expect(parseAria2Size('512B')).toBe(512)
    expect(parseAria2Size('32KiB')).toBe(32 * 1024)
    expect(parseAria2Size('1.5MiB')).toBe(1.5 * 1024 ** 2)
    expect(parseAria2Size('2GiB')).toBe(2 * 1024 ** 3)
    expect(parseAria2Size('1TiB')).toBe(1024 ** 4)
  })

  it('returns null for anything else', () => {
    expect(parseAria2Size('abc')).toBeNull()
    expect(parseAria2Size('')).toBeNull()
  })
})

describe('clampConnections', () => {
  it('keeps 1–16 and rounds', () => {
    expect(clampConnections(8)).toBe(8)
    expect(clampConnections(3.6)).toBe(4)
    expect(clampConnections(0)).toBe(1)
    expect(clampConnections(64)).toBe(16)
  })

  it('falls back to 8 for a non-number', () => {
    expect(clampConnections(undefined)).toBe(8)
    expect(clampConnections('16')).toBe(16)
    expect(clampConnections('x')).toBe(8)
  })
})

describe('aria2Args', () => {
  const base = {
    url: 'https://example.com/file.iso',
    dir: '/home/test/Downloads',
    fileName: 'file.iso',
    connections: 8,
  }

  it('splits the file over the given number of connections', () => {
    const args = aria2Args({ ...base, resume: false })
    expect(args).toEqual(
      expect.arrayContaining(['--max-connection-per-server=8', '--split=8', '--min-split-size=1M'])
    )
    expect(args).toEqual(expect.arrayContaining(['--dir=/home/test/Downloads', '--out=file.iso']))
    expect(args[args.length - 1]).toBe(base.url)
  })

  it('never renames, overwrites or preallocates, and prints a readout every second', () => {
    const args = aria2Args({ ...base, resume: false })
    expect(args).toEqual(
      expect.arrayContaining([
        '--auto-file-renaming=false',
        '--allow-overwrite=false',
        '--file-allocation=none',
        '--summary-interval=1',
        '--enable-color=false',
      ])
    )
    expect(args).not.toContain('--continue=true')
  })

  it('continues the partial file on resume', () => {
    expect(aria2Args({ ...base, resume: true })).toContain('--continue=true')
  })

  it('clamps the connection count', () => {
    expect(aria2Args({ ...base, connections: 99, resume: false })).toContain('--split=16')
  })
})

describe('createAria2OutputParser', () => {
  it('reports progress from readout lines', () => {
    const p = createAria2OutputParser()
    const events = p.push('[#634a8a 32KiB/100MiB(0%) CN:8 DL:668KiB ETA:2m33s]\n')
    expect(events).toEqual([
      { bytesDownloaded: 32 * 1024, totalBytes: 100 * 1024 ** 2, speedBps: 668 * 1024 },
    ])
  })

  it('keeps an unknown total as null', () => {
    const p = createAria2OutputParser()
    expect(p.push('[#1 1.0MiB/0B CN:1 DL:10KiB]\n')).toEqual([
      { bytesDownloaded: 1024 ** 2, totalBytes: null, speedBps: 10 * 1024 },
    ])
  })

  it('joins lines split across chunks', () => {
    const p = createAria2OutputParser()
    expect(p.push('[#1 1MiB/2Mi')).toEqual([])
    expect(p.push('B(50%) CN:4 DL:1MiB]\n')).toEqual([
      { bytesDownloaded: 1024 ** 2, totalBytes: 2 * 1024 ** 2, speedBps: 1024 ** 2 },
    ])
  })

  it('remembers the last error message', () => {
    const p = createAria2OutputParser()
    p.push(
      'Exception: [AbstractCommand.cc:351] errorCode=3 URI=https://x\n' +
        '  -> [HttpSkipResponseCommand.cc:239] errorCode=3 Resource not found\n'
    )
    expect(p.lastError()).toBe('Resource not found')
  })

  it('has no error before one is printed', () => {
    expect(createAria2OutputParser().lastError()).toBeNull()
  })
})
