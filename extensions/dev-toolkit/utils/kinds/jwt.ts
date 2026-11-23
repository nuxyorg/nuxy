import type { Conversion, ConversionContext, Kind } from '../../types.ts'
import { formatLocal, relativeTime } from '../format.ts'
import { decodeBase64, printableUtf8 } from './base64.ts'

const SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/

interface DecodedJwt {
  header: Record<string, unknown>
  payload: Record<string, unknown>
}

function decodePart(part: string): Record<string, unknown> | null {
  const bytes = decodeBase64(part)
  const text = bytes ? printableUtf8(bytes) : null
  if (!text) return null
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export function decodeJwt(input: string): DecodedJwt | null {
  if (input.length > 64 * 1024 || !SHAPE.test(input)) return null
  const [h, p] = input.split('.')
  const header = decodePart(h)
  if (!header || typeof header.alg !== 'string') return null
  const payload = decodePart(p)
  return payload ? { header, payload } : null
}

const CLAIMS = ['iat', 'nbf', 'exp'] as const
type Claim = (typeof CLAIMS)[number]

function claimText(claim: Claim, seconds: number, ctx: ConversionContext): string {
  const ms = seconds * 1000
  const relative = relativeTime(ms, ctx.now, ctx.locale)
  const past = ms <= ctx.now
  const key =
    claim === 'exp'
      ? past
        ? 'jwt.expired'
        : 'jwt.expires'
      : claim === 'nbf' && !past
        ? 'jwt.notYet'
        : 'jwt.since'
  return ctx.t(key, { relative })
}

export const jwtKind: Kind = {
  kind: 'jwt',

  detect(input) {
    return decodeJwt(input) ? 0.98 : 0
  },

  conversions(input, ctx): Conversion[] {
    const decoded = decodeJwt(input)
    if (!decoded) return []
    const { t } = ctx
    const { header, payload } = decoded
    const alg = String(header.alg)
    const claims = CLAIMS.filter((c) => typeof payload[c] === 'number')

    const summary = (): string => {
      const parts = ['JWT', alg]
      if (typeof payload.sub === 'string' || typeof payload.sub === 'number') {
        parts.push(`sub ${payload.sub}`)
      }
      if (typeof payload.exp === 'number') parts.push(claimText('exp', payload.exp, ctx))
      return parts.join(' · ')
    }

    const list: Conversion[] = [
      { id: 'summary', label: t('jwt.summary'), run: summary, inline: true },
      {
        id: 'header',
        label: t('jwt.header'),
        run: () => JSON.stringify(header, null, 2),
        language: 'json',
      },
      {
        id: 'payload',
        label: t('jwt.payload'),
        run: () => JSON.stringify(payload, null, 2),
        language: 'json',
      },
      ...claims.map(
        (claim): Conversion => ({
          id: claim,
          label: t(`jwt.${claim}`),
          run: () => {
            const seconds = payload[claim] as number
            return `${formatLocal(seconds * 1000)} · ${claimText(claim, seconds, ctx)}`
          },
        })
      ),
    ]
    if (alg.toLowerCase() === 'none') {
      list.push({
        id: 'algNone',
        label: t('jwt.algNone'),
        run: () => t('jwt.algNoneDetail'),
        tone: 'error',
      })
    }
    list.push({
      id: 'signature',
      label: t('jwt.signature'),
      run: () => t('jwt.signatureDetail'),
      tone: 'warning',
    })
    return list
  },
}
