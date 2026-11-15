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
} = vi.hoisted(() => ({
  mockGetExtensionById: vi.fn(),
  mockResolveExtensionId: vi.fn(),
  mockGetMainWindow: vi.fn(),
  mockShow: vi.fn(),
  mockFocus: vi.fn(),
  mockIsMinimized: vi.fn().mockReturnValue(false),
  mockRestore: vi.fn(),
  mockIsVisible: vi.fn().mockReturnValue(true),
  mockSend: vi.fn(),
}))

vi.mock('../extensions/registry.js', () => ({
  getExtensionById: mockGetExtensionById,
  resolveExtensionId: mockResolveExtensionId,
}))

vi.mock('../window/manager.js', () => ({
  getMainWindow: mockGetMainWindow,
}))

import { handleDeeplinkUrl } from './dispatch.js'
import { DEEPLINK_OPEN_CHANNEL } from '@nuxyorg/core'

const SETTINGS_MANIFEST = {
  id: 'com.nuxy.settings',
  name: 'Settings',
  version: '1.0.0',
  type: 'tool',
  deeplinks: { schemes: ['extension/:extId'] },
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
    const { deeplinks: _omit, ...bare } = SETTINGS_MANIFEST
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue(settingsExtension(bare))
    mockGetMainWindow.mockReturnValue(fakeWindow())

    const result = handleDeeplinkUrl('nuxy://settings/extension/nyaa', 'internal')

    expect(result).toEqual({ ok: false, error: 'scheme-not-allowed' })
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('allows an empty path for any extension and drops its query', () => {
    const { deeplinks: _omit, ...bare } = SETTINGS_MANIFEST
    mockResolveExtensionId.mockReturnValue('com.nuxy.settings')
    mockGetExtensionById.mockReturnValue(settingsExtension(bare))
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
})
