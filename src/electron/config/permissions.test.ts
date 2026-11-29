import { describe, it, expect } from 'vitest'
import { assertHostPermission, effectivePermissions } from './permissions.js'
import { HostChannel } from '@nuxyorg/core'
import type { ExtensionManifest } from '@nuxyorg/core'

const base: ExtensionManifest = {
  id: 'com.nuxy.test',
  name: 'Test',
  version: '1.0.0',
  type: 'tool',
}

describe('effectivePermissions', () => {
  it('defaults to storage only', () => {
    expect(effectivePermissions(base)).toEqual(['storage'])
  })

  it('uses manifest permissions when set', () => {
    expect(
      effectivePermissions({
        ...base,
        permissions: ['clipboard', 'storage'],
      })
    ).toEqual(['clipboard', 'storage'])
  })
})

describe('assertHostPermission', () => {
  it('allows clipboard when permitted', () => {
    expect(
      assertHostPermission(
        { ...base, permissions: ['clipboard', 'storage'] },
        HostChannel.CLIPBOARD_READ
      )
    ).toBeNull()
  })

  it('denies clipboard without permission', () => {
    const r = assertHostPermission(base, HostChannel.CLIPBOARD_READ)
    expect(r?.code).toBe('PERMISSION_DENIED')
  })

  it('gates the clipboard image channels on the "clipboard" permission', () => {
    for (const ch of [
      HostChannel.CLIPBOARD_READ_IMAGE,
      HostChannel.CLIPBOARD_WRITE_IMAGE,
      HostChannel.CLIPBOARD_IMAGE_SIGNATURE,
    ]) {
      expect(assertHostPermission(base, ch)?.code).toBe('PERMISSION_DENIED')
      expect(assertHostPermission({ ...base, permissions: ['clipboard'] }, ch)).toBeNull()
    }
  })

  it('allows storage by default', () => {
    expect(assertHostPermission(base, HostChannel.STORAGE_READ)).toBeNull()
  })

  it('gates notification channels on the "notifications" permission', () => {
    expect(assertHostPermission(base, HostChannel.NOTIFICATION_SHOW)?.code).toBe(
      'PERMISSION_DENIED'
    )
    expect(assertHostPermission(base, HostChannel.NOTIFICATION_CLOSE)?.code).toBe(
      'PERMISSION_DENIED'
    )
    const ok = { ...base, permissions: ['notifications' as const] }
    expect(assertHostPermission(ok, HostChannel.NOTIFICATION_SHOW)).toBeNull()
    expect(assertHostPermission(ok, HostChannel.NOTIFICATION_CLOSE)).toBeNull()
  })

  it('gates island channels on the "island" permission', () => {
    expect(assertHostPermission(base, HostChannel.ISLAND_SHOW)?.code).toBe('PERMISSION_DENIED')
    expect(assertHostPermission(base, HostChannel.ISLAND_DISMISS)?.code).toBe('PERMISSION_DENIED')
    const ok = { ...base, permissions: ['island' as const] }
    expect(assertHostPermission(ok, HostChannel.ISLAND_SHOW)).toBeNull()
    expect(assertHostPermission(ok, HostChannel.ISLAND_DISMISS)).toBeNull()
    expect(assertHostPermission(base, HostChannel.ISLAND_SET_STATUS)?.code).toBe(
      'PERMISSION_DENIED'
    )
    expect(assertHostPermission(ok, HostChannel.ISLAND_SET_STATUS)).toBeNull()
    expect(assertHostPermission(base, HostChannel.ISLAND_SET_LIVE)?.code).toBe('PERMISSION_DENIED')
    expect(assertHostPermission(ok, HostChannel.ISLAND_SET_LIVE)).toBeNull()
  })

  it('gates media control on the "media" permission', () => {
    expect(assertHostPermission(base, HostChannel.MEDIA_CONTROL)?.code).toBe('PERMISSION_DENIED')
    const ok = { ...base, permissions: ['media' as const] }
    expect(assertHostPermission(ok, HostChannel.MEDIA_CONTROL)).toBeNull()
    expect(assertHostPermission(base, HostChannel.MEDIA_GET_ARTWORK)?.code).toBe(
      'PERMISSION_DENIED'
    )
    expect(assertHostPermission(ok, HostChannel.MEDIA_GET_ARTWORK)).toBeNull()
    expect(assertHostPermission(base, HostChannel.MEDIA_LIST_PLAYERS)?.code).toBe(
      'PERMISSION_DENIED'
    )
    expect(assertHostPermission(ok, HostChannel.MEDIA_LIST_PLAYERS)).toBeNull()
  })
})

describe('assertHostPermission: elevate', () => {
  it('run and status need elevate', () => {
    expect(assertHostPermission(base, HostChannel.ELEVATE_RUN)?.code).toBe('PERMISSION_DENIED')
    expect(assertHostPermission(base, HostChannel.ELEVATE_STATUS)?.code).toBe('PERMISSION_DENIED')
    const ext = { ...base, permissions: ['elevate'] as ExtensionManifest['permissions'] }
    expect(assertHostPermission(ext, HostChannel.ELEVATE_RUN)).toBeNull()
    expect(assertHostPermission(ext, HostChannel.ELEVATE_STATUS)).toBeNull()
  })

  it('opening and ending a session needs elevate.session, not just elevate', () => {
    const ext = { ...base, permissions: ['elevate'] as ExtensionManifest['permissions'] }
    expect(assertHostPermission(ext, HostChannel.ELEVATE_START)?.code).toBe('PERMISSION_DENIED')
    expect(assertHostPermission(ext, HostChannel.ELEVATE_STOP)?.code).toBe('PERMISSION_DENIED')
    const owner = {
      ...base,
      permissions: ['elevate.session'] as ExtensionManifest['permissions'],
    }
    expect(assertHostPermission(owner, HostChannel.ELEVATE_START)).toBeNull()
    expect(assertHostPermission(owner, HostChannel.ELEVATE_STOP)).toBeNull()
  })
})
