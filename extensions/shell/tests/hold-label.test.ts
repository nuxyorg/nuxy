import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShellAction } from '@nuxyorg/core'
import {
  HoldNudge,
  hintMatches,
  holdCancelMessage,
  splitHoldTemplate,
} from '../utils/hold-label.ts'

const t = (key: string, vars?: Record<string, string | number>): string =>
  key === 'footer.holdCancelled' ? `Hold ${vars?.key}: ${vars?.action}` : key

const action = (over: Partial<ShellAction> = {}): ShellAction => ({
  key: 'Delete',
  label: 'Remove from List',
  hint: 'Del',
  trigger: 'hold',
  ...over,
})

describe('splitHoldTemplate', () => {
  it('puts the key after a leading verb (English word order)', () => {
    expect(splitHoldTemplate('Hold {key}')).toEqual({ before: 'Hold', after: '' })
  })

  it('puts the key before a trailing verb (Turkish / Japanese word order)', () => {
    expect(splitHoldTemplate('{key} basılı tut')).toEqual({ before: '', after: 'basılı tut' })
    expect(splitHoldTemplate('{key} 長押し')).toEqual({ before: '', after: '長押し' })
  })

  it('treats a template without a placeholder as a leading word', () => {
    expect(splitHoldTemplate('Hold')).toEqual({ before: 'Hold', after: '' })
  })
})

describe('holdCancelMessage', () => {
  it('builds the message from the key hint and the action label', () => {
    expect(holdCancelMessage(action(), t)).toBe('Hold Del: Remove from List')
  })

  it('joins a multi-key hint with +', () => {
    expect(holdCancelMessage(action({ hint: ['⇧', 'Del'] }), t)).toBe(
      'Hold ⇧+Del: Remove from List'
    )
  })

  it('falls back to the key when there is no hint', () => {
    expect(holdCancelMessage(action({ hint: undefined }), t)).toBe('Hold Delete: Remove from List')
  })

  it('prefers an explicit holdCancelToast', () => {
    expect(holdCancelMessage(action({ holdCancelToast: 'Custom' }), t)).toBe('Custom')
  })
})

describe('hintMatches', () => {
  it('matches the footer chip of the same hold action, case-insensitively', () => {
    expect(hintMatches(action(), 'del')).toBe(true)
    expect(hintMatches(action({ hint: ['⇧', 'Del'] }), ['⇧', 'Del'])).toBe(true)
  })

  it('ignores press actions and other keys', () => {
    expect(hintMatches(action({ trigger: 'press' }), 'Del')).toBe(false)
    expect(hintMatches(action(), 'Esc')).toBe(false)
    expect(hintMatches(action(), null)).toBe(false)
  })
})

describe('HoldNudge', () => {
  let onChange: ReturnType<typeof vi.fn>
  let toast: ReturnType<typeof vi.fn>
  let nudge: HoldNudge

  beforeEach(() => {
    vi.useFakeTimers()
    onChange = vi.fn()
    toast = vi.fn()
    nudge = new HoldNudge({ onChange, toast, t, durationMs: 2000 })
  })

  afterEach(() => {
    nudge.clear()
    vi.useRealTimers()
  })

  it('shimmers the footer chip of an early-released action, then stops', () => {
    nudge.releasedEarly(action())
    expect(onChange).toHaveBeenLastCalledWith('Del')
    expect(toast).not.toHaveBeenCalled()

    vi.advanceTimersByTime(2000)
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('restarts the timer on another early release', () => {
    nudge.releasedEarly(action())
    vi.advanceTimersByTime(1500)
    nudge.releasedEarly(action())
    vi.advanceTimersByTime(1500)
    expect(onChange).toHaveBeenLastCalledWith('Del')
    vi.advanceTimersByTime(500)
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('stops shimmering at once when cleared (a new hold started)', () => {
    nudge.releasedEarly(action())
    nudge.clear()
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('falls back to a toast for a hold action without a footer chip', () => {
    nudge.releasedEarly(action({ hint: undefined }))
    expect(toast).toHaveBeenCalledWith('Hold Delete: Remove from List')
    expect(onChange).not.toHaveBeenCalledWith(expect.anything())
  })
})
