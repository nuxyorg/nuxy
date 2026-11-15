import { describe, it, expect } from 'vitest'
import { isBackgroundDeeplink, matchDeeplinkScheme, validateDeeplinksConfig } from './manifest.js'

describe('validateDeeplinksConfig', () => {
  it('returns ok for a manifest with no deeplinks field', () => {
    expect(validateDeeplinksConfig(undefined)).toEqual({ ok: true })
  })

  it('returns ok for a valid schemes array', () => {
    expect(validateDeeplinksConfig({ schemes: ['add', 'extension/:extId'] })).toEqual({ ok: true })
  })

  it('returns ok for an empty schemes array', () => {
    expect(validateDeeplinksConfig({ schemes: [] })).toEqual({ ok: true })
  })

  it('rejects a deeplinks field missing "schemes"', () => {
    const result = validateDeeplinksConfig({} as never)
    expect(result.ok).toBe(false)
  })

  it('rejects a non-array "schemes"', () => {
    const result = validateDeeplinksConfig({ schemes: 'add' } as never)
    expect(result.ok).toBe(false)
  })

  it('rejects schemes containing a non-string entry', () => {
    const result = validateDeeplinksConfig({ schemes: ['add', 42] } as never)
    expect(result.ok).toBe(false)
  })

  it('rejects schemes with a leading slash', () => {
    const result = validateDeeplinksConfig({ schemes: ['/add'] })
    expect(result.ok).toBe(false)
  })

  describe('background', () => {
    it('accepts background entries that are also schemes', () => {
      expect(
        validateDeeplinksConfig({ schemes: ['media', 'tab-closed'], background: ['media'] })
      ).toEqual({ ok: true })
    })

    it('rejects a non-array background', () => {
      const result = validateDeeplinksConfig({ schemes: ['media'], background: 'media' } as never)
      expect(result.ok).toBe(false)
    })

    it('rejects a non-string background entry', () => {
      const result = validateDeeplinksConfig({ schemes: ['media'], background: [1] } as never)
      expect(result.ok).toBe(false)
    })

    it('rejects a background entry missing from schemes', () => {
      const result = validateDeeplinksConfig({ schemes: ['media'], background: ['other'] })
      expect(result).toEqual({
        ok: false,
        error: '"deeplinks.background" entry is not in "deeplinks.schemes": "other"',
      })
    })
  })
})

describe('isBackgroundDeeplink', () => {
  it('is true when the path matches a background entry', () => {
    expect(isBackgroundDeeplink({ schemes: ['media'], background: ['media'] }, 'media')).toBe(true)
  })

  it('matches :param segments like schemes do', () => {
    expect(isBackgroundDeeplink({ schemes: ['t/:id'], background: ['t/:id'] }, 't/4')).toBe(true)
  })

  it('is false for a foreground scheme', () => {
    expect(isBackgroundDeeplink({ schemes: ['media', 'add'], background: ['media'] }, 'add')).toBe(
      false
    )
  })

  it('is false for an empty path or no config', () => {
    expect(isBackgroundDeeplink({ schemes: ['media'], background: ['media'] }, '')).toBe(false)
    expect(isBackgroundDeeplink(undefined, 'media')).toBe(false)
  })
})

describe('matchDeeplinkScheme', () => {
  it('matches a literal path', () => {
    expect(matchDeeplinkScheme(['add'], 'add')).toBe(true)
  })

  it('matches a :param against exactly one segment', () => {
    expect(matchDeeplinkScheme(['extension/:extId'], 'extension/com.nuxy.nyaa')).toBe(true)
    expect(matchDeeplinkScheme(['extension/:extId'], 'extension')).toBe(false)
    expect(matchDeeplinkScheme(['extension/:extId'], 'extension/a/b')).toBe(false)
  })

  it('does not let a :param match an empty segment', () => {
    expect(matchDeeplinkScheme(['extension/:extId'], 'extension/')).toBe(false)
    expect(matchDeeplinkScheme(['a/:x/b'], 'a//b')).toBe(false)
  })

  it('rejects paths that no scheme declares', () => {
    expect(matchDeeplinkScheme(['add'], 'remove')).toBe(false)
    expect(matchDeeplinkScheme(['add'], 'add/more')).toBe(false)
    expect(matchDeeplinkScheme(['add'], 'ad')).toBe(false)
  })

  it('compares literal segments case-sensitively', () => {
    expect(matchDeeplinkScheme(['add'], 'ADD')).toBe(false)
  })

  it('tries every scheme', () => {
    expect(matchDeeplinkScheme(['search', 'install/:pkgs'], 'install/foo')).toBe(true)
  })

  it('rejects everything when the extension declares no schemes', () => {
    expect(matchDeeplinkScheme(undefined, 'add')).toBe(false)
    expect(matchDeeplinkScheme([], 'add')).toBe(false)
  })
})
