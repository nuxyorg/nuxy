import { describe, it, expect } from 'vitest'
import { classifyYtdlpError } from '../utils/classify-error.ts'

const err = (line: string): string => `WARNING: something\n${line}\n`

describe('classifyYtdlpError', () => {
  const cases: [string, string][] = [
    ['unsupported', 'ERROR: Unsupported URL: https://example.com/page'],
    ['noVideo', 'ERROR: [generic] page: No video formats found!'],
    [
      'botCheck',
      'ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser',
    ],
    [
      'ageRestricted',
      'ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users.',
    ],
    ['loginRequired', 'ERROR: [instagram] abc: Requested content is not available, login required'],
    ['loginRequired', "ERROR: [youtube] abc: Private video. Sign in if you've been granted access"],
    [
      'geoBlocked',
      'ERROR: [x] abc: The uploader has not made this video available in your country',
    ],
    ['unavailable', 'ERROR: [youtube] abc: Video unavailable. This video has been removed'],
    ['unavailable', 'ERROR: [generic] Unable to download webpage: HTTP Error 404: Not Found'],
    ['unavailable', 'ERROR: [youtube] aaaaaaaaaaa: This video is unavailable'],
    ['rateLimited', 'ERROR: Unable to download webpage: HTTP Error 429: Too Many Requests'],
    ['drm', 'ERROR: [x] abc: This video is DRM protected'],
    [
      'network',
      'ERROR: [generic] Unable to download webpage: <urlopen error [Errno -2] Name or service not known>',
    ],
    ['unknown', 'ERROR: something completely different'],
  ]

  for (const [kind, line] of cases) {
    it(`${kind}: ${line.slice(0, 60)}`, () => {
      expect(classifyYtdlpError(err(line)).kind).toBe(kind)
    })
  }

  it('uses the last ERROR line (without the "ERROR: " prefix) as detail', () => {
    const r = classifyYtdlpError('ERROR: first\n[info] x\nERROR: Unsupported URL: https://a.b/c\n')
    expect(r.detail).toBe('Unsupported URL: https://a.b/c')
  })

  it('falls back to the last non-empty line, and truncates long details', () => {
    expect(classifyYtdlpError('foo\nbar baz\n\n').detail).toBe('bar baz')
    expect(classifyYtdlpError(`ERROR: ${'x'.repeat(1000)}`).detail.length).toBeLessThanOrEqual(300)
  })

  it('returns unknown with an empty detail for empty stderr', () => {
    expect(classifyYtdlpError('')).toEqual({ kind: 'unknown', detail: '' })
  })
})
