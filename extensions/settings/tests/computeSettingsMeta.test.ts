/* cspell:ignore angrysearch */
import { describe, it, expect } from 'vitest'
import { computeSettingsMeta, type ComputeSettingsMetaParams } from '../meta.ts'

const t = (key: string) => key

function baseParams(overrides: Partial<ComputeSettingsMetaParams> = {}): ComputeSettingsMetaParams {
  return {
    themes: [],
    iconPacks: [],
    systemFonts: [],
    extSchemas: [],
    installedExtensions: [],
    ollamaModelOptions: [],
    preferredLanguages: [],
    extValues: {},
    t,
    ...overrides,
  }
}

describe('computeSettingsMeta — type: "list" fields', () => {
  const extSchemas = [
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
  ]

  it('emits one add row and no remove rows when the list is empty', () => {
    const meta = computeSettingsMeta(baseParams({ extSchemas }))
    const section = meta.extSections.find((s) => s.id === 'com.nuxy.angrysearch')!
    expect(section.resolvedRows).toHaveLength(1)
    const [addRow] = section.resolvedRows
    expect(addRow).toMatchObject({
      isExtListAdd: true,
      extId: 'com.nuxy.angrysearch',
      fieldKey: 'ignoredRoots',
    })
  })

  it('emits a remove row per saved item, reading from the new array shape', () => {
    const meta = computeSettingsMeta(
      baseParams({
        extSchemas,
        extValues: { 'com.nuxy.angrysearch': { ignoredRoots: ['/proc', '/dev'] } },
      })
    )
    const section = meta.extSections.find((s) => s.id === 'com.nuxy.angrysearch')!
    expect(section.resolvedRows).toHaveLength(3)
    const removeRows = section.resolvedRows.slice(1)
    expect(removeRows.every((r) => 'isExtListRemove' in r && r.isExtListRemove)).toBe(true)
    expect(removeRows.map((r) => (r as { itemValue: string }).itemValue)).toEqual(['/proc', '/dev'])
  })

  it('migrates a legacy comma-separated string value into remove rows', () => {
    const meta = computeSettingsMeta(
      baseParams({
        extSchemas,
        extValues: { 'com.nuxy.angrysearch': { ignoredRoots: '/proc,/dev,/sys' } },
      })
    )
    const section = meta.extSections.find((s) => s.id === 'com.nuxy.angrysearch')!
    const removeRows = section.resolvedRows.slice(1)
    expect(removeRows.map((r) => (r as { itemValue: string }).itemValue)).toEqual([
      '/proc',
      '/dev',
      '/sys',
    ])
  })

  it('includes list rows in allRows and sectionsToRender', () => {
    const meta = computeSettingsMeta(
      baseParams({
        extSchemas,
        extValues: { 'com.nuxy.angrysearch': { ignoredRoots: ['/proc'] } },
      })
    )
    expect(meta.allRows.filter((r) => 'isExtListAdd' in r || 'isExtListRemove' in r)).toHaveLength(
      2
    )
    const renderSection = meta.sectionsToRender.find((s) => s.id === 'com.nuxy.angrysearch')!
    expect(renderSection.resolvedRows).toHaveLength(2)
  })
})

describe('computeSettingsMeta — type: "priority-list" fields', () => {
  const extSchemas = [
    {
      extId: 'com.nuxy.nyaa',
      name: 'Nyaa Search',
      schema: {
        fields: [
          {
            key: 'enterActionPriority',
            label: 'Enter Key Action Priority',
            type: 'priority-list',
            options: [
              { value: 'torrentClient', label: 'Add via qBittorrent' },
              { value: 'copyMagnet', label: 'Copy Magnet Link' },
            ],
          },
        ],
      },
    },
  ]

  it('emits a single extension row for the priority list field', () => {
    const meta = computeSettingsMeta(baseParams({ extSchemas }))
    const section = meta.extSections.find((s) => s.id === 'com.nuxy.nyaa')!
    expect(section.resolvedRows).toHaveLength(1)
    expect(section.resolvedRows[0]).toMatchObject({
      isExtension: true,
      type: 'priority-list',
      fieldKey: 'enterActionPriority',
      options: [
        { value: 'torrentClient', label: 'Add via qBittorrent' },
        { value: 'copyMagnet', label: 'Copy Magnet Link' },
      ],
    })
  })
})

describe('computeSettingsMeta — conditional fields via showIf', () => {
  const extSchemas = [
    {
      extId: 'com.nuxy.qbittorrent',
      name: 'qBittorrent',
      schema: {
        fields: [
          {
            key: 'authMethod',
            label: 'Login Method',
            type: 'select',
            default: 'credentials',
            options: [
              { value: 'credentials', label: 'Username & Password' },
              { value: 'apikey', label: 'API Key' },
            ],
          },
          {
            key: 'username',
            label: 'Username',
            type: 'text',
            showIf: { key: 'authMethod', equals: 'credentials' },
          },
          {
            key: 'apiKey',
            label: 'API Key',
            type: 'text',
            showIf: { key: 'authMethod', equals: 'apikey' },
          },
        ],
      },
    },
  ]

  it('renders only the field matching the default value of the controlling field', () => {
    const meta = computeSettingsMeta(baseParams({ extSchemas }))
    const section = meta.extSections.find((s) => s.id === 'com.nuxy.qbittorrent')!
    const keys = section.resolvedRows.map((r) => (r as { fieldKey: string }).fieldKey)
    expect(keys).toEqual(['authMethod', 'username'])
  })

  it('switches the rendered field when the controlling value changes', () => {
    const meta = computeSettingsMeta(
      baseParams({
        extSchemas,
        extValues: { 'com.nuxy.qbittorrent': { authMethod: 'apikey' } },
      })
    )
    const section = meta.extSections.find((s) => s.id === 'com.nuxy.qbittorrent')!
    const keys = section.resolvedRows.map((r) => (r as { fieldKey: string }).fieldKey)
    expect(keys).toEqual(['authMethod', 'apiKey'])
  })
})

describe('computeSettingsMeta — type: "extension-toggles" fields', () => {
  const extSchemas = [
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
          },
        ],
      },
    },
  ]
  const installedExtensions = [
    {
      id: 'com.nuxy.weather',
      manifest: { name: 'Weather', type: 'provider', providerGlance: true },
    },
    { id: 'com.nuxy.packages', manifest: { name: 'Packages', type: 'tool', providerGlance: true } },
    { id: 'com.nuxy.notes', manifest: { name: 'Notes', type: 'tool' } },
    {
      id: 'com.nuxy.calendar',
      manifest: { name: 'Calendar', type: 'tool', providerGlance: true },
      disabled: true,
    },
  ]

  it('emits one toggle row per enabled extension whose manifest has the flag', () => {
    const meta = computeSettingsMeta(baseParams({ extSchemas, installedExtensions }))
    const rows = meta.extSections.find((s) => s.id === 'com.nuxy.shell')!.resolvedRows
    // The field label prefixes each row so it is clear what the switch controls.
    expect(rows.map((r) => r.label)).toEqual(['Glance shows › Weather', 'Glance shows › Packages'])
    expect(rows[0]).toMatchObject({
      isExtension: false,
      isExtMemberToggle: true,
      extId: 'com.nuxy.shell',
      fieldKey: 'glanceHidden',
      memberId: 'com.nuxy.weather',
    })
    expect(rows[0].options.map((o) => o.value)).toEqual([true, false])
  })

  it('emits no rows when no installed extension has the flag', () => {
    const meta = computeSettingsMeta(
      baseParams({ extSchemas, installedExtensions: [installedExtensions[2]] })
    )
    expect(meta.extSections.find((s) => s.id === 'com.nuxy.shell')?.resolvedRows ?? []).toEqual([])
  })
})

describe('computeSettingsMeta — reorderable "extension-toggles" fields', () => {
  const extSchemas = [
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
            description: 'Turn sources on or off; Shift+↑↓ reorders.',
          },
        ],
      },
    },
  ]
  const installedExtensions = ['calendar', 'packages', 'weather', 'world-clock'].map((id) => ({
    id: `com.nuxy.${id}`,
    manifest: { name: id, type: 'provider', providerGlance: true },
  }))
  const members = (extValues: Record<string, Record<string, unknown>> = {}) =>
    computeSettingsMeta(baseParams({ extSchemas, installedExtensions, extValues }))
      .extSections.find((s) => s.id === 'com.nuxy.shell')!
      .resolvedRows.map((r) => (r as { memberId: string }).memberId)

  it('keeps the installed order when no order is saved', () => {
    expect(members()).toEqual([
      'com.nuxy.calendar',
      'com.nuxy.packages',
      'com.nuxy.weather',
      'com.nuxy.world-clock',
    ])
  })

  it('follows the saved order; members missing from it go last', () => {
    expect(
      members({ 'com.nuxy.shell': { glanceOrder: ['com.nuxy.weather', 'com.nuxy.calendar'] } })
    ).toEqual([
      'com.nuxy.weather',
      'com.nuxy.calendar',
      'com.nuxy.packages',
      'com.nuxy.world-clock',
    ])
  })

  it('carries the field description on the first row and the order key on every row', () => {
    const rows = computeSettingsMeta(
      baseParams({ extSchemas, installedExtensions })
    ).extSections.find((s) => s.id === 'com.nuxy.shell')!.resolvedRows as Array<{
      description?: string
      orderKey?: string
    }>
    expect(rows[0].description).toBe('Turn sources on or off; Shift+↑↓ reorders.')
    expect(rows.slice(1).every((r) => r.description === undefined)).toBe(true)
    expect(rows.every((r) => r.orderKey === 'glanceOrder')).toBe(true)
  })
})

describe('computeSettingsMeta — shell section first', () => {
  const schema = (extId: string, name: string) => ({
    extId,
    name,
    schema: { fields: [{ key: 'x', label: 'X', type: 'toggle' }] },
  })
  const extSchemas = [
    schema('com.nuxy.angrysearch', 'ANGRYsearch'),
    schema('com.nuxy.calendar', 'Calendar'),
    schema('com.nuxy.shell', 'Nuxy Shell'),
    schema('com.nuxy.weather', 'Weather'),
  ]
  const installedExtensions = [
    { id: 'com.nuxy.angrysearch', manifest: { name: 'ANGRYsearch', type: 'tool' } },
    { id: 'com.nuxy.calendar', manifest: { name: 'Calendar', type: 'tool' } },
    { id: 'com.nuxy.shell', manifest: { name: 'Nuxy Shell', type: 'tool', bootstrap: true } },
    { id: 'com.nuxy.weather', manifest: { name: 'Weather', type: 'provider' } },
  ]

  it('lists the bootstrap (shell) extension before the other extensions, rest unchanged', () => {
    const meta = computeSettingsMeta(baseParams({ extSchemas, installedExtensions }))
    expect(meta.extSections.map((s) => s.id)).toEqual([
      'com.nuxy.shell',
      'com.nuxy.angrysearch',
      'com.nuxy.calendar',
      'com.nuxy.weather',
    ])
    const ids = meta.sectionsToRender.map((s) => s.id)
    expect(ids.indexOf('com.nuxy.shell')).toBe(ids.indexOf('com.nuxy.angrysearch') - 1)
  })
})
