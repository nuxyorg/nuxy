/* cspell:disable */
import { describe, it, expect } from 'vitest'
import { parseCommand } from '../utils/parse.ts'

describe('parseCommand', () => {
  it('accepts the bare keywords', () => {
    for (const kw of ['pomodoro', 'Pomo', 'focus', 'odak', 'ポモドーロ']) {
      expect(parseCommand(kw)).toEqual({ task: '' })
    }
  })

  it('reads an optional length and task', () => {
    expect(parseCommand('pomodoro 50 write report')).toEqual({ minutes: 50, task: 'write report' })
    expect(parseCommand('pomo 45dk rapor')).toEqual({ minutes: 45, task: 'rapor' })
    expect(parseCommand('focus 30m')).toEqual({ minutes: 30, task: '' })
    expect(parseCommand('odak tez yazımı')).toEqual({ task: 'tez yazımı' })
  })

  it('rejects other text and absurd lengths', () => {
    expect(parseCommand('')).toBeNull()
    expect(parseCommand('pomodoros')).toBeNull()
    expect(parseCommand('firefox')).toBeNull()
    expect(parseCommand('pomodoro 0')).toBeNull()
    expect(parseCommand('pomodoro 500')).toBeNull()
  })
})
