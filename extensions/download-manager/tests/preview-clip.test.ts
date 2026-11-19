import { describe, it, expect } from 'vitest'
import {
  CLIP_SEGMENTS,
  clipFfmpegArgs,
  clipFileName,
  clipSegments,
  isVideoFile,
  isVideoItem,
  parseProbeDuration,
} from '../utils/preview-clip.ts'

describe('isVideoFile', () => {
  it('accepts common video containers', () => {
    for (const name of ['a.mp4', 'b.MKV', 'c.webm', 'd.mov', 'e.avi', 'f.m4v', 'g.ts']) {
      expect(isVideoFile(name)).toBe(true)
    }
  })

  it('rejects other files', () => {
    for (const name of ['a.mp3', 'b.iso', 'c', 'mp4', 'd.mp4.part']) {
      expect(isVideoFile(name)).toBe(false)
    }
  })
})

describe('isVideoItem', () => {
  it('reads the extension from the saved path when the name has none (video-downloader titles)', () => {
    expect(isVideoItem({ fileName: 'My Video', filePath: '/d/My Video.webm' })).toBe(true)
  })

  it('falls back to the name before the path is known', () => {
    expect(isVideoItem({ fileName: 'a.mp4' })).toBe(true)
    expect(isVideoItem({ fileName: 'a.mp4', filePath: '' })).toBe(true)
  })

  it('rejects non-video files', () => {
    expect(isVideoItem({ fileName: 'a', filePath: '/d/a.iso' })).toBe(false)
    expect(isVideoItem({ fileName: 'a' })).toBe(false)
  })
})

describe('clipSegments', () => {
  it('takes ten one-second segments spread from 5% to 95% of a long video', () => {
    const segments = clipSegments(1000)
    expect(segments).toHaveLength(CLIP_SEGMENTS)
    expect(segments.every((s) => s.length === 1)).toBe(true)
    expect(segments[0].start).toBe(50)
    expect(segments[CLIP_SEGMENTS - 1].start).toBe(949)
    for (let i = 1; i < segments.length; i++) {
      expect(segments[i].start).toBeGreaterThan(segments[i - 1].start)
    }
  })

  it('keeps every segment inside the video', () => {
    const duration = 20
    for (const s of clipSegments(duration)) {
      expect(s.start).toBeGreaterThanOrEqual(0)
      expect(s.start + s.length).toBeLessThanOrEqual(duration)
    }
  })

  it('uses the first ten seconds of a short video as one segment', () => {
    expect(clipSegments(12)).toEqual([{ start: 0, length: 10 }])
    expect(clipSegments(4.5)).toEqual([{ start: 0, length: 4.5 }])
  })

  it('has nothing to cut from an unknown or empty duration', () => {
    expect(clipSegments(0)).toEqual([])
    expect(clipSegments(Number.NaN)).toEqual([])
  })
})

describe('clipFfmpegArgs', () => {
  it('seeks each segment as its own input and joins them into a silent 480p mp4', () => {
    const args = clipFfmpegArgs('/in/video.mkv', '/out/clip.mp4', [
      { start: 5, length: 1 },
      { start: 50.25, length: 1 },
    ])
    expect(args.slice(0, 3)).toEqual(['-hide_banner', '-v', 'error'])
    expect(args).toContain('-y')
    const inputs = args.flatMap((a, i) => (a === '-i' ? [args[i + 1]] : []))
    expect(inputs).toEqual(['/in/video.mkv', '/in/video.mkv'])
    expect(args.join(' ')).toContain('-ss 5 -t 1 -i /in/video.mkv')
    expect(args.join(' ')).toContain('-ss 50.25 -t 1 -i /in/video.mkv')

    const graph = args[args.indexOf('-filter_complex') + 1]
    expect(graph).toContain('[0:v:0]')
    expect(graph).toContain('[1:v:0]')
    expect(graph).toContain('concat=n=2:v=1:a=0[out]')
    expect(graph).toContain('min(480,ih)')

    expect(args).toContain('-an')
    expect(args.slice(args.indexOf('-map'), args.indexOf('-map') + 2)).toEqual(['-map', '[out]'])
    expect(args.slice(args.indexOf('-movflags'), args.indexOf('-movflags') + 2)).toEqual([
      '-movflags',
      '+faststart',
    ])
    expect(args[args.length - 1]).toBe('/out/clip.mp4')
  })
})

describe('clipFileName', () => {
  it('names the clip after the download id', () => {
    expect(clipFileName('3f2a-9c')).toBe('3f2a-9c.mp4')
  })

  it('replaces characters the cache route would refuse', () => {
    expect(clipFileName('../a b/c')).toBe('___a_b_c.mp4')
  })
})

describe('parseProbeDuration', () => {
  it('reads the seconds ffprobe prints', () => {
    expect(parseProbeDuration('1324.512000\n')).toBeCloseTo(1324.512)
  })

  it('is NaN for garbage', () => {
    expect(parseProbeDuration('N/A\n')).toBeNaN()
    expect(parseProbeDuration('')).toBeNaN()
  })
})
