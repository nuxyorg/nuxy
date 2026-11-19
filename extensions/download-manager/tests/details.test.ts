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
  it('leaves status, progress and speed of an active download to the header and progress bar', () => {
    expect(detailRows(item(), t, date)).toEqual([
      { label: 'details.location', value: '/home/user/Downloads/file.iso' },
      { label: 'details.started', value: 'D(2026-11-18T10:00:00.000Z)' },
      { label: 'details.source', value: 'https://example.com/file.iso' },
    ])
  })

  it('omits progress of a paused download (the progress bar shows it)', () => {
    const rows = detailRows(item({ status: 'paused', speedBps: 0 }), t, date)
    expect(rows.find((r) => r.label === 'details.downloaded')).toBeUndefined()
    expect(rows.find((r) => r.label === 'details.speed')).toBeUndefined()
  })

  it('keeps the downloaded amount while merging, when no progress bar is shown', () => {
    const rows = detailRows(item({ phase: 'merging' }), t, date)
    expect(rows).toContainEqual({ label: 'details.downloaded', value: '1.1 GB / 2.4 GB (46%)' })
    expect(rows.find((r) => r.label === 'details.speed')).toBeUndefined()
  })

  it('keeps the downloaded amount of a failed download', () => {
    const rows = detailRows(item({ status: 'failed', speedBps: 0 }), t, date)
    expect(rows).toContainEqual({ label: 'details.downloaded', value: '1.1 GB / 2.4 GB (46%)' })
  })

  it('never repeats the status shown in the header', () => {
    for (const status of ['downloading', 'paused', 'completed', 'failed'] as const) {
      const rows = detailRows(item({ status }), t, date)
      expect(rows.find((r) => r.label === 'details.status')).toBeUndefined()
    }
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

  it('leaves the error of a failed download to the header callout', () => {
    const rows = detailRows(item({ status: 'failed', error: 'HTTP 404' }), t, date)
    expect(rows.find((r) => r.label === 'details.error')).toBeUndefined()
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
