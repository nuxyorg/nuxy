import { describe, it, expect } from 'vitest'
import {
  filterTabs,
  formatBytes,
  formatSeconds,
  mergedFormatId,
  minutesAgo,
  rowLabel,
  sortFormats,
  toggleMark,
  toggleSubtitle,
  splitSubtitleMarks,
  type FormatMarks,
} from '../utils/view.ts'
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
    preview: null,
    subtitles: 0,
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

describe('rowLabel', () => {
  it('own title, else the file of a direct download, else kind and quality', () => {
    expect(rowLabel({ ...row('a', 'Trailer'), quality: '720p' }, 'HLS')).toBe('Trailer')
    expect(rowLabel({ ...row('a', '', 'x', 'clip.mp4'), direct: true }, 'Video')).toBe('clip.mp4')
    expect(rowLabel({ ...row('a', ''), quality: '1080p' }, 'HLS')).toBe('HLS 1080p')
    expect(rowLabel(row('a', ''), 'HLS')).toBe('HLS')
  })
})

describe('format marks (Space)', () => {
  const fmt = (formatId: string, vcodec: string, acodec: string): FormatView => ({
    formatId,
    ext: 'mp4',
    resolution: '',
    filesize: null,
    note: '',
    vcodec,
    acodec,
  })
  const video = fmt('137', 'avc1', 'none')
  const video2 = fmt('248', 'vp9', 'none')
  const audio = fmt('140', 'none', 'mp4a')
  const audio2 = fmt('251', 'none', 'opus')
  const muxed = fmt('22', 'avc1', 'mp4a')
  const empty: FormatMarks = { video: null, audio: [], subtitles: [] }
  const list = [video, video2, audio, audio2, muxed]
  const toggle = (m: FormatMarks, f: FormatView) => toggleMark(m, f, list)

  it('one video and several audio formats merge as video+audio+audio', () => {
    const m = toggle(toggle(toggle(empty, audio), video), audio2)
    expect(m).toEqual({ video: '137', audio: ['140', '251'], subtitles: [] })
    expect(mergedFormatId(m)).toBe('137+140+251')
  })

  it('a second video replaces the first; marking a mark again removes it', () => {
    const m = toggle(toggle(empty, video), video2)
    expect(m.video).toBe('248')
    expect(toggle(m, video2).video).toBeNull()
    expect(toggle(toggle(empty, audio), audio).audio).toEqual([])
  })

  it('a format with its own audio stands alone', () => {
    expect(toggle({ ...empty, audio: ['140'] }, muxed)).toEqual({ ...empty, video: '22' })
    expect(toggle({ ...empty, video: '22' }, audio)).toEqual({ ...empty, audio: ['140'] })
  })

  it('HLS audio renditions without codecs count as audio ("audio only")', () => {
    const hlsVideo = { ...fmt('3788', 'none', 'none'), resolution: '1920x1080' }
    const hlsAudio = { ...fmt('group-Turkish', 'none', 'none'), resolution: 'audio only' }
    const l = [hlsVideo, hlsAudio]
    const m = toggleMark(toggleMark(empty, hlsVideo, l), hlsAudio, l)
    expect(m).toEqual({ ...empty, video: '3788', audio: ['group-Turkish'] })
    expect(sortFormats([hlsAudio, hlsVideo]).map((f) => f.formatId)).toEqual([
      '3788',
      'group-Turkish',
    ])
  })

  it('subtitles toggle on their own, any number', () => {
    const m = toggleSubtitle(toggleSubtitle(empty, 'ytdlp:tr'), 'page:9')
    expect(m.subtitles).toEqual(['ytdlp:tr', 'page:9'])
    expect(toggleSubtitle(m, 'ytdlp:tr').subtitles).toEqual(['page:9'])
    expect(splitSubtitleMarks(m.subtitles)).toEqual({ langs: ['tr'], page: ['9'] })
    expect(mergedFormatId(m)).toBeNull()
  })

  it('nothing marked, nothing merged', () => {
    expect(mergedFormatId(empty)).toBeNull()
    expect(mergedFormatId({ ...empty, audio: ['140'] })).toBe('140')
  })
})
