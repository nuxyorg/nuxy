/* cspell:ignore odak ポモドーロ */
import type { ParsedCommand } from '../types.ts'

export const MAX_MINUTES = 240

const COMMAND =
  /^(?:pomodoro|pomo|focus|odak|ポモドーロ)(?:\s+(\d+)\s*(?:m|min|dk|dak|分)?)?(?:\s+(.*))?$/iu

/** `pomodoro`, `pomo 50 report`, `odak 45dk tez`; null for anything else. */
export function parseCommand(text: string): ParsedCommand | null {
  const m = COMMAND.exec(text.trim())
  if (!m) return null
  const task = (m[2] ?? '').trim()
  if (m[1] === undefined) return { task }
  const minutes = Number(m[1])
  if (minutes < 1 || minutes > MAX_MINUTES) return null
  return { minutes, task }
}
