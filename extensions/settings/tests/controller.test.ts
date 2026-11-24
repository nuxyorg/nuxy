/* cspell:ignore angrysearch */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    themes: { list: vi.fn() },
    icons: { listPacks: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}), emit: vi.fn() },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, flattenShellActions, type ShellAction } from '@nuxyorg/core'
import { SettingsController } from '../controller.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

function getRegisteredActions(): ShellAction[] {
  const registerShellActions = window.core!.shell!.registerShellActions as ReturnType<typeof vi.fn>
  const getter = registerShellActions.mock.calls.at(-1)?.[0]
  return getter ? getter() : []
}

function getKeyActionHints() {
  return getRegisteredActions().filter((a) => a.hint)
}

function findRegisteredAction(
  predicate: (action: ReturnType<typeof getRegisteredActions>[number]) => boolean
) {
  return flattenShellActions(getRegisteredActions()).find(predicate)
}

describe('SettingsController boolean rows', () => {
  let ipcInvoke: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    await hoisted
    ;(document as any).documentElement = { style: { setProperty: vi.fn() } }
    ;(document as any).body = { style: {} }
    ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockReset()
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockReset()
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockReset()

    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'getSettings') return { success: true, data: undefined }
      if (channel === 'listSystemFonts') return { success: true, data: [] }
      if (channel === 'listInstalledExtensions') return { success: true, data: [] }
      if (channel === 'getExtensionSettingsSchemas') {
        return {
          success: true,
          data: [
            {
              extId: 'com.nuxy.angrysearch',
              name: 'ANGRYsearch',
              schema: {
                fields: [
                  { key: 'caseSensitive', label: 'Case Sensitive', type: 'toggle', default: false },
                ],
              },
            },
          ],
        }
      }
      if (channel === 'getExtensionSettingValues') return { success: true, data: {} }
      return { success: true, data: undefined }
    })
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
  })

  it('Enter toggles a kernel boolean row directly instead of opening a select dropdown', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await new Promise((resolve) => setTimeout(resolve, 0))

    controller.setSelectedSection('window')
    const meta = controller.computedMeta!
    const start = meta.sectionStartIndex['window'] ?? 0
    const section = meta.sectionsToRender.find((s) => s.id === 'window')!
    const idx = section.resolvedRows.findIndex((r) => r.key === 'alwaysOnTop')
    controller.setSelectedRow(start + idx)

    expect(controller.state.settings.alwaysOnTop).toBe(false)

    const enter = getRegisteredActions().find((a) => a.key === 'Enter')!
    enter.handler?.()

    expect(controller.state.settings.alwaysOnTop).toBe(true)
    expect(controller.state.activeSelect).toBeNull()

    controller.disconnect()
  })

  it('Enter toggles an extension field declared type: "toggle" directly', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))

    const meta = controller.computedMeta!
    const section = meta.sectionsToRender.find((s) =>
      s.resolvedRows.some((r) => 'fieldKey' in r && r.fieldKey === 'caseSensitive')
    )!
    const start = meta.sectionStartIndex[section.id] ?? 0
    const idx = section.resolvedRows.findIndex(
      (r) => 'fieldKey' in r && r.fieldKey === 'caseSensitive'
    )
    controller.setSelectedSection(section.id)
    controller.setSelectedRow(start + idx)

    const enter = getRegisteredActions().find((a) => a.key === 'Enter')!
    enter.handler?.()

    expect(controller.state.extValues['com.nuxy.angrysearch']?.caseSensitive).toBe(true)
    expect(controller.state.activeSelect).toBeNull()

    controller.disconnect()
  })
})

describe('SettingsController list fields', () => {
  let ipcInvoke: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    await hoisted
    ;(document as any).documentElement = { style: { setProperty: vi.fn() } }
    ;(document as any).body = { style: {} }
    ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockReset()
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockReset()
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockReset()

    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'getSettings') return { success: true, data: undefined }
      if (channel === 'listSystemFonts') return { success: true, data: [] }
      if (channel === 'listInstalledExtensions') return { success: true, data: [] }
      if (channel === 'getExtensionSettingsSchemas') {
        return {
          success: true,
          data: [
            {
              extId: 'com.nuxy.angrysearch',
              name: 'ANGRYsearch',
              schema: {
                fields: [
                  {
                    key: 'ignoredRoots',
                    label: 'Ignored Directories',
                    type: 'list',
                    placeholder: '/proc',
                  },
                ],
              },
            },
          ],
        }
      }
      if (channel === 'getExtensionSettingValues') return { success: true, data: {} }
      if (channel === 'saveExtensionSettingValues') return { success: true, data: undefined }
      return { success: true, data: undefined }
    })
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
  })

  it('handleListAdd appends an item and persists via saveExtensionSettingValues', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    controller.handleListAdd({ extId: 'com.nuxy.angrysearch', fieldKey: 'ignoredRoots' }, '/proc')
    await Promise.resolve()

    expect(controller.state.extValues['com.nuxy.angrysearch']?.ignoredRoots).toEqual(['/proc'])
    expect(ipcInvoke).toHaveBeenCalledWith(
      'com.nuxy.settings',
      'saveExtensionSettingValues',
      {
        extId: 'com.nuxy.angrysearch',
        values: { ignoredRoots: ['/proc'] },
      },
      { callerExtId: 'com.nuxy.settings' }
    )

    controller.disconnect()
  })

  it('handleListAdd does not add duplicate or blank values', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    controller.handleListAdd({ extId: 'com.nuxy.angrysearch', fieldKey: 'ignoredRoots' }, '/proc')
    await Promise.resolve()
    controller.handleListAdd({ extId: 'com.nuxy.angrysearch', fieldKey: 'ignoredRoots' }, '/proc')
    await Promise.resolve()
    controller.handleListAdd({ extId: 'com.nuxy.angrysearch', fieldKey: 'ignoredRoots' }, '   ')
    await Promise.resolve()

    expect(controller.state.extValues['com.nuxy.angrysearch']?.ignoredRoots).toEqual(['/proc'])

    controller.disconnect()
  })

  it('handleListRemove removes the item and re-persists the remaining array', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    controller.handleListAdd({ extId: 'com.nuxy.angrysearch', fieldKey: 'ignoredRoots' }, '/proc')
    await Promise.resolve()
    controller.handleListAdd({ extId: 'com.nuxy.angrysearch', fieldKey: 'ignoredRoots' }, '/dev')
    await Promise.resolve()

    controller.handleListRemove({
      extId: 'com.nuxy.angrysearch',
      fieldKey: 'ignoredRoots',
      itemValue: '/proc',
    })
    await Promise.resolve()

    expect(controller.state.extValues['com.nuxy.angrysearch']?.ignoredRoots).toEqual(['/dev'])

    controller.disconnect()
  })

  it('Enter on a list-remove row removes that item', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    controller.handleListAdd({ extId: 'com.nuxy.angrysearch', fieldKey: 'ignoredRoots' }, '/proc')
    await Promise.resolve()

    const meta = controller.computedMeta!
    const section = meta.sectionsToRender.find((s) => s.id === 'com.nuxy.angrysearch')!
    const start = meta.sectionStartIndex[section.id] ?? 0
    const idx = section.resolvedRows.findIndex((r) => 'isExtListRemove' in r && r.isExtListRemove)
    controller.setSelectedSection(section.id)
    controller.setSelectedRow(start + idx)

    const enter = getRegisteredActions().find((a) => a.key === 'Enter')!
    enter.handler?.()
    await Promise.resolve()

    expect(controller.state.extValues['com.nuxy.angrysearch']?.ignoredRoots).toEqual([])

    controller.disconnect()
  })
})

describe('SettingsController extension-toggles rows', () => {
  let ipcInvoke: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    await hoisted
    ;(document as any).documentElement = { style: { setProperty: vi.fn() } }
    ;(document as any).body = { style: {} }
    ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockReset()
    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'listSystemFonts') return { success: true, data: [] }
      if (channel === 'listInstalledExtensions') {
        return {
          success: true,
          data: [
            {
              id: 'com.nuxy.weather',
              manifest: { name: 'Weather', type: 'provider', providerGlance: true },
            },
            {
              id: 'com.nuxy.packages',
              manifest: { name: 'Packages', type: 'tool', providerGlance: true },
            },
          ],
        }
      }
      if (channel === 'getExtensionSettingsSchemas') {
        return {
          success: true,
          data: [
            {
              extId: 'com.nuxy.shell',
              name: 'Shell',
              schema: {
                fields: [
                  {
                    key: 'glanceHidden',
                    label: 'Glance shows',
                    type: 'extension-toggles',
                    manifestFlag: 'providerGlance',
                    orderKey: 'glanceOrder',
                  },
                ],
              },
            },
          ],
        }
      }
      return { success: true, data: undefined }
    })
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
  })

  it('turning a member off adds it to the hidden list; on removes it', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    for (let i = 0; i < 6; i++) await Promise.resolve()

    const row = (controller as any).meta.allRows.find(
      (r: any) => r.isExtMemberToggle && r.memberId === 'com.nuxy.weather'
    )!
    expect(row).toBeDefined()
    expect(controller.getRowValue(row)).toBe(true)

    controller.handleRowSelect(row, false)
    await Promise.resolve()
    expect(controller.state.extValues['com.nuxy.shell']?.glanceHidden).toEqual(['com.nuxy.weather'])
    expect(ipcInvoke).toHaveBeenCalledWith(
      'com.nuxy.settings',
      'saveExtensionSettingValues',
      { extId: 'com.nuxy.shell', values: { glanceHidden: ['com.nuxy.weather'] } },
      { callerExtId: 'com.nuxy.settings' }
    )
    expect(controller.getRowValue(row)).toBe(false)

    controller.handleRowSelect(row, true)
    await Promise.resolve()
    expect(controller.state.extValues['com.nuxy.shell']?.glanceHidden).toEqual([])

    controller.disconnect()
  })

  it('Shift+↓ / Shift+↑ reorder the selected source and the selection follows it', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    for (let i = 0; i < 6; i++) await Promise.resolve()
    const rows = () => (controller as any).meta.allRows as Array<{ memberId?: string }>
    const weatherIdx = rows().findIndex((r) => r.memberId === 'com.nuxy.weather')
    controller.store.setState({ focusedPanel: 'right', selectedRow: weatherIdx })

    const shiftUp = () =>
      findRegisteredAction((a) => a.key === 'ArrowUp' && (a.modifiers ?? []).join() === 'shift')
    const shiftDown = () =>
      findRegisteredAction((a) => a.key === 'ArrowDown' && (a.modifiers ?? []).join() === 'shift')
    // Weather is first: moving up does nothing.
    shiftUp()!.handler!()
    await Promise.resolve()
    expect(controller.state.extValues['com.nuxy.shell']?.glanceOrder).toBeUndefined()

    shiftDown()!.handler!()
    await Promise.resolve()
    expect(controller.state.extValues['com.nuxy.shell']?.glanceOrder).toEqual([
      'com.nuxy.packages',
      'com.nuxy.weather',
    ])
    expect(ipcInvoke).toHaveBeenCalledWith(
      'com.nuxy.settings',
      'saveExtensionSettingValues',
      {
        extId: 'com.nuxy.shell',
        values: { glanceOrder: ['com.nuxy.packages', 'com.nuxy.weather'] },
      },
      { callerExtId: 'com.nuxy.settings' }
    )
    expect(rows()[controller.state.selectedRow].memberId).toBe('com.nuxy.weather')
    expect(
      getKeyActionHints().some((a) => JSON.stringify(a.hint) === JSON.stringify(['⇧', '↑↓']))
    ).toBe(true)

    controller.disconnect()
  })

  it('Shift+↓ / Shift+↑ reorder the selected language and the selection follows it', async () => {
    const base = ipcInvoke.getMockImplementation()!
    ipcInvoke.mockImplementation(async (extId: string, channel: string, ...rest: unknown[]) => {
      if (channel === 'getSettings') {
        return { success: true, data: { preferredLanguages: ['tr', 'en'] } }
      }
      return base(extId, channel, ...rest)
    })
    const controller = new SettingsController(() => {})
    controller.connect()
    for (let i = 0; i < 6; i++) await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const rows = () => (controller as any).meta.allRows as Array<{ langCode?: string }>
    const trIdx = rows().findIndex((r) => r.langCode === 'tr')
    expect(trIdx).toBeGreaterThanOrEqual(0)
    controller.store.setState({ focusedPanel: 'right', selectedRow: trIdx })

    const shiftUp = () =>
      findRegisteredAction((a) => a.key === 'ArrowUp' && (a.modifiers ?? []).join() === 'shift')
    const shiftDown = () =>
      findRegisteredAction((a) => a.key === 'ArrowDown' && (a.modifiers ?? []).join() === 'shift')

    // Turkish is first: moving up does nothing.
    shiftUp()!.handler!()
    expect(controller.state.settings.preferredLanguages).toEqual(['tr', 'en'])

    shiftDown()!.handler!()
    expect(controller.state.settings.preferredLanguages).toEqual(['en', 'tr'])
    expect(ipcInvoke).toHaveBeenCalledWith(
      'com.nuxy.settings',
      'saveSettings',
      expect.objectContaining({ preferredLanguages: ['en', 'tr'] }),
      { callerExtId: 'com.nuxy.settings' }
    )
    expect(rows()[controller.state.selectedRow].langCode).toBe('tr')

    // Last row: moving down does nothing.
    shiftDown()!.handler!()
    expect(controller.state.settings.preferredLanguages).toEqual(['en', 'tr'])

    shiftUp()!.handler!()
    expect(controller.state.settings.preferredLanguages).toEqual(['tr', 'en'])
    expect(rows()[controller.state.selectedRow].langCode).toBe('tr')

    controller.disconnect()
  })
})

describe('SettingsController priority-list rows', () => {
  let ipcInvoke: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    await hoisted
    ;(document as any).documentElement = { style: { setProperty: vi.fn() } }
    ;(document as any).body = { style: {} }
    ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockReset()
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockReset()
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockReset()

    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'getSettings') return { success: true, data: undefined }
      if (channel === 'listSystemFonts') return { success: true, data: [] }
      if (channel === 'listInstalledExtensions') return { success: true, data: [] }
      if (channel === 'getExtensionSettingsSchemas') {
        return {
          success: true,
          data: [
            {
              extId: 'com.nuxy.nyaa',
              name: 'Nyaa Search',
              schema: {
                fields: [
                  {
                    key: 'enterActionPriority',
                    label: 'Enter Key Action Priority',
                    type: 'priority-list',
                    default: ['torrentClient', 'copyMagnet', 'downloadTorrent'],
                    options: [
                      { value: 'torrentClient', label: 'Add via qBittorrent' },
                      { value: 'copyMagnet', label: 'Copy Magnet Link' },
                      { value: 'downloadTorrent', label: 'Save Torrent File' },
                    ],
                  },
                ],
              },
            },
          ],
        }
      }
      if (channel === 'getExtensionSettingValues') {
        return {
          success: true,
          data: {
            enterActionPriority: ['torrentClient', 'copyMagnet', 'downloadTorrent'],
          },
        }
      }
      if (channel === 'saveExtensionSettingValues') return { success: true, data: undefined }
      return { success: true, data: undefined }
    })
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [],
    })
  })

  it('Shift+ArrowDown swaps priority items while editing a priority-list row', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    const meta = controller.computedMeta!
    const section = meta.sectionsToRender.find((s) => s.id === 'com.nuxy.nyaa')!
    const start = meta.sectionStartIndex[section.id] ?? 0
    controller.setSelectedSection(section.id)
    controller.setSelectedRow(start)

    getRegisteredActions()
      .find((a) => a.key === 'Enter')!
      .handler?.()
    expect(controller.state.activePriorityList).toBe('com.nuxy.nyaa:enterActionPriority')
    expect(controller.state.priorityFocused).toBe(0)

    const shiftDown = findRegisteredAction(
      (a) => a.key === 'ArrowDown' && (a.modifiers?.includes('shift') ?? false)
    )!
    shiftDown.handler?.()
    await Promise.resolve()

    expect(controller.state.extValues['com.nuxy.nyaa']?.enterActionPriority).toEqual([
      'copyMagnet',
      'torrentClient',
      'downloadTorrent',
    ])
    expect(controller.state.priorityFocused).toBe(1)

    controller.disconnect()
  })

  it('shows minimal footer hints while editing a priority list', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    const meta = controller.computedMeta!
    const section = meta.sectionsToRender.find((s) => s.id === 'com.nuxy.nyaa')!
    const start = meta.sectionStartIndex[section.id] ?? 0
    controller.setSelectedSection(section.id)
    controller.setSelectedRow(start)

    getRegisteredActions()
      .find((a) => a.key === 'Enter')!
      .handler?.()

    expect(getKeyActionHints()).toHaveLength(3)
    expect(getKeyActionHints().some((a) => a.key === 'Escape')).toBe(false)
    expect(
      getKeyActionHints().find((a) => Array.isArray(a.hint) && a.hint.includes('⇧'))?.hint
    ).toEqual(['⇧', '↑↓'])
    expect(getRegisteredActions().find((a) => a.key === 'Enter')?.label).toBe(
      enTranslations['actions.closeSetting']
    )

    controller.disconnect()
  })
})

describe('SettingsController section slide', () => {
  let ipcInvoke: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockReset()
    ipcInvoke.mockImplementation(async (_ext: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'getSettings') {
        return { success: true, data: {} }
      }
      if (channel === 'listInstalledExtensions') {
        return { success: true, data: [] }
      }
      if (channel === 'getExtensionSettingsSchemas') {
        return { success: true, data: [] }
      }
      return { success: true, data: null }
    })
    ;(window.core!.themes!.list as ReturnType<typeof vi.fn>).mockResolvedValue([])
    ;(window.core!.icons!.listPacks as ReturnType<typeof vi.fn>).mockResolvedValue([])
  })

  it('records which way the detail panel should slide between sections', async () => {
    const controller = new SettingsController(() => {})
    controller.connect()
    await new Promise((resolve) => setTimeout(resolve, 0))

    const sections = controller.computedMeta!.sectionsToRender
    expect(sections.length).toBeGreaterThan(1)
    expect(controller.state.slideDir).toBeNull()

    controller.setSelectedSection(sections[1].id)
    expect(controller.state.slideDir).toBe(1)
    expect(controller.state.focusedPanel).toBe('right')
    controller.clearSlideDir()
    expect(controller.state.slideDir).toBeNull()

    controller.setSelectedSection(sections[0].id, { focusRight: false })
    expect(controller.state.slideDir).toBe(-1)
    expect(controller.state.focusedPanel).toBe('right')

    controller.setSelectedSection(sections[0].id)
    expect(controller.state.slideDir).toBeNull()

    controller.disconnect()
  })
})
