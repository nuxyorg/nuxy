import { describe, it, expect } from 'vitest'
import {
  buildConvertPlan,
  buildFfmpegArgs,
  buildMagickArgs,
  buildMagickCombineArgs,
  buildPdftoppmPlan,
  buildZipArgs,
} from '../utils/convert.ts'

describe('buildMagickArgs', () => {
  it('passes input then output', () => {
    expect(buildMagickArgs('/in.png', '/out.jpg')).toEqual(['/in.png', '/out.jpg'])
  })

  it('combines many images into a PDF', () => {
    expect(buildMagickCombineArgs(['/a.png', '/b.png'], '/out.pdf', 'pdf')).toEqual([
      '/a.png',
      '/b.png',
      '/out.pdf',
    ])
  })

  it('builds an animated GIF with delay', () => {
    expect(buildMagickCombineArgs(['/a.png', '/b.png'], '/out.gif', 'gif')).toEqual([
      '/a.png',
      '/b.png',
      '-delay',
      '50',
      '-loop',
      '0',
      '/out.gif',
    ])
  })

  it('builds zip args with junk paths', () => {
    expect(buildZipArgs(['/a/b.png', '/c/d.txt'], '/out.zip')).toEqual([
      '-j',
      '-q',
      '/out.zip',
      '--',
      '/a/b.png',
      '/c/d.txt',
    ])
  })
})

describe('buildFfmpegArgs', () => {
  it('builds audio mp3 args', () => {
    const args = buildFfmpegArgs('/in.wav', '/out.mp3', 'audio', 'mp3')
    expect(args).toEqual([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      '/in.wav',
      '-codec:a',
      'libmp3lame',
      '-q:a',
      '2',
      '/out.mp3',
    ])
  })

  it('builds a short gif from video', () => {
    const args = buildFfmpegArgs('/in.mp4', '/out.gif', 'video', 'gif')
    expect(args).toContain('-vf')
    expect(args).toContain('-t')
    expect(args.at(-1)).toBe('/out.gif')
  })

  it('copies streams for mkv', () => {
    const args = buildFfmpegArgs('/in.mp4', '/out.mkv', 'video', 'mkv')
    expect(args).toContain('-codec')
    expect(args).toContain('copy')
  })
})

describe('buildPdftoppmPlan', () => {
  it('uses singlefile page 1 and appends the extension', () => {
    const plan = buildPdftoppmPlan('/in.pdf', '/tmp/out', 'png')
    expect(plan.program).toBe('pdftoppm')
    expect(plan.outputPath).toBe('/tmp/out.png')
    expect(plan.args).toEqual([
      '-png',
      '-singlefile',
      '-f',
      '1',
      '-l',
      '1',
      '-r',
      '150',
      '/in.pdf',
      '/tmp/out',
    ])
  })
})

describe('buildConvertPlan', () => {
  it('routes magick / ffmpeg / pdftoppm', () => {
    expect(buildConvertPlan('/a.png', '/b.webp', 'image', 'webp', 'magick').program).toBe('magick')
    expect(buildConvertPlan('/a.wav', '/b.mp3', 'audio', 'mp3', 'ffmpeg').args).toContain(
      'libmp3lame'
    )
    expect(buildConvertPlan('/a.pdf', '/b.png', 'pdf', 'png', 'pdftoppm').outputPath).toBe('/b.png')
  })

  it('passes every image when combining to PDF', () => {
    const plan = buildConvertPlan('/a.png', '/out.pdf', 'image', 'pdf', 'magick', undefined, [
      '/a.png',
      '/b.png',
      '/c.png',
    ])
    expect(plan.args).toEqual(['/a.png', '/b.png', '/c.png', '/out.pdf'])
  })
})
