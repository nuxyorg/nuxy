import { describe, it, expect } from 'vitest'
import {
  formatDuration,
  linkKind,
  linkProbeArgs,
  mediaProbeArgs,
  parseContentDisposition,
  parseDfAvail,
  parseLinkProbe,
  parseMediaProbe,
  thumbnailArgs,
} from '../utils/link-probe.ts'

const MARK = '<<nuxy-probe>>'

describe('linkProbeArgs', () => {
  const args = linkProbeArgs('https://example.com/a.iso')

  it('asks for one byte and keeps only the headers', () => {
    expect(args).toEqual(
      expect.arrayContaining(['-r', '0-0', '--max-filesize', '1', '-o', '/dev/null', '-D', '-'])
    )
  })

  it('follows redirects over http(s) only, within a time limit', () => {
    expect(args).toEqual(
      expect.arrayContaining(['-L', '--proto', '=http,https', '--proto-redir', '=http,https'])
    )
    expect(args).toContain('--max-time')
    expect(args.at(-1)).toBe('https://example.com/a.iso')
  })
})

describe('parseContentDisposition', () => {
  it('reads plain, quoted and RFC 5987 names', () => {
    expect(parseContentDisposition('attachment; filename=aria2-1.37.0.tar.xz')).toBe(
      'aria2-1.37.0.tar.xz'
    )
    expect(parseContentDisposition('attachment; filename="My File.zip"')).toBe('My File.zip')
    expect(
      parseContentDisposition(
        `attachment; filename="fallback.txt"; filename*=UTF-8''%E2%82%AC%20report.pdf`
      )
    ).toBe('€ report.pdf')
  })

  it('is null without a name', () => {
    expect(parseContentDisposition('inline')).toBeNull()
    expect(parseContentDisposition('')).toBeNull()
  })
})

describe('linkKind', () => {
  it('goes by the content type first, then the name', () => {
    expect(linkKind('video/mp4', 'x.bin')).toBe('video')
    expect(linkKind('audio/mpeg', null)).toBe('audio')
    expect(linkKind('image/png', null)).toBe('image')
    expect(linkKind('text/html', 'index.html')).toBe('page')
    expect(linkKind('application/octet-stream', 'movie.mkv')).toBe('video')
    expect(linkKind('application/octet-stream', 'linux.iso')).toBe('archive')
    expect(linkKind('application/pdf', 'a.pdf')).toBe('document')
    expect(linkKind(null, 'data.bin')).toBe('file')
  })
})

describe('parseLinkProbe', () => {
  it('reads size, range support and dates from a 206 answer', () => {
    const out = [
      'HTTP/2 206 ',
      'server: nginx',
      'content-type: application/octet-stream',
      'content-length: 1',
      'last-modified: Wed, 23 Sep 2026 14:33:02 GMT',
      'content-range: bytes 0-0/10485760',
      '',
      `${MARK}206|https://proof.example/files/10Mb.dat`,
    ].join('\r\n')
    expect(parseLinkProbe('https://proof.example/files/10Mb.dat', out)).toEqual({
      url: 'https://proof.example/files/10Mb.dat',
      finalUrl: 'https://proof.example/files/10Mb.dat',
      status: 206,
      size: 10485760,
      contentType: 'application/octet-stream',
      fileName: '10Mb.dat',
      fileNameFromServer: false,
      lastModified: '2026-09-23T14:33:02.000Z',
      resumable: true,
      server: 'nginx',
      hosts: ['proof.example'],
      kind: 'file',
    })
  })

  it('follows a redirect chain to the last answer and its file name', () => {
    const out = [
      'HTTP/2 302 ',
      'content-type: text/html; charset=utf-8',
      'location: https://assets.example/blob/1234?sig=x',
      'server: github.com',
      'content-length: 0',
      '',
      'HTTP/2 206 ',
      'server: Blob/1.0',
      'accept-ranges: bytes',
      'content-disposition: attachment; filename=aria2-1.37.0.tar.xz',
      'content-type: application/octet-stream',
      'content-range: bytes 0-0/1705256',
      'content-length: 1',
      '',
      `${MARK}206|https://assets.example/blob/1234?sig=x`,
    ].join('\r\n')
    const info = parseLinkProbe('https://github.com/a/b/releases/download/v1/aria2.tar.xz', out)
    expect(info).toMatchObject({
      status: 206,
      size: 1705256,
      fileName: 'aria2-1.37.0.tar.xz',
      fileNameFromServer: true,
      server: 'Blob/1.0',
      hosts: ['github.com', 'assets.example'],
      finalUrl: 'https://assets.example/blob/1234?sig=x',
      kind: 'archive',
      resumable: true,
    })
  })

  it('takes the full size from a 200 answer that ignored the range', () => {
    const out = [
      'HTTP/2 200 ',
      'content-length: 50000',
      'content-type: application/octet-stream',
      '',
      `${MARK}200|https://h.example/bytes/50000`,
    ].join('\r\n')
    expect(parseLinkProbe('https://h.example/bytes/50000', out)).toMatchObject({
      status: 200,
      size: 50000,
      resumable: false,
    })
  })

  it('keeps an error status and has no size for it', () => {
    const out = [
      'HTTP/2 404 ',
      'content-length: 0',
      'content-type: text/html',
      '',
      `${MARK}404|https://h.example/missing.zip`,
    ].join('\r\n')
    expect(parseLinkProbe('https://h.example/missing.zip', out)).toMatchObject({
      status: 404,
      size: null,
      fileName: 'missing.zip',
    })
  })

  it('decodes the name in the url path', () => {
    const out = `HTTP/1.1 206 Partial Content\r\ncontent-range: bytes 0-0/3\r\n\r\n${MARK}206|https://h.example/a%20b.txt`
    expect(parseLinkProbe('https://h.example/a%20b.txt', out).fileName).toBe('a b.txt')
  })

  it('is null-filled when curl got no answer', () => {
    expect(parseLinkProbe('https://h.example/x', `${MARK}000|https://h.example/x`)).toMatchObject({
      status: null,
      size: null,
      contentType: null,
      resumable: false,
    })
  })
})

describe('media probing', () => {
  it('reads only http(s) with ffprobe / ffmpeg', () => {
    const probe = mediaProbeArgs('https://h.example/v.mp4')
    expect(probe).toEqual(expect.arrayContaining(['-protocol_whitelist', 'http,https,tcp,tls']))
    expect(probe.at(-1)).toBe('https://h.example/v.mp4')
    const thumb = thumbnailArgs('https://h.example/v.mp4', '/c/t.jpg', 12)
    expect(thumb).toEqual(expect.arrayContaining(['-protocol_whitelist', 'http,https,tcp,tls']))
    expect(thumb).toEqual(expect.arrayContaining(['-ss', '12', '-frames:v', '1']))
    expect(thumb.at(-1)).toBe('/c/t.jpg')
  })

  it('parses ffprobe json into the facts shown', () => {
    const json = JSON.stringify({
      streams: [
        { codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 },
        { codec_type: 'audio', codec_name: 'aac', channels: 2, sample_rate: '48000' },
      ],
      format: { duration: '5.758549', bit_rate: '3956000', format_long_name: 'QuickTime / MOV' },
    })
    expect(parseMediaProbe(json)).toEqual({
      durationSec: 5.758549,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      audioCodec: 'aac',
      audioChannels: 2,
      bitRate: 3956000,
      container: 'QuickTime / MOV',
    })
  })

  it('ignores a cover picture as the video stream of an audio file', () => {
    const json = JSON.stringify({
      streams: [
        { codec_type: 'audio', codec_name: 'mp3' },
        { codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
      ],
      format: { duration: '200' },
    })
    expect(parseMediaProbe(json)).toMatchObject({ videoCodec: null, audioCodec: 'mp3' })
  })

  it('is null for output that is not ffprobe json', () => {
    expect(parseMediaProbe('nope')).toBeNull()
  })
})

describe('formatDuration', () => {
  it('writes m:ss or h:mm:ss', () => {
    expect(formatDuration(5.7)).toBe('0:06')
    expect(formatDuration(754)).toBe('12:34')
    expect(formatDuration(3723)).toBe('1:02:03')
  })
})

describe('parseDfAvail', () => {
  it('reads the available bytes', () => {
    expect(parseDfAvail('       Avail\n123456789\n')).toBe(123456789)
    expect(parseDfAvail('')).toBeNull()
  })
})
