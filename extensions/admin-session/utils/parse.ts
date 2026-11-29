/* cspell:ignore yönetici yonetici dakika saat 管理者 */
import { ELEVATE_MAX_MINUTES } from '@nuxyorg/core'
import type { ParsedCommand } from '../types.ts'

const MINUTES = /^(\d+)\s*(?:m|min|mins|minutes?|dk|dak|dakika|分)?$/iu
const HOURS = /^(\d+)\s*(?:h|hr|hours?|sa|saat|時間)$/iu
const COMMAND = /^(?:sudo|admin|root|yönetici|yonetici|管理者)(?:\s+(.+))?$/iu

/** `15`, `5m`, `20dk`, `1h`, `2 saat` → whole minutes; null when empty, junk or out of range. */
export function parseMinutes(text: string): number | null {
  const s = text.trim()
  const m = MINUTES.exec(s)
  const h = m ? null : HOURS.exec(s)
  const n = m ? Number(m[1]) : h ? Number(h[1]) * 60 : NaN
  return Number.isInteger(n) && n >= 1 && n <= ELEVATE_MAX_MINUTES ? n : null
}

/** `sudo`, `sudo 15`, `admin 1h`, `yönetici 10dk`; null for anything else. */
export function parseCommand(text: string): ParsedCommand | null {
  const c = COMMAND.exec(text.trim())
  if (!c) return null
  if (c[1] === undefined) return { minutes: null }
  const minutes = parseMinutes(c[1])
  return minutes === null ? null : { minutes }
}
