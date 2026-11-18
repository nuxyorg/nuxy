import { describe, it, expect, vi, beforeEach } from 'vitest'

const {
  mockGetExtensionById,
  mockResolveExtensionId,
  mockGetMainWindow,
  mockShow,
  mockFocus,
  mockIsMinimized,
  mockRestore,
  mockIsVisible,
  mockSend,
  mockLog,
  mockDeliverBackground,
} = vi.hoisted(() => ({
  mockDeliverBackground: vi.fn(),
  mockGetExtensionById: vi.fn(),
  mockResolveExtensionId: vi.fn(),
  mockGetMainWindow: vi.fn(),
  mockShow: vi.fn(),
  mockFocus: vi.fn(),
  mockIsMinimized: vi.fn().mockReturnValue(false),
  mockRestore: vi.fn(),
  mockIsVisible: vi.fn().mockReturnValue(true),
  mockSend: vi.fn(),
  mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), silly: vi.fn() },
}))

vi.mock('@nuxyorg/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nuxyorg/core')>()
  return { ...actual, kernelLogger: { child: () => mockLog } }
})

vi.mock('../extensions/registry.js', () => ({
  getExtensionById: mockGetExtensionById,
  resolveExtensionId: mockResolveExtensionId,
}))

vi.mock('./background.js', () => ({
  deliverBackgroundDeeplink: mockDeliverBackground,
}))

vi.mock('../window/manager.js', () => ({
  getMainWindow: mockGetMainWindow,
}))

import { handleDeeplinkUrl, MAX_DEEPLINK_URL_LENGTH } from './dispatch.js'
import { DEEPLINK_OPEN_CHANNEL } from '@nuxyorg/core'

const SETTINGS_MANIFEST = {
  id: 'com.nuxy.settings',
  name: 'Settings',
  version: '1.0.0',
  type: 'tool',
  deeplinks: { schemes: ['extension/:extId'] },
}

/** Same manifest without a `deeplinks` field. */
const BARE_SETTINGS_MANIFEST = {
  id: 'com.nuxy.settings',
  name: 'Settings',
  version: '1.0.0',
  type: 'tool',
}

function settingsExtension(manifest: Record<string, unknown> = SETTINGS_MANIFEST) {
  return { id: 'com.nuxy.settings', folderName: 'settings', manifest }
}

function fakeWindow() {
  return {
    isDestroyed: () => false,
    isVisible: mockIsVisible,
    isMinimized: mockIsMinimized,
    restore: mockRestore,
    show: mockShow,
    focus: mockFocus,
    webContents: { send: mockSend },
  }
}

describe('handleDeeplinkUrl', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsVisible.mockReturnValue(true)
    mockIsMinimized.mockReturnValue(false)
  })

  it('dispatches deeplink:open with resolved extension id, path, and query', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue({
      id: 'com.nuxy.settings',
      folderName: 'settings',
      manifest: SETTINGS_MANIFEST,
    })
    const win = fakeWindow()
    mockGetMainWindow.mockReturnValue(win)

    const result = handleDeeplinkUrl('nuxy://settings/extension/nyaa')

    expect(result).toEqual({ ok: true })
    expect(mockSend).toHaveBeenCalledWith(DEEPLINK_OPEN_CHANNEL, {
      extensionId: 'com.nuxy.settings',
      path: 'extension/nyaa',
      query: {},
      source: 'external',
    })
  })

  it('marks a deeplink as external unless the caller says otherwise', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue({
      id: 'com.nuxy.settings',
      folderName: 'settings',
      manifest: SETTINGS_MANIFEST,
    })
    mockGetMainWindow.mockReturnValue(fakeWindow())

    handleDeeplinkUrl('nuxy://settings/extension/nyaa', 'internal')

    expect(mockSend).toHaveBeenCalledWith(
      DEEPLINK_OPEN_CHANNEL,
      expect.objectContaining({ source: 'internal' })
    )
  })

  it('focuses and shows the main window when dispatching', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue({
      id: 'com.nuxy.settings',
      folderName: 'settings',
      manifest: SETTINGS_MANIFEST,
    })
    mockIsVisible.mockReturnValue(false)
    const win = fakeWindow()
    mockGetMainWindow.mockReturnValue(win)

    handleDeeplinkUrl('nuxy://settings/extension/nyaa')

    expect(mockShow).toHaveBeenCalled()
    expect(mockFocus).toHaveBeenCalled()
  })

  it('returns an error result for a malformed URL', () => {
    const result = handleDeeplinkUrl('not a url')
    expect(result).toEqual({ ok: false, error: 'invalid-url' })
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('returns an error result when the extension id does not resolve', () => {
    mockResolveExtensionId.mockReturnValue(undefined)
    const result = handleDeeplinkUrl('nuxy://does-not-exist/foo')
    expect(result).toEqual({ ok: false, error: 'unknown-extension' })
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('returns an error result when there is no main window yet', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue({
      id: 'com.nuxy.settings',
      folderName: 'settings',
      manifest: SETTINGS_MANIFEST,
    })
    mockGetMainWindow.mockReturnValue(null)

    const result = handleDeeplinkUrl('nuxy://settings/extension/nyaa')
    expect(result).toEqual({ ok: false, error: 'no-window' })
  })

  it('resolves via folder name when extension id is actually a folder name', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue({
      id: 'com.nuxy.settings',
      folderName: 'settings',
      manifest: SETTINGS_MANIFEST,
    })
    mockGetMainWindow.mockReturnValue(fakeWindow())

    handleDeeplinkUrl('nuxy://settings/extension/foo')

    expect(mockResolveExtensionId).toHaveBeenCalledWith('settings')
    expect(mockSend).toHaveBeenCalledWith(
      DEEPLINK_OPEN_CHANNEL,
      expect.objectContaining({ extensionId: 'com.nuxy.settings' })
    )
  })

  it('rejects a path the manifest does not declare without showing the window', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue(settingsExtension())
    mockIsVisible.mockReturnValue(false)
    mockGetMainWindow.mockReturnValue(fakeWindow())

    const result = handleDeeplinkUrl('nuxy://settings/something/else')

    expect(result).toEqual({ ok: false, error: 'scheme-not-allowed' })
    expect(mockSend).not.toHaveBeenCalled()
    expect(mockShow).not.toHaveBeenCalled()
    expect(mockFocus).not.toHaveBeenCalled()
  })

  it('rejects any non-empty path when the manifest has no deeplinks field', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue(settingsExtension(BARE_SETTINGS_MANIFEST))
    mockGetMainWindow.mockReturnValue(fakeWindow())

    const result = handleDeeplinkUrl('nuxy://settings/extension/nyaa', 'internal')

    expect(result).toEqual({ ok: false, error: 'scheme-not-allowed' })
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('allows an empty path for any extension and drops its query', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue(settingsExtension(BARE_SETTINGS_MANIFEST))
    mockGetMainWindow.mockReturnValue(fakeWindow())

    const result = handleDeeplinkUrl('nuxy://settings?q=install%20evil')

    expect(result).toEqual({ ok: true })
    expect(mockSend).toHaveBeenCalledWith(DEEPLINK_OPEN_CHANNEL, {
      extensionId: 'com.nuxy.settings',
      path: '',
      query: {},
      source: 'external',
    })
  })

  it('logs only the extension id and path above silly level', () => {
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue(settingsExtension())
    mockGetMainWindow.mockReturnValue(fakeWindow())

    handleDeeplinkUrl('nuxy://settings/extension/nyaa?token=secret-value')

    const loud = [...mockLog.info.mock.calls, ...mockLog.warn.mock.calls].flat()
    expect(JSON.stringify(loud)).not.toContain('secret-value')
    expect(JSON.stringify(loud)).toContain('extension/nyaa')
    expect(JSON.stringify(mockLog.silly.mock.calls)).toContain('secret-value')
  })

  it('does not echo the query of a rejected deeplink above silly level', () => {
    mockResolveExtensionId.mockReturnValue(undefined)

    handleDeeplinkUrl('nuxy://nope/x?token=secret-value')
    handleDeeplinkUrl('::: ?token=secret-value')

    const loud = [...mockLog.info.mock.calls, ...mockLog.warn.mock.calls].flat()
    expect(JSON.stringify(loud)).not.toContain('secret-value')
  })

  describe('background deeplinks', () => {
    const BEAVER = {
      id: 'com.nuxy.beaver',
      folderName: 'beaver',
      manifest: {
        id: 'com.nuxy.beaver',
        name: 'Beaver',
        version: '1.0.0',
        type: 'tool',
        deeplinks: { schemes: ['media', 'tab-closed', 'add'], background: ['media', 'tab-closed'] },
      },
    }

    beforeEach(() => {
      mockResolveExtensionId.mockReturnValue('com.nuxy.beaver')
      mockGetExtensionById.mockReturnValue(BEAVER)
      mockDeliverBackground.mockReturnValue({ ok: true, background: true })
    })

    it('delivers to the worker without touching the window or the renderer', () => {
      mockIsVisible.mockReturnValue(false)
      mockGetMainWindow.mockReturnValue(fakeWindow())

      const result = handleDeeplinkUrl('nuxy://com.nuxy.beaver/media?bg=1&k=ab&d=xyz')

      expect(result).toEqual({ ok: true, background: true })
      expect(mockDeliverBackground).toHaveBeenCalledWith({
        extensionId: 'com.nuxy.beaver',
        path: 'media',
        query: { bg: '1', k: 'ab', d: 'xyz' },
        source: 'external',
      })
      expect(mockShow).not.toHaveBeenCalled()
      expect(mockFocus).not.toHaveBeenCalled()
      expect(mockSend).not.toHaveBeenCalled()
    })

    it('works without a main window', () => {
      mockGetMainWindow.mockReturnValue(null)
      expect(handleDeeplinkUrl('nuxy://com.nuxy.beaver/tab-closed?d=1')).toEqual({
        ok: true,
        background: true,
      })
    })

    it('passes on a delivery failure (no worker, rate limit)', () => {
      mockDeliverBackground.mockReturnValue({ ok: false, error: 'rate-limited' })
      expect(handleDeeplinkUrl('nuxy://com.nuxy.beaver/media?d=1')).toEqual({
        ok: false,
        error: 'rate-limited',
      })
    })

    it('keeps foreground schemes of the same extension in the foreground', () => {
      mockGetMainWindow.mockReturnValue(fakeWindow())
      handleDeeplinkUrl('nuxy://com.nuxy.beaver/add?x=1')
      expect(mockDeliverBackground).not.toHaveBeenCalled()
      expect(mockSend).toHaveBeenCalled()
    })

    it('the empty path still opens the tool in the foreground', () => {
      mockGetMainWindow.mockReturnValue(fakeWindow())
      handleDeeplinkUrl('nuxy://com.nuxy.beaver')
      expect(mockDeliverBackground).not.toHaveBeenCalled()
      expect(mockSend).toHaveBeenCalled()
    })

    it('does not deliver an undeclared path in the background', () => {
      expect(handleDeeplinkUrl('nuxy://com.nuxy.beaver/other?d=1')).toEqual({
        ok: false,
        error: 'scheme-not-allowed',
      })
      expect(mockDeliverBackground).not.toHaveBeenCalled()
    })
  })

  describe('size limit', () => {
    it('rejects URLs longer than 64 KB before parsing', () => {
      mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
      mockGetExtensionById.mockReturnValue(settingsExtension())
      mockGetMainWindow.mockReturnValue(fakeWindow())
      const base = 'nuxy://settings/extension/nyaa?d='
      const big = base + 'a'.repeat(MAX_DEEPLINK_URL_LENGTH - base.length + 1)

      expect(handleDeeplinkUrl(big)).toEqual({ ok: false, error: 'too-large' })
      expect(mockResolveExtensionId).not.toHaveBeenCalled()
      expect(mockSend).not.toHaveBeenCalled()
      expect(JSON.stringify(mockLog.warn.mock.calls)).not.toContain('aaaa')
    })

    it('accepts a URL of exactly 64 KB', () => {
      mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
      mockGetExtensionById.mockReturnValue(settingsExtension())
      mockGetMainWindow.mockReturnValue(fakeWindow())
      const base = 'nuxy://settings/extension/nyaa?d='
      const exact = base + 'a'.repeat(MAX_DEEPLINK_URL_LENGTH - base.length)
      expect(handleDeeplinkUrl(exact)).toEqual({ ok: true })
    })
  })
})
