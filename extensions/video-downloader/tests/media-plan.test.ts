// cspell:words xexec
import { describe, it, expect } from 'vitest'
import {
  buildConfigFile,
  buildCookiesFile,
  buildMediaSteps,
  outputBaseName,
  sanitizeBaseName,
  validateMediaPayload,
  type MediaStep,
} from '../utils/media-plan.ts'

/** argv of a download step (fails the test for a merge step). */
function argsOf(step: MediaStep): string[] {
  if (step.kind !== 'download') throw new Error('not a download step')
  return step.args
}

const SECRET_COOKIE = 'session=s3cr3t; token=t0k'
const SECRET_AUTH = 'Bearer abc.def'

describe('validateMediaPayload', () => {
  it('accepts a full payload and normalizes it', () => {
    const r = validateMediaPayload({
      url: 'https://cdn.example.com/master.m3u8',
      audioUrl: 'https://cdn.example.com/a.m3u8',
      formatId: '137',
      fileName: 'Clip',
      referer: 'https://example.com/',
      origin: 'https://example.com',
      userAgent: 'Mozilla/5.0',
      headers: { Authorization: SECRET_AUTH, 'X-Foo': 'bar' },
      cookies: SECRET_COOKIE,
      cookieDomain: 'cdn.example.com',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.headers).toEqual({ Authorization: SECRET_AUTH, 'X-Foo': 'bar' })
    expect(r.value.cookieDomain).toBe('cdn.example.com')
  })

  it.each([
    ['file URL', { url: 'file:///etc/passwd' }],
    ['option-looking URL', { url: '-xexec' }],
    ['--exec URL', { url: '--exec=rm -rf ~' }],
    ['javascript URL', { url: 'javascript:alert(1)' }],
    ['missing url', {}],
    ['non-http audioUrl', { url: 'https://a/b', audioUrl: 'file:///x' }],
    ['non-http referer', { url: 'https://a/b', referer: 'file:///x' }],
    ['newline in user agent', { url: 'https://a/b', userAgent: 'a\nb' }],
    ['newline in header value', { url: 'https://a/b', headers: { X: 'a\r\nInjected: 1' } }],
    ['bad header name', { url: 'https://a/b', headers: { 'X Bad': '1' } }],
    ['cookies without domain', { url: 'https://a/b', cookies: 'a=b' }],
    ['bad cookie domain', { url: 'https://a/b', cookies: 'a=b', cookieDomain: 'a/b' }],
    ['newline in cookies', { url: 'https://a/b', cookies: 'a=b\nc', cookieDomain: 'a' }],
    ['non-string formatId', { url: 'https://a/b', formatId: 5 }],
    ['option-looking formatId', { url: 'https://a/b', formatId: '--exec' }],
  ])('rejects %s', (_label, payload) => {
    expect(validateMediaPayload(payload).ok).toBe(false)
  })

  it('drops headers that must not be forwarded', () => {
    const r = validateMediaPayload({
      url: 'https://a/b',
      headers: {
        Cookie: 'x=y',
        Host: 'evil',
        'Content-Length': '1',
        Range: 'bytes=0-',
        Connection: 'close',
        'Sec-Fetch-Mode': 'cors',
        ':authority': 'a',
        'x-flowpick-proxy': '1',
        Accept: '*/*',
      },
    })
    expect(r.ok && r.value.headers).toEqual({ Accept: '*/*' })
  })
})

describe('buildCookiesFile', () => {
  it('writes Netscape cookie lines scoped to the cookie domain', () => {
    const text = buildCookiesFile('session=s3cr3t; token=t0k; =skip; bare', 'cdn.example.com')
    const lines = text.trim().split('\n')
    expect(lines[0]).toBe('# Netscape HTTP Cookie File')
    expect(lines.slice(1)).toEqual([
      'cdn.example.com\tFALSE\t/\tFALSE\t0\tsession\ts3cr3t',
      'cdn.example.com\tFALSE\t/\tFALSE\t0\ttoken\tt0k',
    ])
  })

  it('keeps "=" inside a cookie value', () => {
    expect(buildCookiesFile('a=b=c', 'x.org')).toContain('\ta\tb=c')
  })
})

describe('buildConfigFile', () => {
  it('writes referer, user agent and headers as quoted yt-dlp options', () => {
    const text = buildConfigFile({
      referer: 'https://example.com/',
      origin: 'https://example.com',
      userAgent: 'Mozilla/5.0 "x"',
      headers: { Authorization: SECRET_AUTH },
    })
    expect(text.split('\n').filter(Boolean)).toEqual([
      '--referer "https://example.com/"',
      '--user-agent "Mozilla/5.0 \\"x\\""',
      '--add-header "Origin:https://example.com"',
      '--add-header "Authorization:Bearer abc.def"',
    ])
  })

  it('escapes backslashes, dollars and backticks', () => {
    expect(buildConfigFile({ userAgent: 'a\\b$c`d' })).toBe('--user-agent "a\\\\b\\$c\\`d"\n')
  })

  it('is empty without context', () => {
    expect(buildConfigFile({})).toBe('')
  })
})

describe('sanitizeBaseName / outputBaseName', () => {
  it('removes path separators and control characters and trims', () => {
    expect(sanitizeBaseName(' a/b\\c\u0000d\n ')).toBe('a_b_c_d')
  })

  it('refuses dot names and leading dots or dashes', () => {
    expect(sanitizeBaseName('..')).toBe('video')
    expect(sanitizeBaseName('.')).toBe('video')
    expect(sanitizeBaseName('.hidden')).toBe('hidden')
    expect(sanitizeBaseName('--exec')).toBe('exec')
    expect(sanitizeBaseName('')).toBe('video')
  })

  it('limits the length', () => {
    expect(sanitizeBaseName('x'.repeat(500)).length).toBe(150)
  })

  it('adds _audio for audio-only downloads unless already there', () => {
    expect(outputBaseName('Song', true)).toBe('Song_audio')
    expect(outputBaseName('Song_audio', true)).toBe('Song_audio')
    expect(outputBaseName('Song', false)).toBe('Song')
  })
})

describe('buildMediaSteps', () => {
  const ctx = {
    dir: '/home/u/Downloads',
    base: 'Clip',
    configPath: '/tmp/nuxy-vd-1/yt-dlp.conf',
    cookiesPath: '/tmp/nuxy-vd-1/cookies.txt',
    extraArgs: ['-4'],
  }

  it('single URL: best video+audio merged to mp4, -- before the URL', () => {
    const steps = buildMediaSteps({ url: 'https://a/v.m3u8' }, ctx)
    expect(steps).toHaveLength(1)
    const args = argsOf(steps[0])
    expect(args.slice(-2)).toEqual(['--', 'https://a/v.m3u8'])
    expect(args).toEqual(
      expect.arrayContaining([
        '--config-locations',
        ctx.configPath,
        '--cookies',
        ctx.cookiesPath,
        '--downloader',
        'm3u8:native',
        '--newline',
        '--continue',
        '--no-mtime',
        '-f',
        'bv*+ba/b',
        '--merge-output-format',
        'mp4',
        '-o',
        '/home/u/Downloads/Clip.%(ext)s',
        '-4',
      ])
    )
    expect(steps[0].kind).toBe('download')
  })

  it('uses the chosen format id', () => {
    const [step] = buildMediaSteps({ url: 'https://a/v', formatId: '137+140' }, ctx)
    expect(argsOf(step)[argsOf(step).indexOf('-f') + 1]).toBe('137+140')
  })

  it('audio only: ba/b, no merge format, _audio name', () => {
    const [step] = buildMediaSteps(
      { url: 'https://a/v', audioOnly: true },
      {
        ...ctx,
        base: 'Clip_audio',
      }
    )
    expect(argsOf(step)[argsOf(step).indexOf('-f') + 1]).toBe('ba/b')
    expect(argsOf(step)).not.toContain('--merge-output-format')
    expect(argsOf(step)).toContain('/home/u/Downloads/Clip_audio.%(ext)s')
  })

  it('separate audio: two downloads into part names, then an ffmpeg copy merge', () => {
    const steps = buildMediaSteps({ url: 'https://a/v.m3u8', audioUrl: 'https://a/a.m3u8' }, ctx)
    expect(steps.map((s) => s.kind)).toEqual(['download', 'download', 'merge'])
    expect(argsOf(steps[0])).toContain('/home/u/Downloads/Clip.v.%(ext)s')
    expect(argsOf(steps[0]).slice(-2)).toEqual(['--', 'https://a/v.m3u8'])
    expect(argsOf(steps[1])).toContain('/home/u/Downloads/Clip.a.%(ext)s')
    expect(argsOf(steps[1]).slice(-2)).toEqual(['--', 'https://a/a.m3u8'])
    expect((steps[2] as { output: string }).output).toBe('/home/u/Downloads/Clip.mp4')
  })

  it('omits --cookies without a cookie file', () => {
    const [step] = buildMediaSteps({ url: 'https://a/v' }, { ...ctx, cookiesPath: null })
    expect(argsOf(step)).not.toContain('--cookies')
  })

  it('never puts cookie or header values in argv', () => {
    const steps = buildMediaSteps({ url: 'https://a/v', audioUrl: 'https://a/a' }, ctx)
    const argv = JSON.stringify(steps)
    expect(argv).not.toContain('s3cr3t')
    expect(argv).not.toContain('Bearer')
  })
})
