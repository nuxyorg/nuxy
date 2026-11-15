import { describe, expect, it, vi } from 'vitest'
import { isBackgroundUrl, openNuxyUrl, resolveSocketPath } from './nuxy-open.mjs'

const BG = 'nuxy://com.nuxy.beaver/media?bg=1&k=ab12&d=c2VjcmV0'
const FG = 'nuxy://com.nuxy.beaver'

function deps(overrides = {}) {
  return {
    env: { XDG_RUNTIME_DIR: '/run/user/1000' },
    tmpdir: '/tmp',
    exists: vi.fn(() => true),
    send: vi.fn(async () => {}),
    coldStart: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('resolveSocketPath', () => {
  it('matches the app lookup', () => {
    expect(resolveSocketPath({ NUXY_SOCKET_PATH: '/x/s.sock' }, '/tmp')).toBe('/x/s.sock')
    expect(resolveSocketPath({ XDG_RUNTIME_DIR: '/run/user/1' }, '/tmp')).toBe(
      '/run/user/1/nuxy.sock'
    )
    expect(resolveSocketPath({ XDG_RUNTIME_DIR: 'relative' }, '/tmp')).toBe('/tmp/nuxy.sock')
    expect(resolveSocketPath({}, '/tmp')).toBe('/tmp/nuxy.sock')
  })
})

describe('isBackgroundUrl', () => {
  it('reads bg=1', () => {
    expect(isBackgroundUrl(BG)).toBe(true)
    expect(isBackgroundUrl(FG)).toBe(false)
    expect(isBackgroundUrl('nuxy://x/y?bg=2')).toBe(false)
    expect(isBackgroundUrl('::')).toBe(false)
  })
})

describe('openNuxyUrl', () => {
  it('rejects anything that is not a nuxy:// URL', async () => {
    const d = deps()
    expect(await openNuxyUrl('https://example.com', d)).toBe('invalid')
    expect(await openNuxyUrl(undefined, d)).toBe('invalid')
    expect(d.send).not.toHaveBeenCalled()
    expect(d.coldStart).not.toHaveBeenCalled()
  })

  it('rejects URLs over 64 KB', async () => {
    const d = deps()
    expect(await openNuxyUrl('nuxy://x/y?d=' + 'a'.repeat(64 * 1024), d)).toBe('invalid')
    expect(d.send).not.toHaveBeenCalled()
  })

  it('writes open:<url> plus a newline to the socket when Nuxy runs', async () => {
    const d = deps()
    expect(await openNuxyUrl(BG, d)).toBe('sent')
    expect(d.send).toHaveBeenCalledWith('/run/user/1000/nuxy.sock', `open:${BG}\n`)
    expect(d.coldStart).not.toHaveBeenCalled()
  })

  it('drops a background URL silently when Nuxy is not running', async () => {
    const d = deps({ exists: vi.fn(() => false) })
    expect(await openNuxyUrl(BG, d)).toBe('dropped')
    expect(d.coldStart).not.toHaveBeenCalled()
  })

  it('treats a stale socket (connect error) as not running', async () => {
    const d = deps({ send: vi.fn(async () => Promise.reject(new Error('ECONNREFUSED'))) })
    expect(await openNuxyUrl(BG, d)).toBe('dropped')
    expect(d.coldStart).not.toHaveBeenCalled()
    expect(await openNuxyUrl(FG, d)).toBe('started')
    expect(d.coldStart).toHaveBeenCalledWith(FG)
  })

  it('cold-starts Nuxy for a foreground URL', async () => {
    const d = deps({ exists: vi.fn(() => false) })
    expect(await openNuxyUrl(FG, d)).toBe('started')
    expect(d.coldStart).toHaveBeenCalledWith(FG)
  })
})
