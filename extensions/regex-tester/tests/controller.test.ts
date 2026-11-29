import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { RegexTesterController, DEBOUNCE_MS } from '../controller.ts'
import type { WorkerFactory, WorkerLike } from '../utils/matcher.ts'
import { DEFAULT_SETTINGS } from '../utils/settings.ts'
import { LIBRARY } from '../utils/library.ts'
import type { RunOutcome } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

let calls: Array<{ channel: string; payload: unknown }>
let c: RegexTesterController
let clipboardWrite: ReturnType<typeof vi.fn>
let omnibar: ReturnType<typeof vi.fn>
let clipboardText: string
let flavourReply: RunOutcome
let recents: string[]

const settle = () => vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
const all = (): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (id: string) => {
  const a = all().find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const active = (id: string) => action(id).activeOn?.() ?? true
const press = async (id: string, which: 'negative' | 'positive' | null = null) => {
  const actions = all().filter((x) => x.id === id || x.id?.startsWith(`${id}`))
  const a = which ? actions[which === 'negative' ? 0 : 1] : actions[0]
  expect(a.activeOn?.() ?? true).toBe(true)
  a.handler?.()
  await settle()
}
/** The omnibar echoes what the tool set into it, as the shell does. */
const type = async (q: string) => {
  c.setQuery(q)
  await settle()
}
const echoOmnibar = async () => {
  const last = omnibar.mock.calls.at(-1)?.[0] as { value: string }
  c.setQuery(last.value)
  await settle()
}
const lastOmnibar = () => (omnibar.mock.calls.at(-1)?.[0] as { value: string }).value

function make(factory: WorkerFactory | null = null) {
  c = new RegexTesterController(() => {}, { workerFactory: factory })
  c.connect()
}

describe('RegexTesterController', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    clipboardText = 'a1 b22\nc333'
    recents = []
    flavourReply = { status: 'ok', result: { matches: [], truncated: false, replaced: null } }
    clipboardWrite = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true,
    })
    omnibar = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    omnibar.mockClear()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'settings') return { success: true, data: DEFAULT_SETTINGS }
      if (channel === 'clipboardText') return { success: true, data: clipboardText }
      if (channel === 'recents') return { success: true, data: recents }
      if (channel === 'runFlavour') return { success: true, data: flavourReply }
      return { success: true, data: null }
    })
    make()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('starts with the clipboard as the test text; loads settings and recents', () => {
    expect(c.state.text).toBe('a1 b22\nc333')
    expect(calls.map((x) => x.channel).sort()).toEqual(['clipboardText', 'recents', 'settings'])
  })

  it('matches after typing pauses, with line:col rows', async () => {
    c.setQuery('\\d')
    c.setQuery('\\d+')
    expect(c.outcome).toBeNull()
    await settle()
    expect(c.matchRows.map((r) => [r.text, r.position])).toEqual([
      ['1', '1:2'],
      ['22', '1:5'],
      ['333', '2:2'],
    ])
  })

  it('the text panel highlights the matches', async () => {
    await type('\\d+')
    const lines = c.highlight
    expect(lines).toHaveLength(2)
    expect(lines[0].pieces.filter((p) => p.match !== null).map((p) => p.text)).toEqual(['1', '22'])
  })

  it('a query error is shown and nothing runs', async () => {
    await type('/a/q')
    expect(c.queryError).toBe('Unknown flag “q”')
    expect(c.outcome).toBeNull()
  })

  it('a JS syntax error is shown', async () => {
    await type('(')
    expect(c.outcome).toMatchObject({ status: 'error' })
  })

  it('Tab cycles Matches → Explain → Replace → Code', async () => {
    await type('\\d+')
    expect(c.state.panel).toBe('matches')
    for (const p of ['explain', 'replace', 'code', 'matches']) {
      await press('regex-panel')
      expect(c.state.panel).toBe(p)
    }
  })

  it('↑↓ move through matches; Enter copies the selected match', async () => {
    await type('\\d+')
    expect(c.state.selected).toBe(-1) // list focus rule: typing selects nothing
    await press('regex-primary') // from the omnibar: the first match
    expect(clipboardWrite).toHaveBeenLastCalledWith('1')
    await press('regex-navigate', 'positive')
    expect(c.state.selected).toBe(0)
    expect(omnibar).toHaveBeenLastCalledWith('hide')
    await press('regex-navigate', 'positive')
    expect(c.state.selected).toBe(1)
    await press('regex-primary')
    expect(clipboardWrite).toHaveBeenCalledWith('22')
    await press('regex-navigate', 'negative')
    await press('regex-navigate', 'negative')
    expect(c.state.selected).toBe(-1)
    expect(omnibar).toHaveBeenLastCalledWith('show')
  })

  it('Example 2: the replacement preview, Enter in Replace copies the converted text', async () => {
    clipboardText = 'on 24.11.2026 and 01.02.2027'
    await type('/(\\d{2})\\.(\\d{2})\\.(\\d{4})/g → $3-$2-$1')
    await press('regex-paste-text')
    expect(c.replaced?.text).toBe('on 2026-11-24 and 2027-02-01')
    c.setPanel('replace')
    await press('regex-primary')
    expect(clipboardWrite).toHaveBeenCalledWith('on 2026-11-24 and 2027-02-01')
  })

  it('Enter in Code copies the snippet; ←→ change the language', async () => {
    await type('/(?<year>\\d{4})-(?<month>\\d{2})/g')
    c.setPanel('code')
    expect(c.state.codeLanguage).toBe('js')
    await press('regex-language', 'positive')
    await press('regex-language', 'positive')
    expect(c.state.codeLanguage).toBe('py')
    expect(c.code).toContain('re.compile(r"(?P<year>\\d{4})-(?P<month>\\d{2})")')
    await press('regex-primary')
    expect(clipboardWrite).toHaveBeenCalledWith(c.code)
  })

  it('⇧Enter copies the pattern literal and keeps it as a recent', async () => {
    await type('a/b')
    await press('regex-copy-pattern')
    expect(clipboardWrite).toHaveBeenCalledWith('/a\\/b/gm')
    expect(calls.find((x) => x.channel === 'addRecent')?.payload).toEqual({ query: 'a/b' })
  })

  it('Ctrl+V replaces the test text, only while a pattern is typed (else native paste)', async () => {
    expect(active('regex-paste-text')).toBe(false)
    await type('x')
    clipboardText = 'new text'
    await press('regex-paste-text')
    expect(c.state.text).toBe('new text')
  })

  it('Ctrl+E swaps the omnibar to the test text and back, with a mode indicator', async () => {
    await type('\\d+')
    await press('regex-edit-text')
    expect(c.state.editing).toBe(true)
    expect(lastOmnibar()).toBe('a1 b22⏎c333')
    await echoOmnibar()
    // Editing the text changes the text, not the pattern.
    await type('a1 b22⏎c333⏎d4')
    expect(c.state.text).toBe('a1 b22\nc333\nd4')
    expect(c.matchRows.map((r) => r.text)).toEqual(['1', '22', '333', '4'])
    expect(active('regex-paste-text')).toBe(false)
    await press('regex-edit-text')
    expect(c.state.editing).toBe(false)
    expect(lastOmnibar()).toBe('\\d+')
    await echoOmnibar()
    expect(c.parsed.source).toBe('\\d+')
  })

  it('Ctrl+F cycles the flavour through the omnibar prefix', async () => {
    await type('/a/g')
    await press('regex-flavour')
    expect(lastOmnibar()).toBe('pcre: /a/g')
    await echoOmnibar()
    expect(c.parsed.flavour).toBe('pcre')
  })

  it('other flavours run in the backend; a missing engine says "required: X"', async () => {
    flavourReply = { status: 'missing', missing: [{ program: 'python3', pkg: 'python' }] }
    await type('py: (?P<y>\\d)')
    expect(calls.find((x) => x.channel === 'runFlavour')?.payload).toEqual({
      flavour: 'py',
      source: '(?P<y>\\d)',
      flags: 'gm',
      text: 'a1 b22\nc333',
      replacement: null,
    })
    expect(c.status).toBe('Required: python3 (python)')
  })

  it('the static check warns before running and offers the fix', async () => {
    await type('^(\\w+\\s?)*$')
    expect(c.redos?.risky).toBe(true)
    expect(c.redos?.fix).toBe('^(?:\\w+\\s)*\\w*$')
  })

  it('flavour notes in the explanation', async () => {
    await type('pcre: a++b')
    expect(c.notes.map((n) => n.id)).toEqual(['possessive'])
  })

  it('Ctrl+L opens the library; Enter puts the entry in the omnibar and its samples in the text', async () => {
    await type('old')
    await press('regex-library')
    expect(c.state.library).toBe(true)
    expect(lastOmnibar()).toBe('')
    await echoOmnibar()
    await type('uuid')
    expect(c.libraryRows[0].entry?.id).toBe('uuid')
    await press('regex-primary')
    const uuid = LIBRARY.find((e) => e.id === 'uuid')!
    expect(c.state.library).toBe(false)
    expect(lastOmnibar()).toContain(uuid.source)
    expect(c.state.text).toContain(uuid.matches[0])
  })

  it('Ctrl+L again restores the pattern', async () => {
    await type('old')
    await press('regex-library')
    await echoOmnibar()
    await press('regex-library')
    expect(lastOmnibar()).toBe('old')
  })
})

describe('RegexTesterController with a worker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'settings') return { success: true, data: DEFAULT_SETTINGS }
      if (channel === 'clipboardText') return { success: true, data: 'aaaa' }
      return { success: true, data: [] }
    })
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('a worker that does not answer in time is "too long", and the next keystroke gets a new worker', async () => {
    const workers: WorkerLike[] = []
    let answer = false
    make(() => {
      const w: WorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage: (msg: any) => {
          if (answer)
            queueMicrotask(() =>
              w.onmessage?.({
                data: {
                  id: msg.id,
                  result: { matches: [], truncated: false, replaced: null },
                },
              })
            )
        },
        terminate: vi.fn(),
      }
      workers.push(w)
      return w
    })
    await vi.advanceTimersByTimeAsync(0)
    c.setQuery('(a+)+$')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + DEFAULT_SETTINGS.timeoutMs + 5)
    expect(c.outcome).toEqual({ status: 'timeout' })
    expect(c.status).toBe('Pattern took too long on this text')
    expect(workers[0].terminate).toHaveBeenCalled()
    answer = true
    c.setQuery('a')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 5)
    expect(c.outcome?.status).toBe('ok')
    expect(workers).toHaveLength(2)
  })
})
