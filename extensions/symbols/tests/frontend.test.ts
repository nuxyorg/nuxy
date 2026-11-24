import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string, payload: any) => {
        if (channel === 'getExtensionTranslations') return { success: false }
        if (channel === 'query') {
          const identify = payload.query === '–'
          return {
            success: true,
            data: {
              mode: identify ? 'identify' : 'search',
              filter: null,
              truncated: false,
              categories: [],
              items: [
                {
                  char: '–',
                  base: '–',
                  name: 'en dash',
                  uname: 'EN DASH',
                  codes: [],
                  emoji: false,
                  tone: false,
                  favourite: false,
                  section: identify ? 'identify' : 'result',
                  label: null,
                  entity: 'ndash',
                },
              ],
              identify: identify
                ? [
                    {
                      text: '–',
                      kind: 'char',
                      name: 'en dash',
                      invisible: false,
                      confusable: true,
                      forms: [{ id: 'char', value: '–' }],
                      codepoints: [
                        {
                          cp: 0x2013,
                          hex: 'U+2013',
                          char: '–',
                          name: 'EN DASH',
                          category: 'Pd',
                          block: 'General Punctuation',
                          script: 'Common',
                          invisible: false,
                          label: null,
                          looksLike: { char: '-', hex: 'U+002D', name: 'HYPHEN-MINUS' },
                        },
                      ],
                    },
                  ]
                : [],
            },
          }
        }
        return { success: true, data: null }
      }),
    },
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

import { resolveToolElementTag } from '@nuxyorg/core'
import manifest from '../manifest.json'
import { NuxyToolSymbolsElement } from '../nuxy-tool-symbols.ts'

describe('symbols frontend', () => {
  it('manifest declares the nuxy-tool-symbols element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-symbols'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolSymbolsElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders browse, search, identify and empty results', async () => {
    const el = new NuxyToolSymbolsElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    for (const q of ['dash', '–', '@bogus']) {
      el.query = q
      await new Promise((r) => setTimeout(r, 0))
      expect(el.render()).toBeTruthy()
    }
    el.disconnectedCallback()
  })
})
