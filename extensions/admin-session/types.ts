import type { ElevateStatus } from '@nuxyorg/core'

export interface StateResult {
  session: ElevateStatus
  /** Length used when nothing is typed (setting `defaultMinutes`). */
  defaultMinutes: number
}

export interface StartPayload {
  /** Whole minutes, 1…ELEVATE_MAX_MINUTES; the default length when left out. */
  minutes?: number
}

/** `sudo`, `sudo 15`, `admin 1h`: `minutes` is null when no length was typed. */
export interface ParsedCommand {
  minutes: number | null
}

export interface EvalPayload {
  text?: string
  glance?: boolean
}

export interface ProviderItem {
  id: string
  title: string
  glanceShort?: string
  subtitle?: string
  icon?: string
  confidence?: number
  execute?: { channel: string; payload?: unknown }
}
