import { describe, it, expect } from 'vitest'
import { linkDetailRows, linkKindLabel, mediaSummary } from '../utils/link-details.ts'
import type { LinkInfo, MediaInfo } from '../utils/link-probe.ts'

const t = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}${JSON.stringify(params)}` : key

const info: LinkInfo = {
  url: 'https://github.com/a/b/releases/download/v1/x.mp4',
  finalUrl: 'https://assets.example/blob/1',
  status: 206,
  size: 2848208,
  contentType: 'video/mp4',
  fileName: 'x.mp4',
  fileNameFromServer: true,
  lastModified: '2026-10-03T10:26:54.000Z',
  resumable: true,
  server: 'nginx',
  hosts: ['github.com', 'assets.example'],
  kind: 'video',
}

const media: MediaInfo = {
  durationSec: 754,
  width: 1920,
  height: 1080,
  videoCodec: 'h264',
  audioCodec: 'aac',
  audioChannels: 2,
  bitRate: 3956000,
  container: 'QuickTime / MOV',
}

const date = (iso: string): string => `D(${iso.slice(0, 10)})`

describe('mediaSummary', () => {
  it('names resolution and codecs', () => {
    expect(mediaSummary(media)).toBe('1920×1080 · H.264 · AAC')
    expect(mediaSummary({ ...media, width: null, height: null, videoCodec: null })).toBe('AAC')
    expect(mediaSummary({ ...media, videoCodec: 'hevc', audioCodec: 'opus' })).toBe(
      '1920×1080 · HEVC · Opus'
    )
  })
})

describe('linkKindLabel', () => {
  it('uses the kind and the subtype', () => {
    expect(linkKindLabel(info, t)).toBe('link.kind.video · MP4')
    expect(linkKindLabel({ ...info, contentType: null }, t)).toBe('link.kind.video')
    expect(linkKindLabel({ ...info, contentType: 'application/octet-stream' }, t)).toBe(
      'link.kind.video'
    )
  })
})

describe('linkDetailRows', () => {
  it('lists the facts in a fixed order', () => {
    const rows = linkDetailRows(
      { info, media, freeBytes: 10 * 1024 ** 3, dir: '~/Videos' },
      t,
      date
    )
    expect(rows).toEqual([
      { label: 'link.size', value: '2.7 MB' },
      { label: 'link.type', value: 'video/mp4' },
      { label: 'link.video', value: '1920×1080 · H.264 · AAC' },
      { label: 'link.duration', value: '12:34' },
      { label: 'link.bitrate', value: '3.96 Mb/s' },
      { label: 'link.source', value: 'github.com' },
      { label: 'link.servedFrom', value: 'assets.example' },
      { label: 'link.modified', value: 'D(2026-10-03)' },
      { label: 'link.resume', value: 'link.resumeYes' },
      { label: 'link.free', value: 'link.freeIn{"free":"10.0 GB","dir":"~/Videos"}' },
    ])
  })

  it('leaves out what is unknown, and says when the size is', () => {
    const bare: LinkInfo = {
      ...info,
      size: null,
      contentType: null,
      lastModified: null,
      hosts: ['h.example'],
      resumable: false,
      kind: 'file',
    }
    expect(
      linkDetailRows({ info: bare, media: null, freeBytes: null, dir: '~/x' }, t, date)
    ).toEqual([
      { label: 'link.size', value: 'link.unknownSize' },
      { label: 'link.source', value: 'h.example' },
      { label: 'link.resume', value: 'link.resumeNo' },
    ])
  })
})
