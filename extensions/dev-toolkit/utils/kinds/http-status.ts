import type { Conversion, Kind } from '../../types.ts'

/**
 * Built-in status table. Names are the standard reason phrases (not translated);
 * meaning and typical cause come from the locale files (`http.codes.<code>`).
 */
export const HTTP_STATUS: Record<number, string> = {
  100: 'Continue',
  101: 'Switching Protocols',
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  206: 'Partial Content',
  301: 'Moved Permanently',
  302: 'Found',
  303: 'See Other',
  304: 'Not Modified',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  418: "I'm a teapot",
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
}

const PATTERN = /^(?:(HTTP)(?:\/\d(?:\.\d)?)?\s+)?(\d{3})$/i

function parse(input: string): { code: number; prefixed: boolean } | null {
  const m = PATTERN.exec(input)
  if (!m) return null
  const code = Number(m[2])
  return HTTP_STATUS[code] ? { code, prefixed: !!m[1] } : null
}

export const httpKind: Kind = {
  kind: 'http',

  detect(input) {
    const p = parse(input)
    if (!p) return 0
    return p.prefixed ? 0.95 : 0.75
  },

  conversions(input, { t }): Conversion[] {
    const p = parse(input)
    if (!p) return []
    const { code } = p
    return [
      {
        id: 'name',
        label: t('http.name'),
        run: () => `${code} ${HTTP_STATUS[code]}`,
        inline: true,
      },
      { id: 'meaning', label: t('http.meaning'), run: () => t(`http.codes.${code}.meaning`) },
      { id: 'cause', label: t('http.cause'), run: () => t(`http.codes.${code}.cause`) },
      {
        id: 'class',
        label: t('http.class'),
        run: () => t(`http.classes.${Math.floor(code / 100)}`),
      },
    ]
  },
}
