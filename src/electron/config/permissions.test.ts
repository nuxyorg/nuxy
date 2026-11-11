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
})
