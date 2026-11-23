// cspell:words guzel Güzel
import type { Conversion, Kind } from '../../types.ts'
import { md5 } from '../md5.ts'
import { encodeBase64 } from './base64.ts'

const HTML: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function jsString(s: string): string {
  const body = JSON.stringify(s).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")
  return `'${body}'`
}

/** POSIX single-quoted: safe for sh, bash and zsh. */
function shellString(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/** Words across camelCase, PascalCase, snake_case, kebab-case and spaces. */
export function words(s: string): string[] {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()

/** Lowercase ASCII slug: `Çok Güzel Şey!` → `cok-guzel-sey`. */
function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

async function sha(algorithm: string, s: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(algorithm, new TextEncoder().encode(s))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export const textKind: Kind = {
  kind: 'text',

  detect() {
    return 0.1
  },

  conversions(input, { t }): Conversion[] {
    const w = () => words(input)
    const hash = (id: string, run: () => string | Promise<string>): Conversion => ({
      id,
      label: t(`text.${id}`),
      run,
      expensive: true,
    })
    return [
      {
        id: 'base64',
        label: t('text.base64'),
        run: () => encodeBase64(input),
        reverse: 'base64:decode',
      },
      { id: 'base64url', label: t('text.base64url'), run: () => encodeBase64(input, true) },
      {
        id: 'urlEncode',
        label: t('text.urlEncode'),
        run: () => encodeURIComponent(input),
        reverse: 'url:decode',
      },
      { id: 'html', label: t('text.html'), run: () => input.replace(/[&<>"']/g, (c) => HTML[c]) },
      { id: 'js', label: t('text.js'), run: () => jsString(input) },
      { id: 'json', label: t('text.json'), run: () => JSON.stringify(input) },
      { id: 'shell', label: t('text.shell'), run: () => shellString(input) },
      hash('md5', () => md5(new TextEncoder().encode(input))),
      hash('sha1', () => sha('SHA-1', input)),
      hash('sha256', () => sha('SHA-256', input)),
      hash('sha512', () => sha('SHA-512', input)),
      {
        id: 'camel',
        label: t('text.camel'),
        run: () =>
          w()
            .map((x, i) => (i === 0 ? x.toLowerCase() : cap(x)))
            .join(''),
      },
      {
        id: 'snake',
        label: t('text.snake'),
        run: () =>
          w()
            .map((x) => x.toLowerCase())
            .join('_'),
      },
      {
        id: 'kebab',
        label: t('text.kebab'),
        run: () =>
          w()
            .map((x) => x.toLowerCase())
            .join('-'),
      },
      { id: 'title', label: t('text.title'), run: () => w().map(cap).join(' ') },
      {
        id: 'count',
        label: t('text.count'),
        run: () =>
          t('text.countValue', {
            chars: [...input].length,
            bytes: new TextEncoder().encode(input).length,
            lines: input.split('\n').length,
          }),
      },
      { id: 'slug', label: t('text.slug'), run: () => slug(input) },
    ]
  },
}
