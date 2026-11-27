/* cspell:ignore recents */
import { describe, it, expect } from 'vitest'
import {
  buildListResults,
  buildOmnibarSections,
  buildNavigableResults,
  buildProviderCardItems,
  buildProviderCardGroups,
} from '../utils/list-results.ts'
import type { Tool, ProviderState, Provider, ListItem } from '../types.ts'

const makeTool = (id: string, name: string): Tool => ({ id, manifest: { id, name } }) as Tool

describe('buildListResults', () => {
  it('returns all tools when query is empty and no recents', () => {
    const tools = [makeTool('t1', 'Calculator'), makeTool('t2', 'Clipboard')]
    const result = buildListResults(tools, '', {}, [])
    expect(result.map((r) => r.id)).toEqual(['t1', 't2'])
  })

  it('filters tools by title when query is provided', () => {
    const tools = [makeTool('t1', 'Calculator'), makeTool('t2', 'Clipboard')]
    const result = buildListResults(tools, 'calc', {}, [])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('t1')
  })

  it('matches a dotted capital İ with a lowercase i (Turkish titles)', () => {
    const tools = [makeTool('t1', 'İndirme Yöneticisi'), makeTool('t2', 'Notlar')]
    expect(buildListResults(tools, 'indirme', {}, []).map((r) => r.id)).toEqual(['t1'])
    expect(buildListResults(tools, 'İndirme', {}, []).map((r) => r.id)).toEqual(['t1'])
  })

  it('matches Turkish letters case- and diacritic-insensitively', () => {
    const tools = [makeTool('t1', 'Işık Ayarları'), makeTool('t2', 'Install Packages')]
    expect(buildListResults(tools, 'isik', {}, []).map((r) => r.id)).toEqual(['t1'])
    expect(buildListResults(tools, 'IŞIK', {}, []).map((r) => r.id)).toEqual(['t1'])
    expect(buildListResults(tools, 'install', {}, []).map((r) => r.id)).toEqual(['t2'])
    expect(buildListResults(tools, 'yöneticisi', {}, [])).toHaveLength(0)
  })

  it('filters tools by id when query matches id', () => {
    const tools = [makeTool('com.nuxy.clip', 'Clipboard'), makeTool('com.nuxy.calc', 'Calc')]
    const result = buildListResults(tools, 'clip', {}, [])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('com.nuxy.clip')
  })

  it('places recent tools first when query is empty', () => {
    const tools = [makeTool('t1', 'A'), makeTool('t2', 'B'), makeTool('t3', 'C')]
    const result = buildListResults(tools, '', {}, ['t3', 't1'])
    expect(result[0].id).toBe('t3')
    expect(result[1].id).toBe('t1')
    expect(result[2].id).toBe('t2')
  })

  it('deduplicates tools', () => {
    const tools = [makeTool('t1', 'A'), makeTool('t1', 'A duplicate')]
    const result = buildListResults(tools, '', {}, [])
    expect(result).toHaveLength(1)
  })

  it('appends list provider items after tools', () => {
    const tools = [makeTool('t1', 'Tool')]
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: false,
        type: 'list',
        name: 'Provider',
        items: [{ id: 'p1-item', title: 'From Provider' }],
      },
    }
    const result = buildListResults(tools, '', providerStates, [])
    expect(result).toHaveLength(2)
    expect(result[1].id).toBe('p1-item')
  })

  it('keeps stale provider items visible while loading', () => {
    const tools: Tool[] = []
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: true,
        type: 'list',
        name: 'Provider',
        items: [{ id: 'p1-item', title: 'From Provider' }],
      },
    }
    const result = buildListResults(tools, '', providerStates, [])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('p1-item')
  })

  it('skips non-list provider types', () => {
    const tools: Tool[] = []
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: false,
        type: 'result',
        name: 'Provider',
        items: [{ id: 'p1-item', title: 'Result' }],
      },
    }
    const result = buildListResults(tools, '', providerStates, [])
    expect(result).toHaveLength(0)
  })

  it('deduplicates provider items already present as tools', () => {
    const tools = [makeTool('shared', 'Shared')]
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: false,
        type: 'list',
        name: 'Provider',
        items: [{ id: 'shared', title: 'Shared from provider' }],
      },
    }
    const result = buildListResults(tools, '', providerStates, [])
    expect(result).toHaveLength(1)
  })

  it('keeps execute provider items when id matches a tool', () => {
    const tools = [makeTool('com.nuxy.notes', 'Notes')]
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [
          {
            id: 'com.nuxy.notes',
            title: 'Save as note',
            execute: { channel: 'notes:create_from_provider', payload: { text: 'hi' } },
          },
        ],
      },
    }
    const result = buildListResults(tools, 'hi', providerStates, [])
    expect(result.some((i) => i.execute?.channel === 'notes:create_from_provider')).toBe(true)
  })
})

describe('buildListResults with usageStats affinity', () => {
  it('boosts tools matching past query prefix to the top of filtered results', () => {
    const tools = [
      makeTool('com.nuxy.clipboard', 'Clipboard'),
      makeTool('com.nuxy.calculator', 'Calculator'),
    ]
    const usageStats = {
      'com.nuxy.calculator': { count: 5, queries: ['calc', 'calculator'] },
    }
    const result = buildListResults(tools, 'c', {}, [], usageStats)
    expect(result[0].id).toBe('com.nuxy.calculator')
    expect(result[1].id).toBe('com.nuxy.clipboard')
  })

  it('maintains original filter order when no usage data matches', () => {
    const tools = [makeTool('t1', 'Alpha'), makeTool('t2', 'Algebra')]
    const result = buildListResults(tools, 'al', {}, [], {})
    expect(result.map((r) => r.id)).toEqual(['t1', 't2'])
  })

  it('uses prefix match: past query that starts with current query counts', () => {
    const tools = [makeTool('t1', 'Notes'), makeTool('t2', 'Nyaa')]
    const usageStats = {
      t2: { count: 3, queries: ['nyaa', 'ny'] },
    }
    const result = buildListResults(tools, 'ny', {}, [], usageStats)
    expect(result[0].id).toBe('t2')
  })

  it('uses prefix match: current query that starts with past query counts', () => {
    const tools = [makeTool('t1', 'Calculator'), makeTool('t2', 'Clipboard')]
    const usageStats = {
      t1: { count: 2, queries: ['ca'] },
    }
    const result = buildListResults(tools, 'calc', {}, [], usageStats)
    expect(result[0].id).toBe('t1')
  })

  it('does not affect empty-query ordering', () => {
    const tools = [makeTool('t1', 'A'), makeTool('t2', 'B')]
    const usageStats = { t2: { count: 10, queries: ['b'] } }
    const result = buildListResults(tools, '', {}, [], usageStats)
    expect(result.map((r) => r.id)).toEqual(['t1', 't2'])
  })
})

describe('buildOmnibarSections', () => {
  it('puts tools in the first section and flatItems matches section items', () => {
    const tools = [makeTool('t1', 'Calculator'), makeTool('t2', 'Clipboard')]
    const { sections, flatItems } = buildOmnibarSections(tools, '', {}, [], [])
    expect(sections[0]).toEqual({
      id: 'tools',
      label: 'Tools',
      labelKey: 'sections.tools',
      items: expect.any(Array),
    })
    expect(sections[0].items).toHaveLength(2)
    expect(flatItems).toEqual(sections.flatMap((s) => s.items))
  })

  it('omits tools section when filter matches nothing', () => {
    const tools = [makeTool('t1', 'Calculator')]
    const { sections } = buildOmnibarSections(tools, 'xyz', {}, [], [])
    expect(sections).toEqual([])
  })

  it('omits tools section when query is empty and would show all tools', () => {
    const tools = [makeTool('t1', 'Calculator')]
    const { sections } = buildOmnibarSections(tools, '', {}, [], [])
    expect(sections[0].items).toHaveLength(1)
  })

  it('omits action provider sections when query is empty', () => {
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [{ id: 'a', title: 'Save as note' }],
      },
    }
    const providers: Provider[] = [
      {
        id: 'p1',
        manifest: { name: 'Notes', providerGroup: 'actions' } as Provider['manifest'],
      },
    ]
    const { sections } = buildOmnibarSections([], '', providerStates, [], providers)
    expect(sections).toEqual([])
  })

  it('creates one section per list provider with provider name as label', () => {
    const providerStates: Record<string, ProviderState> = {
      'com.nuxy.notes': {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [{ id: 'note-action', title: 'Save as note', execute: { channel: 'notes:create' } }],
      },
    }
    const providers: Provider[] = [
      {
        id: 'com.nuxy.notes',
        manifest: { name: 'Notes', providerType: 'list' } as Provider['manifest'],
      },
    ]
    const { sections, flatItems } = buildOmnibarSections([], 'hello', providerStates, [], providers)
    expect(sections.map((s) => s.id)).toEqual(['com.nuxy.notes'])
    expect(sections[0].label).toBe('Notes')
    expect(flatItems[0].title).toBe('Save as note')
  })

  it('merges providers sharing providerGroup into one section', () => {
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [{ id: 'a', title: 'Save as note' }],
      },
      p2: {
        loading: false,
        type: 'list',
        name: 'Ask Ollama',
        items: [{ id: 'b', title: 'Ask Ollama' }],
      },
    }
    const providers: Provider[] = [
      {
        id: 'p1',
        manifest: { name: 'Notes', providerGroup: 'actions' } as Provider['manifest'],
      },
      {
        id: 'p2',
        manifest: { name: 'Ask Ollama', providerGroup: 'actions' } as Provider['manifest'],
      },
    ]
    const { sections } = buildOmnibarSections([], 'q', providerStates, [], providers)
    expect(sections).toHaveLength(1)
    expect(sections[0].id).toBe('actions')
    expect(sections[0].label).toBe('Tool actions')
    expect(sections[0].labelKey).toBe('sections.actions')
    expect(sections[0].items).toHaveLength(2)
  })

  it('orders items in a grouped section by confidence, highest first', () => {
    const providerStates: Record<string, ProviderState> = {
      notes: {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [{ id: 'note', title: 'Save as note', confidence: 0.1 }],
      },
      video: {
        loading: false,
        type: 'list',
        name: 'Video',
        items: [{ id: 'video', title: 'Download video', confidence: 0.95 }],
      },
    }
    const providers: Provider[] = ['notes', 'video'].map((id) => ({
      id,
      manifest: { name: id, providerGroup: 'actions' } as Provider['manifest'],
    }))
    const { sections } = buildOmnibarSections(
      [],
      'https://youtu.be/x',
      providerStates,
      [],
      providers
    )
    expect(sections[0].items.map((i) => i.id)).toEqual(['video', 'note'])
  })

  it("drops a provider's open-me row when its own tool is already in Tools", () => {
    const tools = [makeTool('com.x.monitor', 'System Monitor')]
    const openSelf = {
      id: 'com.x.monitor',
      title: 'System Monitor',
      execute: { channel: 'open', payload: {} },
    }
    const providerStates: Record<string, ProviderState> = {
      'com.x.monitor': { loading: false, type: 'list', name: 'System Monitor', items: [openSelf] },
    }
    const providers = [{ id: 'com.x.monitor', manifest: { name: 'System Monitor' } }] as Provider[]

    const typedName = buildOmnibarSections(tools, 'system monitor', providerStates, [], providers)
    expect(typedName.sections.map((s) => s.id)).toEqual(['tools'])
    expect(typedName.flatItems.map((i) => i.id)).toEqual(['com.x.monitor'])

    // A keyword the tool name does not match ("cpu"): the provider row is the only way in.
    const keyword = buildOmnibarSections(tools, 'cpu', providerStates, [], providers)
    expect(keyword.sections.map((s) => s.id)).toEqual(['com.x.monitor'])
  })

  it('keeps provider rows with the provider id that do something other than open', () => {
    const tools = [makeTool('com.x.notes', 'Notes')]
    const providerStates: Record<string, ProviderState> = {
      'com.x.notes': {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [
          {
            id: 'com.x.notes',
            title: 'Save as note',
            execute: { channel: 'notes:create_from_provider', payload: { text: 'notes' } },
          },
        ],
      },
    }
    const providers = [{ id: 'com.x.notes', manifest: { name: 'Notes' } }] as Provider[]
    const { flatItems } = buildOmnibarSections(tools, 'notes', providerStates, [], providers)
    expect(flatItems.map((i) => i.title)).toEqual(['Notes', 'Save as note'])
  })

  it('orders provider sections by their best confidence, below the tools section', () => {
    const tools = [makeTool('t1', 'Disk Cleaner')]
    const providerStates: Record<string, ProviderState> = {
      ollama: {
        loading: false,
        type: 'list',
        name: 'Ollama',
        items: [{ id: 'ask', title: 'Ask Ollama', confidence: 0.1 }],
      },
      health: {
        loading: false,
        type: 'list',
        name: 'PC Health',
        items: [{ id: 'disk', title: 'Disk Usage', confidence: 0.9 }],
      },
      plain: {
        loading: false,
        type: 'list',
        name: 'Plain',
        items: [{ id: 'plain', title: 'Plain' }],
      },
    }
    const providers: Provider[] = [
      { id: 'ollama', manifest: { name: 'Ollama', providerGroup: 'actions' } },
      { id: 'health', manifest: { name: 'PC Health' } },
      { id: 'plain', manifest: { name: 'Plain' } },
    ] as Provider[]
    const { sections, flatItems } = buildOmnibarSections(
      tools,
      'disk',
      providerStates,
      [],
      providers
    )
    expect(sections.map((s) => s.id)).toEqual(['tools', 'health', 'plain', 'actions'])
    expect(flatItems.map((i) => i.id)).toEqual(['t1', 'disk', 'plain', 'ask'])
  })

  it('treats a missing or invalid confidence as 0.5 and keeps ties in provider order', () => {
    const providerStates: Record<string, ProviderState> = {
      a: { loading: false, type: 'list', name: 'A', items: [{ id: 'a', title: 'A' }] },
      b: {
        loading: false,
        type: 'list',
        name: 'B',
        items: [{ id: 'b', title: 'B', confidence: Number.NaN }],
      },
      c: {
        loading: false,
        type: 'list',
        name: 'C',
        items: [{ id: 'c', title: 'C', confidence: 0.2 }],
      },
      d: {
        loading: false,
        type: 'list',
        name: 'D',
        items: [{ id: 'd', title: 'D', confidence: 0.6 }],
      },
    }
    const providers: Provider[] = ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      manifest: { name: id, providerGroup: 'actions' } as Provider['manifest'],
    }))
    const { sections, flatItems } = buildOmnibarSections([], 'q', providerStates, [], providers)
    expect(sections[0].items.map((i) => i.id)).toEqual(['d', 'a', 'b', 'c'])
    expect(flatItems.map((i) => i.id)).toEqual(['d', 'a', 'b', 'c'])
  })

  it('uses providerGroupLabel when set', () => {
    const providerStates: Record<string, ProviderState> = {
      p1: {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [{ id: 'a', title: 'Save' }],
      },
    }
    const providers: Provider[] = [
      {
        id: 'p1',
        manifest: {
          name: 'Notes',
          providerGroup: 'actions',
          providerGroupLabel: 'Quick actions',
        } as Provider['manifest'],
      },
    ]
    const { sections } = buildOmnibarSections([], 'q', providerStates, [], providers)
    expect(sections[0].label).toBe('Quick actions')
  })

  it('includes loading list provider sections before items arrive', () => {
    const providerStates: Record<string, ProviderState> = {
      p1: { loading: true, type: 'list', name: 'Slow', items: [] },
    }
    const { sections } = buildOmnibarSections(
      [],
      'q',
      providerStates,
      [],
      [{ id: 'p1', manifest: { name: 'Slow' } as Provider['manifest'] }]
    )
    expect(sections[0].loading).toBe(true)
    expect(sections[0].items).toHaveLength(0)
  })

  it('orders provider sections by providers array registration order', () => {
    const providerStates: Record<string, ProviderState> = {
      z: {
        loading: false,
        type: 'list',
        name: 'Zebra',
        items: [{ id: 'z1', title: 'Z' }],
      },
      a: {
        loading: false,
        type: 'list',
        name: 'Alpha',
        items: [{ id: 'a1', title: 'A' }],
      },
    }
    const providers: Provider[] = [
      { id: 'a', manifest: { name: 'Alpha' } as Provider['manifest'] },
      { id: 'z', manifest: { name: 'Zebra' } as Provider['manifest'] },
    ]
    const { sections } = buildOmnibarSections([], 'q', providerStates, [], providers)
    expect(sections.map((s) => s.id)).toEqual(['a', 'z'])
  })
})

describe('buildProviderCardItems', () => {
  it('includes result and compare provider items in registration order', () => {
    const providerStates: Record<string, ProviderState> = {
      calc: {
        loading: false,
        type: 'result',
        name: 'Calculator',
        items: [{ id: 'calc-result', title: '= 4', value: '4' }],
      },
      conv: {
        loading: false,
        type: 'compare',
        name: 'Convert',
        items: [
          {
            id: 'conv-1',
            title: 'km → mi',
            value: '0.62',
            meta: {
              left: { text: '1 km', badge: 'from' },
              right: { text: '0.62 mi', badge: 'to' },
            },
          } as ListItem & {
            meta: {
              left: { text: string; badge: string }
              right: { text: string; badge: string }
            }
          },
        ],
      },
    }
    const providers: Provider[] = [
      { id: 'calc', manifest: { name: 'Calculator' } as Provider['manifest'] },
      { id: 'conv', manifest: { name: 'Convert' } as Provider['manifest'] },
    ]
    const cards = buildProviderCardItems(providerStates, providers)
    expect(cards.map((c) => c.id)).toEqual(['calc-result', 'conv-1'])
    expect(cards.every((c) => c.isProviderCard)).toBe(true)
  })

  it('skips compare items without both sides', () => {
    const providerStates: Record<string, ProviderState> = {
      conv: {
        loading: false,
        type: 'compare',
        name: 'Convert',
        items: [
          {
            id: 'bad',
            title: 'bad',
            value: 'x',
            meta: { left: { text: 'a', badge: 'b' } },
          } as ListItem & { meta: { left: { text: string; badge: string } } },
        ],
      },
    }
    expect(buildProviderCardItems(providerStates)).toEqual([])
  })
})

describe('buildNavigableResults', () => {
  it('places provider cards before tools and list providers', () => {
    const tools = [makeTool('t1', 'Tool')]
    const providerStates: Record<string, ProviderState> = {
      calc: {
        loading: false,
        type: 'result',
        name: 'Calculator',
        items: [{ id: 'calc-result', title: '= 4', value: '4' }],
      },
      p1: {
        loading: false,
        type: 'list',
        name: 'Notes',
        items: [{ id: 'note-action', title: 'Save as note' }],
      },
    }
    const listResults = buildListResults(tools, '', providerStates, [])
    const navigable = buildNavigableResults(listResults, providerStates, [
      { id: 'calc', manifest: { name: 'Calculator' } as Provider['manifest'] },
      { id: 'p1', manifest: { name: 'Notes' } as Provider['manifest'] },
    ])
    expect(navigable.map((i) => i.id)).toEqual(['calc-result', 't1', 'note-action'])
  })
})

describe('mixed item presentation (display) and providerId stamping', () => {
  const calendarStates = (): Record<string, ProviderState> => ({
    cal: {
      loading: false,
      type: 'result',
      name: 'Calendar',
      items: [
        { id: 'today', title: 'Today', value: '09:00 Standup' },
        { id: 'add', title: 'Add to calendar', display: 'row', execute: { channel: 'compose' } },
      ],
    },
    notes: {
      loading: false,
      type: 'list',
      name: 'Notes',
      items: [
        { id: 'save', title: 'Save as note' },
        { id: 'big', title: 'Pinned note', value: 'v', display: 'card' },
      ],
    },
  })
  const providers: Provider[] = [
    { id: 'cal', manifest: { name: 'Calendar' } as Provider['manifest'] },
    { id: 'notes', manifest: { name: 'Notes' } as Provider['manifest'] },
  ]

  it('row items of a result provider go to the list sections', () => {
    const { sections } = buildOmnibarSections([], 'x', calendarStates(), [], providers)
    const cal = sections.find((s) => s.id === 'cal')
    expect(cal?.items.map((i) => i.id)).toEqual(['add'])
    expect(cal?.label).toBe('Calendar')
    const notes = sections.find((s) => s.id === 'notes')
    expect(notes?.items.map((i) => i.id)).toEqual(['save'])
  })

  it('card items of any provider go to the card zone', () => {
    const cards = buildProviderCardItems(calendarStates(), providers)
    expect(cards.map((c) => c.id)).toEqual(['today', 'big'])
    const groups = buildProviderCardGroups(calendarStates(), providers)
    expect(groups.map((g) => [g.id, g.type, g.items.length])).toEqual([
      ['cal', 'result', 1],
      ['notes', 'result', 1],
    ])
  })

  it('stamps providerId on cards and rows (keeps an explicit one)', () => {
    const states = calendarStates()
    states.cal.items[0].providerId = 'explicit'
    const cards = buildProviderCardItems(states, providers)
    expect(cards.map((c) => c.providerId)).toEqual(['explicit', 'notes'])
    const { flatItems } = buildOmnibarSections([], 'x', states, [], providers)
    expect(flatItems.find((i) => i.id === 'add')?.providerId).toBe('cal')
  })

  it('navigable order matches: cards then rows', () => {
    const { flatItems } = buildOmnibarSections([], 'x', calendarStates(), [], providers)
    const nav = buildNavigableResults(flatItems, calendarStates(), providers)
    expect(nav.map((i) => i.id)).toEqual(['today', 'big', 'add', 'save'])
  })

  it('does not dedupe distinct execute items that share id and channel', () => {
    const states: Record<string, ProviderState> = {
      qs: {
        loading: false,
        type: 'list',
        name: 'QS',
        items: [
          { id: 'qs', title: 'Wi-Fi', execute: { channel: 'qs:apply', payload: { id: 'wifi' } } },
          { id: 'qs', title: 'BT', execute: { channel: 'qs:apply', payload: { id: 'bt' } } },
        ],
      },
    }
    const { flatItems } = buildOmnibarSections([], 'x', states, [])
    expect(flatItems.map((i) => i.title)).toEqual(['Wi-Fi', 'BT'])
  })
})
