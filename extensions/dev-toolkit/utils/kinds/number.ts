import type { Conversion, Kind } from '../../types.ts'
import { plainNumber } from '../format.ts'

const PREFIXED = /^-?0(?:x[0-9a-f]+(?:_[0-9a-f]+)*|b[01]+(?:_[01]+)*|o[0-7]+(?:_[0-7]+)*)$/i
const DECIMAL = /^-?\d+(?:_\d+)*$/

/** BigInt of a decimal, `0x`, `0b` or `0o` integer (underscores allowed); null otherwise. */
export function parseInteger(input: string): bigint | null {
  if (input.length > 4096) return null
  if (!PREFIXED.test(input) && !DECIMAL.test(input)) return null
  const negative = input.startsWith('-')
  const body = (negative ? input.slice(1) : input).replace(/_/g, '')
  const value = BigInt(body)
  return negative ? -value : value
}

function withSign(n: bigint, prefix: string, radix: number): string {
  const abs = n < 0n ? -n : n
  return `${n < 0n ? '-' : ''}${prefix}${abs.toString(radix)}`
}

/** Binary in groups of four from the right: `0b1_1111_0100`. */
function binary(n: bigint): string {
  const abs = n < 0n ? -n : n
  const digits = abs.toString(2)
  const groups: string[] = []
  for (let end = digits.length; end > 0; end -= 4)
    groups.unshift(digits.slice(Math.max(0, end - 4), end))
  return `${n < 0n ? '-' : ''}0b${groups.join('_')}`
}

const IEC = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
const SI = ['B', 'kB', 'MB', 'GB', 'TB', 'PB', 'EB']

function scaled(n: number, base: number, units: string[]): string {
  let value = n
  let i = 0
  while (value >= base && i < units.length - 1) {
    value /= base
    i++
  }
  return `${plainNumber(value)} ${units[i]}`
}

/** `1 MiB · 1.05 MB`. */
export function formatBytes(n: number): string {
  return `${scaled(n, 1024, IEC)} · ${scaled(n, 1000, SI)}`
}

export const numberKind: Kind = {
  kind: 'number',

  detect(input) {
    if (PREFIXED.test(input)) return 0.95
    if (DECIMAL.test(input) && input.length <= 40) return 0.5
    return 0
  },

  conversions(input, { t }): Conversion[] {
    const n = parseInteger(input)
    if (n === null) return []
    const lower = input.toLowerCase().replace(/^-/, '')
    const base = lower.startsWith('0x')
      ? 16
      : lower.startsWith('0b')
        ? 2
        : lower.startsWith('0o')
          ? 8
          : 10
    const list: Conversion[] = []
    if (base !== 10) {
      list.push({
        id: 'decimal',
        label: t('number.decimal'),
        run: () => n.toString(),
        inline: true,
      })
    }
    if (base !== 16)
      list.push({ id: 'hex', label: t('number.hex'), run: () => withSign(n, '0x', 16) })
    if (base !== 2) list.push({ id: 'binary', label: t('number.binary'), run: () => binary(n) })
    if (base !== 8)
      list.push({ id: 'octal', label: t('number.octal'), run: () => withSign(n, '0o', 8) })
    if (n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER)) {
      list.push({ id: 'bytes', label: t('number.bytes'), run: () => formatBytes(Number(n)) })
    }
    return list
  },
}
