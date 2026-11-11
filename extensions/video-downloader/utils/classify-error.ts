export type YtdlpErrorKind =
  | 'unsupported'
  | 'noVideo'
  | 'botCheck'
  | 'ageRestricted'
  | 'loginRequired'
  | 'geoBlocked'
  | 'unavailable'
  | 'rateLimited'
  | 'drm'
  | 'network'
  | 'unknown'

export interface YtdlpError {
  kind: YtdlpErrorKind
  /** yt-dlp's own message (last `ERROR:` line, prefix stripped), for display under the summary. */
  detail: string
}

const MAX_DETAIL = 300

/** Order matters: more specific causes first (e.g. 404/429 before generic network failures). */
const RULES: [YtdlpErrorKind, RegExp][] = [
  ['botCheck', /confirm (?:that )?you(?:'|’| a)re not a bot|captcha/i],
  ['ageRestricted', /confirm your age|age[- ]?restricted|inappropriate for some users/i],
  ['drm', /\bDRM\b/i],
  [
    'geoBlocked',
    /not (?:made this video )?available in your country|geo[- ]?restrict|blocked in your country/i,
  ],
  ['rateLimited', /HTTP Error 429|Too Many Requests|rate[- ]?limit/i],
  [
    'unavailable',
    /(?:video|content) (?:is )?unavailable|has been removed|no longer available|HTTP Error 404|does not exist/i,
  ],
  [
    'loginRequired',
    /login required|log ?in to|sign in|requires authentication|registered users|members[- ]only|--cookies/i,
  ],
  ['unsupported', /Unsupported URL/i],
  ['noVideo', /No video formats found|no video could be found|no media found/i],
  [
    'network',
    /Unable to download webpage|getaddrinfo|Name or service not known|timed? ?out|Connection (?:refused|reset)|Network is unreachable|SSL|certificate/i,
  ],
]

/** Classifies yt-dlp's stderr into a user-facing failure category. */
export function classifyYtdlpError(stderr: string): YtdlpError {
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const errorLines = lines.filter((l) => l.startsWith('ERROR:'))
  const last = errorLines.at(-1) ?? lines.at(-1) ?? ''
  const detail = last.replace(/^ERROR:\s*/, '').slice(0, MAX_DETAIL)
  if (!detail) return { kind: 'unknown', detail: '' }

  const haystack = errorLines.length > 0 ? errorLines.join('\n') : detail
  // Classify by the last error line first; fall back to all error lines.
  for (const text of [detail, haystack]) {
    for (const [kind, re] of RULES) if (re.test(text)) return { kind, detail }
  }
  return { kind: 'unknown', detail }
}
