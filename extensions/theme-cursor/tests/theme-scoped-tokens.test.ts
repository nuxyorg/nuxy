/**
 * The Cursor-feel design tweaks must only apply when the cursor theme is active.
 * Every tweak reads an optional theme token whose fallback is the pre-tweak value,
 * and only theme-cursor defines those tokens. (control-accent is not one of them:
 * every bundled theme sets it to its own accent, see ui-default token-usage.test.ts.)
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const EXT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string): string => readFileSync(EXT + rel, 'utf8')
const UI = 'ui-default/src/components/'

/** file → declarations it must contain */
const EXPECTED: Record<string, string[]> = {
  'shell/nuxy-shell.ts': [
    'var(--shell-frame, var(--syntax-comment))',
    'padding: var(--shell-frame-width, 1px)',
  ],
  'shell/nuxy-shell.css': [
    'var(--shell-frame, var(--syntax-comment))',
    'padding: var(--shell-frame-width, 1px)',
  ],
  'shell/frontend.ts': [
    'border-radius: max(0px, calc(var(--radius-xl) - var(--shell-frame-width, 1px)))',
    'transform: translateY(var(--footer-text-offset, 0px))',
  ],
  'shell/nuxy-shell-omni-bar.ts': [
    'color: var(--omnibar-icon, var(--syntax-comment))',
    'color: var(--omnibar-accent, var(--syntax-operator))',
    'caret-color: var(--omnibar-accent, var(--syntax-operator))',
    'background: var(--omnibar-selection, Highlight)',
    'color: var(--omnibar-selection-text, HighlightText)',
  ],
  ...Object.fromEntries(
    [
      'List/nuxy-list.ts',
      'Grid/nuxy-grid.ts',
      'ListItem/nuxy-list-item.ts',
      'ListItem/index.css',
      'PriorityList/nuxy-priority-list.ts',
    ].map((f) => [
      UI + f,
      [
        'background-color: var(--highlight-bg, var(--syntax-comment))',
        'border: 1px solid var(--highlight-border, transparent)',
      ],
    ])
  ),
  [UI + 'TwoPanel/nuxy-two-panel.ts']: [
    'border-left: 1px solid var(--panel-divider, var(--border))',
  ],
  ...Object.fromEntries(
    [
      'Switch/nuxy-switch.ts',
      'Switch/index.css',
      'Checkbox/nuxy-checkbox.ts',
      'Checkbox/index.css',
      'RadioGroup/nuxy-radio-group.ts',
      'RadioGroup/index.css',
    ].map((f) => [UI + f, ['var(--control-accent)']])
  ),
  ...Object.fromEntries(
    ['Text/nuxy-text.ts', 'Text/index.css', 'Link/nuxy-link.ts'].map((f) => [
      UI + f,
      ['color: var(--muted-text, var(--text-muted))'],
    ])
  ),
  ...Object.fromEntries(
    ['Breadcrumb/nuxy-breadcrumb.ts', 'Breadcrumb/index.css'].map((f) => [
      UI + f,
      [
        // link ("Home") and separator
        'color: var(--muted-text, var(--text-muted));\n',
      ],
    ])
  ),
  ...Object.fromEntries(
    ['ListItemMeta/nuxy-list-item-meta.ts', 'ListItemMeta/index.css'].map((f) => [
      UI + f,
      ['color: var(--muted-text, var(--text-muted))'],
    ])
  ),
  ...Object.fromEntries(
    ['EmptyState/nuxy-empty-state.ts', 'EmptyState/index.css'].map((f) => [
      UI + f,
      [
        'color: var(--empty-state-text, var(--text-secondary))',
        'color: var(--empty-state-hint, var(--text-muted))',
        'opacity: var(--empty-state-hint-opacity, 0.6)',
      ],
    ])
  ),
  ...Object.fromEntries(
    ['ShortcutHint/nuxy-shortcut-hint.ts', 'ShortcutHint/index.css'].map((f) => [
      UI + f,
      [
        'font-size: var(--shortcut-hint-size, var(--font-xs))',
        'color: var(--shortcut-hint-text, var(--text-muted))',
      ],
    ])
  ),
}

const THEME_TOKENS = [
  'shell-frame',
  'shell-frame-width',
  'omnibar-icon',
  'omnibar-accent',
  'omnibar-selection',
  'omnibar-selection-text',
  'highlight-bg',
  'highlight-border',
  'panel-divider',
  'muted-text',
  'empty-state-text',
  'empty-state-hint',
  'empty-state-hint-opacity',
  'shortcut-hint-text',
  'shortcut-hint-size',
  'footer-text-offset',
]

const themeKeys = (dir: string): string[] => {
  const t = JSON.parse(read(`${dir}/theme.json`))
  return [...Object.keys(t.colors ?? {}), ...Object.keys(t.tokens ?? {})]
}

describe('cursor design tweaks are theme-scoped', () => {
  for (const [file, decls] of Object.entries(EXPECTED)) {
    it(`${file} reads theme tokens with pre-tweak fallbacks`, () => {
      const src = read(file)
      for (const d of decls) expect(src).toContain(d)
      expect(src).not.toMatch(/#(202020|404040)\b|var\(--syntax-orange\)/i)
    })
  }

  it('theme-cursor uses a 2px shell frame', () => {
    expect(JSON.parse(read('theme-cursor/theme.json')).tokens['shell-frame-width']).toBe('2px')
  })

  it('theme-cursor lifts status-bar text by 1px', () => {
    expect(JSON.parse(read('theme-cursor/theme.json')).tokens['footer-text-offset']).toBe('-1px')
  })

  it('the status-bar text offset is not hard-coded in the shell', () => {
    expect(read('shell/frontend.ts')).not.toContain('translateY(-2px)')
  })

  it('theme-cursor defines every scoped token', () => {
    const keys = themeKeys('theme-cursor')
    for (const k of THEME_TOKENS) expect(keys).toContain(k)
  })

  const otherThemes = readdirSync(EXT).filter((d) => d.startsWith('theme-') && d !== 'theme-cursor')
  for (const dir of otherThemes) {
    it(`${dir} does not opt into the cursor tweaks`, () => {
      const keys = themeKeys(dir)
      for (const k of THEME_TOKENS) expect(keys).not.toContain(k)
    })
  }
})
