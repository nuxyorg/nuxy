import type { ShellAction } from '@nuxyorg/core'

type Translate = (key: string, vars?: Record<string, string | number>) => string

/**
 * Splits the localized "hold" template (`Hold {key}`, `{key} basılı tut`, `{key} 長押し`)
 * around the key so the footer can render the `<nuxy-kbd>` where each language puts it.
 */
export function splitHoldTemplate(template: string): { before: string; after: string } {
  const at = template.indexOf('{key}')
  if (at === -1) return { before: template.trim(), after: '' }
  return {
    before: template.slice(0, at).trim(),
    after: template.slice(at + '{key}'.length).trim(),
  }
}

function keyText(action: ShellAction): string {
  const hint = action.hint ?? action.key ?? ''
  return Array.isArray(hint) ? hint.join('+') : hint
}

/** Toast shown when a hold action is released early; the action's own text wins. */
export function holdCancelMessage(action: ShellAction, t: Translate): string {
  if (action.holdCancelToast) return action.holdCancelToast
  return t('footer.holdCancelled', { key: keyText(action), action: action.label })
}

const normalizeHint = (hint: string | string[]): string =>
  (Array.isArray(hint) ? hint.join('+') : hint).toLowerCase()

/** True when `hint` (a held or nudged key) belongs to this hold action's footer chip. */
export function hintMatches(action: ShellAction, hint: string | string[] | null): boolean {
  if (hint === null || action.trigger !== 'hold') return false
  return normalizeHint(action.hint ?? action.key ?? '') === normalizeHint(hint)
}

/** Length of the `nuxy-shimmer-text once` sweep (its default 1s): one pass, then plain. */
export const HOLD_NUDGE_MS = 1000

export interface HoldNudgeOptions {
  /** The footer chip hint to shimmer, or null to stop. */
  onChange: (hint: string | string[] | null) => void
  /** Fallback for hold actions without a footer chip (nothing to shimmer). */
  toast: (message: string) => void
  t: Translate
  durationMs?: number
}

/**
 * A hold released too early shimmers the "Hold" words of its footer chip for a moment
 * instead of popping a toast.
 */
export class HoldNudge {
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly options: HoldNudgeOptions) {}

  releasedEarly(action: ShellAction): void {
    if (!action.hint) {
      this.options.toast(holdCancelMessage(action, this.options.t))
      return
    }
    this.stopTimer()
    this.options.onChange(action.hint)
    this.timer = setTimeout(() => {
      this.timer = null
      this.options.onChange(null)
    }, this.options.durationMs ?? HOLD_NUDGE_MS)
  }

  clear(): void {
    const active = this.timer !== null
    this.stopTimer()
    if (active) this.options.onChange(null)
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
