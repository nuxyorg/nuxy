// cspell:words xexec multistreams muxing matroska Türkçe
import { describe, it, expect } from 'vitest'
import {
  buildConfigFile,
  buildCookiesFile,
  buildMediaSteps,
  outputContainer,
  partKind,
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
    ['non-image data thumbnail', { url: 'https://a/b', thumbnail: 'data:text/html;base64,PGI+' }],
    ['non-array subtitleLangs', { url: 'https://a/b', subtitleLangs: 'en' }],
    ['comma in a subtitle lang', { url: 'https://a/b', subtitleLangs: ['en,tr'] }],
    ['empty subtitle lang', { url: 'https://a/b', subtitleLangs: [''] }],
    ['newline in a subtitle lang', { url: 'https://a/b', subtitleLangs: ['en\n'] }],
    ['too many subtitle langs', { url: 'https://a/b', subtitleLangs: Array(51).fill('en') }],
    ['non-array subtitleUrls', { url: 'https://a/b', subtitleUrls: 'https://a/s.vtt' }],
    ['file subtitle url', { url: 'https://a/b', subtitleUrls: [{ url: 'file:///etc/passwd' }] }],
    [
      'newline in a subtitle name',
      { url: 'https://a/b', subtitleUrls: [{ url: 'https://a/s.vtt', name: 'a\nb' }] },
    ],
    [
      'too many subtitle urls',
      { url: 'https://a/b', subtitleUrls: Array(21).fill({ url: 'https://a/s.vtt' }) },
    ],
    ['non-object partLabels', { url: 'https://a/b', partLabels: 'x' }],
    ['newline in a part label', { url: 'https://a/b', partLabels: { '140': 'a\nb' } }],
    ['file thumbnail', { url: 'https://a/b', thumbnail: 'file:///etc/passwd' }],
    [
      'huge thumbnail',
      { url: 'https://a/b', thumbnail: `data:image/png;base64,${'A'.repeat(800_000)}` },
    ],
  ])('rejects %s', (_label, payload) => {
    expect(validateMediaPayload(payload).ok).toBe(false)
  })

  it('keeps page subtitle URLs and part labels', () => {
    const r = validateMediaPayload({
      url: 'https://a/b',
      subtitleUrls: [
        { url: 'https://a/tr.srt', lang: 'tr', name: 'Türkçe' },
        { url: 'https://a/x.vtt' },
      ],
      partLabels: { '140': 'Turkish', tr: 'Türkçe' },
    })
    expect(r.ok && r.value.subtitleUrls).toEqual([
      { url: 'https://a/tr.srt', lang: 'tr', name: 'Türkçe' },
      { url: 'https://a/x.vtt' },
    ])
    expect(r.ok && r.value.partLabels).toEqual({ '140': 'Turkish', tr: 'Türkçe' })
  })

  it('keeps subtitle languages', () => {
    const r = validateMediaPayload({ url: 'https://a/b', subtitleLangs: ['en', 'pt-BR'] })
    expect(r.ok && r.value.subtitleLangs).toEqual(['en', 'pt-BR'])
  })

  it('keeps an image data URL or http(s) thumbnail', () => {
    for (const thumbnail of ['data:image/jpeg;base64,/9j/AA==', 'https://img.example.com/t.jpg']) {
      const r = validateMediaPayload({ url: 'https://a/b', thumbnail })
      expect(r.ok && r.value.thumbnail).toBe(thumbnail)
    }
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
        '--fragment-retries',
        '30',
        '--abort-on-unavailable-fragments',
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

  it('several audio formats: --audio-multistreams, merged into mkv', () => {
    const [step] = buildMediaSteps({ url: 'https://a/v', formatId: 'v1+a1+a2' }, ctx)
    const args = argsOf(step)
    expect(args).toContain('--audio-multistreams')
    expect(args[args.indexOf('--merge-output-format') + 1]).toBe('mkv')
  })

  it('subtitles: written and embedded, merged into mkv, langs escaped and exact', () => {
    const [step] = buildMediaSteps(
      { url: 'https://a/v', formatId: 'v1+a1', subtitleLangs: ['en', 'pt-BR', 'zh.Hans'] },
      ctx
    )
    const args = argsOf(step)
    expect(args).toContain('--embed-subs')
    // --write-subs would also keep the .vtt files next to the video after embedding.
    expect(args).not.toContain('--write-subs')
    expect(args).toContain('--sub-langs=en,pt\\-BR,zh\\.Hans')
    expect(args).not.toContain('--audio-multistreams')
    expect(args[args.indexOf('--merge-output-format') + 1]).toBe('mkv')
    expect(args.slice(-2)).toEqual(['--', 'https://a/v'])
  })

  it('one video and one audio stay mp4 without subtitle options', () => {
    const args = argsOf(buildMediaSteps({ url: 'https://a/v', formatId: '137+140' }, ctx)[0])
    expect(args[args.indexOf('--merge-output-format') + 1]).toBe('mp4')
    expect(args).not.toContain('--embed-subs')
  })

  it('page subtitles: one download per URL, then an ffmpeg mux step, mkv output', () => {
    const steps = buildMediaSteps(
      {
        url: 'https://a/v',
        subtitleUrls: [
          { url: 'https://a/tr.srt', lang: 'tr', name: 'Türkçe' },
          { url: 'https://a/x.vtt' },
        ],
      },
      ctx
    )
    expect(steps.map((s) => s.kind)).toEqual(['download', 'download', 'download', 'mux-subs'])
    const main = argsOf(steps[0])
    expect(main[main.indexOf('--merge-output-format') + 1]).toBe('mkv')
    expect(steps[1]).toMatchObject({ role: 'subtitle', index: 0 })
    expect(argsOf(steps[1])).toContain('/home/u/Downloads/Clip.s0.%(ext)s')
    expect(argsOf(steps[1]).slice(-2)).toEqual(['--', 'https://a/tr.srt'])
    expect(argsOf(steps[1])).toContain('--cookies')
    expect(steps[3]).toEqual({
      kind: 'mux-subs',
      subtitles: [{ lang: 'tr', name: 'Türkçe' }, {}],
    })
  })

  it('separate audio with page subtitles merges into mkv before muxing the subtitles', () => {
    const steps = buildMediaSteps(
      { url: 'https://a/v', audioUrl: 'https://a/a', subtitleUrls: [{ url: 'https://a/s.vtt' }] },
      ctx
    )
    expect(steps.map((s) => s.kind)).toEqual([
      'download',
      'download',
      'merge',
      'download',
      'mux-subs',
    ])
    expect((steps[2] as { output: string }).output).toBe('/home/u/Downloads/Clip.mkv')
  })

  it('outputContainer: mkv for several audios or any subtitle, else mp4', () => {
    expect(outputContainer({ url: 'https://a' })).toBe('mp4')
    expect(outputContainer({ url: 'https://a', formatId: '1+2' })).toBe('mp4')
    expect(outputContainer({ url: 'https://a', formatId: '1+2+3' })).toBe('mkv')
    expect(outputContainer({ url: 'https://a', subtitleLangs: ['en'] })).toBe('mkv')
    expect(outputContainer({ url: 'https://a', subtitleUrls: [{ url: 'https://a/s' }] })).toBe(
      'mkv'
    )
    expect(outputContainer({ url: 'https://a', audioUrl: 'https://a/a' })).toBe('mp4')
  })

  it('partKind: subtitle by extension, else video for the first format and audio after it', () => {
    const req = { url: 'https://a', formatId: '137+140+251' }
    expect(partKind('/d/Clip.f137.mp4', req, 0)).toEqual({ kind: 'video', key: '137' })
    expect(partKind('/d/Clip.f251.webm', req, 2)).toEqual({ kind: 'audio', key: '251' })
    expect(partKind('/d/Clip.tr.vtt', req, 0)).toEqual({ kind: 'subtitle', key: 'tr' })
    expect(partKind('/d/Clip.s1.srt', req, 0)).toEqual({ kind: 'subtitle', key: 's1' })
    // Unknown ids (yt-dlp's default selection): by order.
    expect(partKind('/d/Clip.f399.mp4', { url: 'https://a' }, 0)).toEqual({
      kind: 'video',
      key: '399',
    })
    expect(partKind('/d/Clip.f140.m4a', { url: 'https://a' }, 1)).toEqual({
      kind: 'audio',
      key: '140',
    })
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
