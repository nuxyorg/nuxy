import { describe, it, expect } from 'vitest'
import { connectionErrorView } from '../utils/connection-error.ts'

const t = (key: string) => `<${key}>`

describe('connectionErrorView', () => {
  it('explains a missing Web UI address', () => {
    expect(connectionErrorView('misconfigured', 'raw', t)).toEqual({
      message: '<error.misconfigured>',
      hint: '<error.misconfiguredHint>',
      detail: null,
    })
  })

  it('explains rejected credentials', () => {
    expect(connectionErrorView('auth_failed', 'raw', t)).toEqual({
      message: '<error.authFailed>',
      hint: '<error.authFailedHint>',
      detail: null,
    })
  })

  it('explains an unreachable Web UI', () => {
    expect(connectionErrorView('unreachable', 'ECONNREFUSED', t)).toEqual({
      message: '<error.unreachable>',
      hint: '<error.unreachableHint>',
      detail: null,
    })
  })

  it('keeps the raw message as detail for other errors', () => {
    expect(connectionErrorView('error', 'HTTP 500', t)).toEqual({
      message: '<error.loadFailed>',
      hint: '<error.loadFailedHint>',
      detail: 'HTTP 500',
    })
    expect(connectionErrorView(null, 'boom', t).detail).toBe('boom')
  })
})
