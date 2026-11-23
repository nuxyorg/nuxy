// cspell:words CROCKFORD HJKMNP
import type { Conversion, Kind } from '../../types.ts'
import { CROCKFORD } from './generate.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i

/** 100 ns intervals between 1582-10-15 (the Gregorian epoch of v1/v6) and 1970-01-01. */
const GREGORIAN_OFFSET = 122192928000000000n

/** Embedded Unix ms of a v1, v6 or v7 UUID; null for other versions. */
export function uuidTimestamp(uuid: string): number | null {
  const hex = uuid.replace(/-/g, '').toLowerCase()
  const version = parseInt(hex[12], 16)
  if (version === 7) return parseInt(hex.slice(0, 12), 16)
  let ticks: bigint
  if (version === 1) {
    ticks = BigInt(`0x${hex.slice(13, 16)}${hex.slice(8, 12)}${hex.slice(0, 8)}`)
  } else if (version === 6) {
    ticks = BigInt(`0x${hex.slice(0, 12)}${hex.slice(13, 16)}`)
  } else {
    return null
  }
  return Number((ticks - GREGORIAN_OFFSET) / 10000n)
}

export function ulidTimestamp(ulid: string): number {
  let ms = 0
  for (const ch of ulid.slice(0, 10).toUpperCase()) ms = ms * 32 + CROCKFORD.indexOf(ch)
  return ms
}

function variant(hex: string): 'ncs' | 'rfc' | 'microsoft' | 'future' {
  const n = parseInt(hex[16], 16)
  if (n < 8) return 'ncs'
  if (n < 12) return 'rfc'
  if (n < 14) return 'microsoft'
  return 'future'
}

export const uuidKind: Kind = {
  kind: 'uuid',

  detect(input) {
    if (UUID.test(input)) return 0.97
    if (ULID.test(input)) return 0.85
    return 0
  },

  conversions(input, { t }): Conversion[] {
    if (ULID.test(input) && !UUID.test(input)) {
      const at = new Date(ulidTimestamp(input)).toISOString()
      return [
        {
          id: 'summary',
          label: t('uuid.summary'),
          run: () => `${t('uuid.ulid')} · ${at}`,
          inline: true,
        },
        { id: 'timestamp', label: t('uuid.timestamp'), run: () => at },
      ]
    }
    if (!UUID.test(input)) return []
    const hex = input.replace(/-/g, '').toLowerCase()
    const lower = input.toLowerCase()
    const special = /^0+$/.test(hex) ? 'nil' : /^f+$/.test(hex) ? 'max' : null
    const version = parseInt(hex[12], 16)
    const ts = special ? null : uuidTimestamp(input)
    const at = ts === null ? null : new Date(ts).toISOString()
    const versionName = t(`uuid.versionName.${version}`)

    const summary = (): string => {
      if (special) return t(`uuid.${special}`)
      return `UUID v${version} · ${at ?? versionName}`
    }
    const list: Conversion[] = [
      { id: 'summary', label: t('uuid.summary'), run: summary, inline: true },
    ]
    if (!special) {
      list.push(
        {
          id: 'version',
          label: t('uuid.version'),
          run: () => t('uuid.versionValue', { version, name: versionName }),
        },
        {
          id: 'variant',
          label: t('uuid.variant'),
          run: () => t(`uuid.variantName.${variant(hex)}`),
        }
      )
      if (at) list.push({ id: 'timestamp', label: t('uuid.timestamp'), run: () => at })
    }
    list.push(
      { id: 'lower', label: t('uuid.lower'), run: () => lower },
      { id: 'upper', label: t('uuid.upper'), run: () => input.toUpperCase() },
      { id: 'compact', label: t('uuid.compact'), run: () => hex }
    )
    return list
  },
}
