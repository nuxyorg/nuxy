import { describe, it, expect } from 'vitest'
import { filterTabs, formatBytes, formatSeconds, minutesAgo, sortFormats } from '../utils/view.ts'
import type { FormatView, MediaRowView, TabView } from '../types.ts'

function row(id: string, title: string, host = 'cdn.x.org', file = 'a.m3u8'): MediaRowView {
  return {
    id,
    kind: 'hls',
    title,
    host,
    file,
    quality: null,
    size: null,
    duration: null,
    isLive: false,
    direct: false,
    started: false,
    variants: 0,
    audioTracks: [],
    hasSeparateAudio: false,
  }
}

const tabs: TabView[] = [
  {
    id: 1,
    title: 'Cooking show',
    host: 'food.example',
    browser: 'chrome',
    lastSeen: 0,
    rows: [row('a', 'Pasta'), row('b', 'Soup')],
  },
  {
    id: 2,
    title: 'News',
    host: 'news.example',
    browser: 'firefox',
    lastSeen: 0,
    rows: [row('c', 'Morning', 'video.news.example')],
  },
]

describe('filterTabs', () => {
  it('returns everything for an empty query', () => {
    expect(filterTabs(tabs, ' ')).toBe(tabs)
  })

  it('keeps matching rows only, and whole tabs when the tab matches', () => {
    expect(filterTabs(tabs, 'soup').map((t) => [t.id, t.rows.map((r) => r.id)])).toEqual([
      [1, ['b']],
    ])
    expect(filterTabs(tabs, 'cooking')[0].rows).toHaveLength(2)
    expect(filterTabs(tabs, 'video.news').map((t) => t.id)).toEqual([2])
    expect(filterTabs(tabs, 'zzz')).toEqual([])
  })
})

describe('sortFormats', () => {
  const f = (
    formatId: string,
    resolution: string,
    vcodec: string,
    acodec: string,
    tbr = 0
  ): FormatView => ({
    formatId,
    ext: 'mp4',
    resolution,
    filesize: null,
    note: '',
    vcodec,
    acodec,
    tbr,
  })

  it('puts muxed first, then video only, then audio only, higher first', () => {
    const sorted = sortFormats([
      f('a', 'audio only', 'none', 'mp4a'),
      f('v720', '1280x720', 'avc1', 'none'),
      f('m480', '854x480', 'avc1', 'mp4a'),
      f('m1080', '1920x1080', 'avc1', 'mp4a'),
      f('m1080lo', '1920x1080', 'avc1', 'mp4a', 1),
    ])
    expect(sorted.map((x) => x.formatId)).toEqual(['m1080lo', 'm1080', 'm480', 'v720', 'a'])
  })
})

describe('formatting', () => {
  it('formats bytes, seconds and ages', () => {
    expect(formatBytes(null)).toBeNull()
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatSeconds(642.5)).toBe('10:43')
    expect(formatSeconds(3700)).toBe('1:01:40')
    expect(formatSeconds(0)).toBeNull()
    expect(minutesAgo(0, 125_000)).toBe(2)
    expect(minutesAgo(10, 0)).toBe(0)
  })
})
