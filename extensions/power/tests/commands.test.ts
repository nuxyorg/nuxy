import { describe, it, expect } from 'vitest'
import {
  POWER_ACTIONS,
  isPowerAction,
  requiresConfirm,
  resolvePowerCommand,
} from '../utils/commands.ts'

describe('POWER_ACTIONS', () => {
  it('lists suspend, logout, restart, shutdown in that order', () => {
    expect(POWER_ACTIONS).toEqual(['suspend', 'logout', 'restart', 'shutdown'])
  })
})

describe('isPowerAction', () => {
  it('accepts known actions only', () => {
    expect(isPowerAction('shutdown')).toBe(true)
    expect(isPowerAction('rm -rf')).toBe(false)
    expect(isPowerAction(undefined)).toBe(false)
  })
})

describe('requiresConfirm', () => {
  it('confirms destructive actions but not suspend', () => {
    expect(requiresConfirm('suspend')).toBe(false)
    expect(requiresConfirm('logout')).toBe(true)
    expect(requiresConfirm('restart')).toBe(true)
    expect(requiresConfirm('shutdown')).toBe(true)
  })
})

describe('resolvePowerCommand', () => {
  it('maps suspend/restart/shutdown to systemctl', () => {
    expect(resolvePowerCommand('suspend')).toEqual({ cmd: 'systemctl', args: ['suspend'] })
    expect(resolvePowerCommand('restart')).toEqual({ cmd: 'systemctl', args: ['reboot'] })
    expect(resolvePowerCommand('shutdown')).toEqual({ cmd: 'systemctl', args: ['poweroff'] })
  })

  it('resolves logout through a session-aware shell script by default', () => {
    const { cmd, args } = resolvePowerCommand('logout')
    expect(cmd).toBe('sh')
    expect(args[0]).toBe('-c')
    expect(args[1]).toContain('hyprctl dispatch exit')
    expect(args[1]).toContain('loginctl terminate-session')
  })

  it('uses a custom logout command when configured', () => {
    expect(resolvePowerCommand('logout', { logoutCommand: '  niri msg action quit  ' })).toEqual({
      cmd: 'sh',
      args: ['-c', 'niri msg action quit'],
    })
  })
})
