import { describe, it, expect } from 'vitest'
import { findDeeplinkUrlInArgv, isBackgroundDeeplinkUrl, isBackgroundOnlyLaunch } from './argv.js'

describe('findDeeplinkUrlInArgv', () => {
  it('finds a bare nuxy:// argument', () => {
    const argv = ['/usr/bin/nuxy', 'nuxy://settings/extension/nyaa']
    expect(findDeeplinkUrlInArgv(argv)).toBe('nuxy://settings/extension/nyaa')
  })

  it('finds a nuxy:// argument among other flags', () => {
    const argv = ['/usr/bin/nuxy', '--flag', 'nuxy://settings/extension/nyaa', '--other']
    expect(findDeeplinkUrlInArgv(argv)).toBe('nuxy://settings/extension/nyaa')
  })

  it('strips a leading --open= prefix', () => {
    const argv = ['/usr/bin/nuxy', '--open=nuxy://settings/extension/nyaa']
    expect(findDeeplinkUrlInArgv(argv)).toBe('nuxy://settings/extension/nyaa')
  })

  it('returns undefined when no nuxy:// url is present', () => {
    const argv = ['/usr/bin/nuxy', '--flag', 'value']
    expect(findDeeplinkUrlInArgv(argv)).toBeUndefined()
  })

  it('returns undefined for an empty argv', () => {
    expect(findDeeplinkUrlInArgv([])).toBeUndefined()
  })

  it('maps a bare magnet: argument to the qbittorrent add deeplink', () => {
    const magnet = 'magnet:?xt=urn:btih:abc&dn=Test'
    expect(findDeeplinkUrlInArgv(['/usr/bin/nuxy', magnet])).toBe(
      `nuxy://qbittorrent/add?url=${encodeURIComponent(magnet)}`
    )
  })

  it('maps --open=magnet:… to the qbittorrent add deeplink', () => {
    const magnet = 'magnet:?xt=urn:btih:abc'
    expect(findDeeplinkUrlInArgv([`/usr/bin/nuxy`, `--open=${magnet}`])).toBe(
      `nuxy://qbittorrent/add?url=${encodeURIComponent(magnet)}`
    )
  })
})

describe('isBackgroundDeeplinkUrl', () => {
  it('is true for a nuxy:// URL with bg=1', () => {
    expect(isBackgroundDeeplinkUrl('nuxy://com.nuxy.beaver/media?bg=1&k=a&d=b')).toBe(true)
  })

  it('is false without bg=1, for other values and for junk', () => {
    expect(isBackgroundDeeplinkUrl('nuxy://com.nuxy.beaver/media?k=a')).toBe(false)
    expect(isBackgroundDeeplinkUrl('nuxy://com.nuxy.beaver/media?bg=0')).toBe(false)
    expect(isBackgroundDeeplinkUrl('nuxy://com.nuxy.beaver')).toBe(false)
    expect(isBackgroundDeeplinkUrl('https://x/?bg=1')).toBe(false)
    expect(isBackgroundDeeplinkUrl(undefined)).toBe(false)
    expect(isBackgroundDeeplinkUrl('::')).toBe(false)
  })
})

describe('isBackgroundOnlyLaunch', () => {
  it('is true when the only deeplink in argv is a background one', () => {
    expect(
      isBackgroundOnlyLaunch(['/usr/bin/nuxy', '--open=nuxy://com.nuxy.beaver/media?bg=1'])
    ).toBe(true)
    expect(
      isBackgroundOnlyLaunch(['/usr/bin/nuxy', 'nuxy://com.nuxy.beaver/tab-closed?bg=1'])
    ).toBe(true)
  })

  it('is false for a plain start or a foreground deeplink', () => {
    expect(isBackgroundOnlyLaunch(['/usr/bin/nuxy'])).toBe(false)
    expect(isBackgroundOnlyLaunch(['/usr/bin/nuxy', 'nuxy://com.nuxy.beaver'])).toBe(false)
    expect(isBackgroundOnlyLaunch(['/usr/bin/nuxy', 'magnet:?xt=urn:btih:abc'])).toBe(false)
  })
})
