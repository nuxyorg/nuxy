import { describe, it, expect } from 'vitest'
import { connectionErrorView } from '../utils/connection-error.ts'

describe('connectionErrorView', () => {
  const t = (key: string) => `T:${key}`

  it('localizes known connection states without detail', () => {
    expect(connectionErrorView('misconfigured', 'raw', t)).toEqual({
      message: 'T:error.misconfigured',
      hint: 'T:error.misconfiguredHint',
      detail: null,
    })
    expect(connectionErrorView('auth_failed', 'raw', t).message).toBe('T:error.authFailed')
    expect(connectionErrorView('unreachable', 'raw', t).message).toBe('T:error.unreachable')
  })

  it('falls back to generic load failed with detail', () => {
    expect(connectionErrorView('error', 'boom', t)).toEqual({
      message: 'T:error.loadFailed',
      hint: 'T:error.loadFailedHint',
      detail: 'boom',
    })
    expect(connectionErrorView(null, 'boom', t).detail).toBe('boom')
  })
})
