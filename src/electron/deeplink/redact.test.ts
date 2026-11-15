// cspell:words Ftoken Dsecret
import { describe, it, expect } from 'vitest'
import { redactDeeplinkUrl, redactSocketCommand } from './redact.js'

describe('redactDeeplinkUrl', () => {
  it('keeps the extension id and path but drops the query', () => {
    expect(
      redactDeeplinkUrl('nuxy://download-manager/add?url=https%3A%2F%2Fx.test%2Fa%3Ftoken%3Dsecret')
    ).toBe('nuxy://download-manager/add')
  })

  it('drops a fragment', () => {
    expect(redactDeeplinkUrl('nuxy://settings/extension/nyaa#secret')).toBe(
      'nuxy://settings/extension/nyaa'
    )
  })

  it('keeps a bare extension id', () => {
    expect(redactDeeplinkUrl('nuxy://settings')).toBe('nuxy://settings')
  })

  it('does not echo anything it cannot parse', () => {
    expect(redactDeeplinkUrl('not a url ?token=secret')).toBe('<invalid deeplink>')
  })

  it('does not echo the query of a non-nuxy URL', () => {
    expect(redactDeeplinkUrl('magnet:?xt=urn:btih:abc&tr=secret')).toBe('<invalid deeplink>')
  })
})

describe('redactSocketCommand', () => {
  it('redacts the URL of an open: command', () => {
    expect(redactSocketCommand('open:nuxy://qbittorrent/add?url=magnet%3A%3Fxt')).toBe(
      'open:nuxy://qbittorrent/add'
    )
  })

  it('passes other commands through', () => {
    expect(redactSocketCommand('toggle')).toBe('toggle')
    expect(redactSocketCommand('show')).toBe('show')
  })
})
