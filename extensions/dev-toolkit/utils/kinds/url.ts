import type { Conversion, Kind } from '../../types.ts'

const FULL_URL = /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/i
const ESCAPE = /%[0-9a-f]{2}/i
const QUERY = /^\??[^\s=&?]+=[^\s&]*(?:&[^\s=&]+=[^\s&]*)+$/

function decodeComponent(s: string, plusIsSpace: boolean): string {
  return decodeURIComponent(plusIsSpace ? s.replace(/\+/g, ' ') : s)
}

function canDecode(s: string): boolean {
  try {
    decodeURIComponent(s)
    return true
  } catch {
    return false
  }
}

function params(query: string): Array<[string, string]> {
  return query
    .replace(/^\?/, '')
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=')
      const name = eq < 0 ? pair : pair.slice(0, eq)
      const value = eq < 0 ? '' : pair.slice(eq + 1)
      const safe = (s: string) => {
        try {
          return decodeComponent(s, true)
        } catch {
          return s
        }
      }
      return [safe(name), safe(value)] as [string, string]
    })
}

function errorRow(id: string, label: string, run: () => string): Conversion {
  try {
    const result = run()
    return { id, label, run: () => result, reverse: id === 'decode' ? 'text:urlEncode' : undefined }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { id, label, run: () => message, tone: 'error' }
  }
}

export const urlKind: Kind = {
  kind: 'url',

  detect(input) {
    if (input.length > 64 * 1024) return 0
    if (FULL_URL.test(input)) return 0.95
    if (ESCAPE.test(input) && canDecode(input)) return 0.85
    if (QUERY.test(input)) return 0.7
    return 0
  },

  conversions(input, { t }): Conversion[] {
    const list: Conversion[] = []
    if (FULL_URL.test(input)) {
      list.push(
        errorRow('decode', t('url.decode'), () => decodeURI(input)),
        { id: 'encode', label: t('url.encode'), run: () => encodeURI(input) }
      )
      let url: URL | null = null
      try {
        url = new URL(input)
      } catch {
        url = null
      }
      if (!url) return list
      const part = (id: string, value: string) => {
        if (value) list.push({ id, label: t(`url.${id}`), run: () => value })
      }
      const safeDecode = (s: string) => (canDecode(s) ? decodeURIComponent(s) : s)
      part('scheme', url.protocol.replace(/:$/, ''))
      // The password is never shown as its own row.
      part('user', safeDecode(url.username))
      part('host', url.hostname)
      part('port', url.port)
      part(
        'path',
        url.pathname === '/' && !input.includes(`${url.host}/`) ? '' : safeDecode(url.pathname)
      )
      part('fragment', safeDecode(url.hash.replace(/^#/, '')))
      for (const [name, value] of params(url.search)) {
        list.push({ id: `param:${name}`, label: t('url.param', { name }), run: () => value })
      }
      return list
    }

    const isQuery = QUERY.test(input)
    list.push(
      errorRow('decode', t('url.decode'), () => decodeComponent(input, isQuery)),
      { id: 'encode', label: t('url.encode'), run: () => encodeURIComponent(input) }
    )
    if (isQuery) {
      for (const [name, value] of params(input)) {
        list.push({ id: `param:${name}`, label: t('url.param', { name }), run: () => value })
      }
    }
    return list
  },
}
