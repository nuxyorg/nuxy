import { describe, it, expect } from 'vitest'
import { detailRows, progressPercent, progressText } from '../utils/details.ts'
import type { DownloadItem } from '../types.ts'

const GB = 1024 * 1024 * 1024

function item(overrides: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id: 'd1',
    url: 'https://example.com/file.iso',
    fileName: 'file.iso',
    filePath: '/home/user/Downloads/file.iso',
    status: 'downloading',
    bytesDownloaded: 1.1 * GB,
    totalBytes: 2.4 * GB,
    speedBps: 5 * 1024 * 1024,
    error: null,
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:05:00.000Z',
    thumbnail: null,
    ...overrides,
  }
}

const t = (key: string): string => key
const date = (iso: string): string => `D(${iso})`

describe('progressText', () => {
  it('shows downloaded / total when the size is known', () => {
    expect(progressText(item())).toBe('1.1 GB / 2.4 GB')
  })

  it('shows only the downloaded amount when the size is unknown', () => {
    expect(progressText(item({ totalBytes: null }))).toBe('1.1 GB')
  })
})

describe('progressPercent', () => {
  it('rounds downloaded / total to a whole percent', () => {
    expect(progressPercent(item())).toBe(46)
  })

  it('is null when the size is unknown', () => {
    expect(progressPercent(item({ totalBytes: null }))).toBeNull()
  })

  it('caps at 100', () => {
    expect(progressPercent(item({ bytesDownloaded: 3 * GB }))).toBe(100)
  })
})

describe('detailRows', () => {
  it('lists status, location, progress, speed, start time and source of an active download', () => {
    expect(detailRows(item(), t, date)).toEqual([
      { label: 'details.status', value: 'status.downloading' },
      { label: 'details.location', value: '/home/user/Downloads/file.iso' },
      { label: 'details.downloaded', value: '1.1 GB / 2.4 GB (46%)' },
      { label: 'details.speed', value: '5.0 MB/s' },
      { label: 'details.started', value: 'D(2026-11-18T10:00:00.000Z)' },
      { label: 'details.source', value: 'https://example.com/file.iso' },
    ])
  })

  it('shows size and finish time of a completed download, without speed', () => {
    const rows = detailRows(
      item({ status: 'completed', bytesDownloaded: 2.4 * GB, speedBps: 0 }),
      t,
      date
    )
    expect(rows).toContainEqual({ label: 'details.size', value: '2.4 GB' })
    expect(rows).toContainEqual({
      label: 'details.finished',
      value: 'D(2026-11-18T10:05:00.000Z)',
    })
    expect(rows.find((r) => r.label === 'details.speed')).toBeUndefined()
    expect(rows.find((r) => r.label === 'details.downloaded')).toBeUndefined()
  })

  it('includes the error of a failed download', () => {
    const rows = detailRows(item({ status: 'failed', error: 'HTTP 404' }), t, date)
    expect(rows).toContainEqual({ label: 'details.error', value: 'HTTP 404' })
  })

  it('names the owning extension of an external download', () => {
    const rows = detailRows(
      item({ source: { extensionId: 'com.nuxy.video-downloader', jobId: 'j1' } }),
      t,
      date
    )
    expect(rows).toContainEqual({ label: 'details.addedBy', value: 'com.nuxy.video-downloader' })
  })

  it('omits an empty file path', () => {
    const rows = detailRows(item({ filePath: '' }), t, date)
    expect(rows.find((r) => r.label === 'details.location')).toBeUndefined()
  })
})
