import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { QueryAttachment } from '@nuxyorg/core'
import type { Provider, ProviderState, Tool } from '../types.ts'
import { makeHost } from './helpers.ts'
import { buildOmnibarSections } from '../utils/list-results.ts'
import { ATTACH_PATH_ITEM_ID } from '../utils/attachments.ts'

const IMAGE: QueryAttachment = {
  kind: 'image',
  path: '/c/' + 'a'.repeat(40) + '.png',
  mime: 'image/png',
  width: 10,
  height: 20,
  size: 100,
  sha1: 'a'.repeat(40),
}

function provider(id: string, extra: Record<string, unknown> = {}): Provider {
  return {
    id,
    manifest: { id, name: id, version: '1', type: 'provider', providerType: 'list', ...extra },
  } as unknown as Provider
}

const vision = provider('com.test.vision', { providerAccepts: ['image'] })
const visionActions = provider('com.test.vision-actions', {
  providerAccepts: ['image'],
  providerGroup: 'actions',
})
const plain = provider('com.test.plain')
const plainActions = provider('com.test.notes', { providerGroup: 'actions' })

const tools: Tool[] = [
  {
    id: 'com.test.tool',
    manifest: { id: 'com.test.tool', name: 'Tool', version: '1', type: 'tool' },
  },
] as unknown as Tool[]

const listState = (id: string, items = [{ id: `${id}:1`, title: 'x' }]): ProviderState => ({
  loading: false,
  items,
  type: 'list',
  name: id,
})

describe('ProviderController with attachments', () => {
  let ProviderController: typeof import('../controllers/provider-controller.ts').ProviderController
  let invoke: ReturnType<typeof vi.fn>
  let attachments: QueryAttachment[]

  beforeEach(async () => {
    vi.resetModules()
    vi.useFakeTimers()
    invoke = vi.fn().mockResolvedValue({ success: true, data: { items: [] } })
    attachments = []
    Object.defineProperty(globalThis, 'window', {
      value: { core: { ipc: { invoke } } },
      writable: true,
      configurable: true,
    })
    ;({ ProviderController } = await import('../controllers/provider-controller.ts'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function make() {
    const ctrl = new ProviderController(makeHost())
    ctrl.setAttachmentsGetter(() => ({ attachments }))
    ctrl.setProviders([plain, vision, plainActions, visionActions])
    return ctrl
  }

  it('keeps action-provider results when the debounced list sync finds no accepting list provider', async () => {
    attachments = [IMAGE]
    invoke.mockImplementation(async (id: string) =>
      id === 'com.test.vision-actions'
        ? { success: true, data: { items: [{ id: 'save', title: 'Save image' }] } }
        : { success: true, data: { items: [] } }
    )
    const ctrl = new ProviderController(makeHost())
    ctrl.setAttachmentsGetter(() => ({ attachments }))
    // Only action providers accept the image (like image-actions + Ollama).
    ctrl.setProviders([plain, plainActions, visionActions])
    ctrl.syncActions('save it', null, tools, [])
    await vi.runAllTimersAsync()
    expect(ctrl.providerStates['com.test.vision-actions']?.items).toHaveLength(1)

    // The shell's 200 ms debounced list sync (skipActionProviders) must not wipe them.
    ctrl.sync('save it', null, tools, [], {}, { skipActionProviders: true })
    await vi.runAllTimersAsync()
    expect(ctrl.providerStates['com.test.vision-actions']?.items).toHaveLength(1)
  })

  it('without attachments sends { text } only, to every provider', async () => {
    const ctrl = make()
    ctrl.sync('hello', null, tools, [])
    vi.runAllTimers()
    expect(invoke).toHaveBeenCalledWith('com.test.plain', 'eval', { text: 'hello' })
    expect(invoke).toHaveBeenCalledWith('com.test.vision', 'eval', { text: 'hello' })
  })

  it('with an attachment evaluates only accepting providers with { text, attachments }', () => {
    attachments = [IMAGE]
    const ctrl = make()
    ctrl.sync('describe', null, tools, [])
    vi.runAllTimers()
    const called = invoke.mock.calls.map((c) => c[0])
    expect(called.sort()).toEqual(['com.test.vision', 'com.test.vision-actions'])
    expect(invoke).toHaveBeenCalledWith('com.test.vision', 'eval', {
      text: 'describe',
      attachments: [IMAGE],
    })
  })

  it('evaluates accepting providers even when the text is empty', () => {
    attachments = [IMAGE]
    const ctrl = make()
    ctrl.sync('', null, tools, [])
    vi.runAllTimers()
    expect(invoke).toHaveBeenCalledWith('com.test.vision', 'eval', {
      text: '',
      attachments: [IMAGE],
    })
  })

  it('does not evaluate anything while a tool is active', () => {
    attachments = [IMAGE]
    const ctrl = make()
    ctrl.sync('', 'com.test.tool', tools, [])
    vi.runAllTimers()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('syncActions only evaluates accepting action providers', () => {
    attachments = [IMAGE]
    const ctrl = make()
    ctrl.syncActions('', null, tools, [])
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(['com.test.vision-actions'])
  })

  it('debounced list sync (skipActionProviders) drops stale non-accepting states', async () => {
    const ctrl = make()
    ctrl.sync('hello', null, tools, [])
    vi.runAllTimers()
    await vi.runAllTimersAsync()
    expect(Object.keys(ctrl.providerStates)).toContain('com.test.plain')

    attachments = [IMAGE]
    ctrl.sync('hello', null, tools, [], {}, { skipActionProviders: true })
    vi.runAllTimers()
    expect(Object.keys(ctrl.providerStates)).not.toContain('com.test.plain')
    expect(Object.keys(ctrl.providerStates)).not.toContain('com.test.notes')
  })

  it('clears every state when no provider accepts the attachment', async () => {
    const ctrl = new ProviderController(makeHost())
    ctrl.setAttachmentsGetter(() => ({ attachments }))
    ctrl.setProviders([plain])
    ctrl.sync('hello', null, tools, [])
    await vi.runAllTimersAsync()
    expect(ctrl.providerStates['com.test.plain']).toBeDefined()

    attachments = [IMAGE]
    invoke.mockClear()
    ctrl.sync('hello', null, tools, [])
    vi.runAllTimers()
    expect(invoke).not.toHaveBeenCalled()
    expect(ctrl.providerStates).toEqual({})
  })
})

describe('buildOmnibarSections with attachments', () => {
  const providers = [plain, vision, visionActions]

  it('hides tools and home sections and shows accepting providers (groups too)', () => {
    const { sections } = buildOmnibarSections(
      tools,
      '',
      {
        'com.test.plain': listState('com.test.plain'),
        'com.test.vision': listState('com.test.vision'),
        'com.test.vision-actions': listState('com.test.vision-actions'),
      },
      [],
      providers,
      {},
      { pinned: [], hidden: [], showHidden: false, expanded: new Set(), glance: [] } as never,
      { attachments: [IMAGE] }
    )
    expect(sections.map((s) => s.id)).toEqual(['com.test.vision', 'actions'])
  })

  it('offers "Use as attachment" first for a typed image path', () => {
    const { sections, flatItems } = buildOmnibarSections(
      tools,
      '~/Pictures/cat.png',
      {},
      [],
      providers,
      {},
      undefined,
      { attachments: [], useAsAttachmentLabel: 'Use as attachment' }
    )
    expect(sections[0].id).toBe('attach')
    expect(flatItems[0]).toMatchObject({
      id: ATTACH_PATH_ITEM_ID,
      kind: 'attach',
      title: 'Use as attachment',
      subtitle: '~/Pictures/cat.png',
      value: '~/Pictures/cat.png',
    })
  })

  it('does not offer it for non-image text', () => {
    const { sections } = buildOmnibarSections(tools, 'tool', {}, [], providers, {}, undefined, {
      attachments: [],
    })
    expect(sections.map((s) => s.id)).not.toContain('attach')
  })
})
