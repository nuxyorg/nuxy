import { invokeExtensionIpc } from '@nuxyorg/extension-sdk'
import type { EdsErrorCode } from '../types.ts'

export const EXT_ID = 'com.nuxy.calendar'

export function invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
  return invokeExtensionIpc<T>(EXT_ID, channel, payload)
}

const CODES: EdsErrorCode[] = ['missing-deps', 'not-found', 'read-only', 'bad-args', 'eds']

/** Splits a backend error `"[code] message"` into its parts. */
export function parseError(err: unknown): { code: EdsErrorCode; message: string } {
  const text = err instanceof Error ? err.message : String(err)
  const m = /\[([a-z-]+)\]\s*(.*)$/s.exec(text)
  const code = m && (CODES as string[]).includes(m[1]) ? (m[1] as EdsErrorCode) : 'unknown'
  return { code, message: m ? m[2] : text }
}
