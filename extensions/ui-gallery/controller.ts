import { createStore, type Store } from '@nuxyorg/extension-sdk'
import type { ShellAction } from '@nuxyorg/core'
import type { CatalogEntry, UiGalleryState } from './types.ts'
import { CATALOG, CATEGORIES, filterCatalog } from './utils/catalog.ts'

type ToastType = 'success' | 'error' | 'info' | 'warning'

const LONG_MENU_SIZE = 30

export class UiGalleryController {
  readonly store: Store<UiGalleryState>

  constructor(private onUpdate: () => void) {
    this.store = createStore<UiGalleryState>({
      query: '',
      activeIndex: 0,
      radio: 'a',
      checks: { one: true, two: false, three: false },
    })
    this.store.subscribe(() => this.onUpdate())
  }

  get state(): UiGalleryState {
    return this.store.getState()
  }

  get filtered(): CatalogEntry[] {
    return filterCatalog(CATALOG, this.state.query)
  }

  get active(): CatalogEntry | null {
    return this.filtered[this.state.activeIndex] ?? null
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query, activeIndex: 0 })
    this.refresh()
  }

  setActiveIndex(index: number): void {
    const max = Math.max(0, this.filtered.length - 1)
    const next = Math.min(Math.max(0, index), max)
    if (next === this.state.activeIndex) return
    this.store.setState({ activeIndex: next })
    this.refresh()
  }

  move(delta: number): void {
    this.setActiveIndex(this.state.activeIndex + delta)
  }

  private refresh(): void {
    window.core?.shell?.refreshShellActions()
  }

  private toast(message: string, type: ToastType): void {
    window.UI?.toast?.(message, { type })
  }

  private jumpToCategory(category: string): void {
    this.store.setState({ query: '' })
    window.core?.shell?.controlOmniBar?.('clear')
    this.setActiveIndex(CATALOG.findIndex((e) => e.category === category))
  }

  getKeyActions(): ShellAction[] {
    return [
      {
        key: 'ArrowUp',
        label: 'Navigate',
        hint: '↑↓',
        allowRepeat: true,
        handler: () => this.move(-1),
      },
      { key: 'ArrowDown', label: '', allowRepeat: true, handler: () => this.move(1) },
      {
        key: 'Enter',
        label: 'Toast',
        hint: '↵',
        handler: () => this.toast(`${this.active?.label ?? 'Nothing'} selected`, 'info'),
      },
      ...this.menuActions(),
    ]
  }

  /** Ctrl+K palette test menu: sections, checks, a long list and deep nesting. */
  private menuActions(): ShellAction[] {
    const { radio, checks } = this.state
    const radioItem = (id: 'a' | 'b' | 'c', label: string): ShellAction => ({
      id: `ui-gallery-radio-${id}`,
      label,
      checked: radio === id,
      showInMenu: true,
      handler: () => this.store.setState({ radio: id }),
    })
    const checkItem = (id: string, label: string): ShellAction => ({
      id: `ui-gallery-check-${id}`,
      label,
      checked: Boolean(checks[id]),
      showInMenu: true,
      handler: () => this.store.setState({ checks: { ...checks, [id]: !checks[id] } }),
    })
    const toastItem = (
      type: ToastType,
      label: string,
      id = `ui-gallery-toast-${type}`
    ): ShellAction => ({
      id,
      label,
      section: 'toasts',
      showInMenu: true,
      handler: () => this.toast(`${label} toast`, type),
    })

    return [
      toastItem('success', 'Success toast'),
      toastItem('error', 'Error toast'),
      toastItem('info', 'Info toast'),
      toastItem('warning', 'Warning toast'),
      {
        id: 'ui-gallery-jump',
        label: 'Jump to category',
        section: 'navigate',
        showInMenu: true,
        children: CATEGORIES.map((category) => ({
          id: `ui-gallery-jump-${category}`,
          label: category,
          showInMenu: true,
          handler: () => this.jumpToCategory(category),
        })),
      },
      {
        id: 'ui-gallery-nested',
        label: 'Nested menu',
        section: 'menus',
        showInMenu: true,
        children: [
          {
            id: 'ui-gallery-nested-radio',
            label: 'Level 2 · Radio',
            showInMenu: true,
            children: [
              radioItem('a', 'Option A'),
              radioItem('b', 'Option B'),
              radioItem('c', 'Option C'),
            ],
          },
          {
            id: 'ui-gallery-nested-deep',
            label: 'Level 2 · Deeper',
            showInMenu: true,
            children: [
              {
                id: 'ui-gallery-nested-l3',
                label: 'Level 3',
                showInMenu: true,
                children: [
                  {
                    id: 'ui-gallery-nested-l4',
                    label: 'Level 4',
                    showInMenu: true,
                    children: [
                      checkItem('one', 'Check one'),
                      checkItem('two', 'Check two'),
                      checkItem('three', 'Check three'),
                    ],
                  },
                  checkItem('l3', 'Level 3 check'),
                ],
              },
              toastItem('info', 'Level 2 toast', 'ui-gallery-nested-toast'),
            ],
          },
        ],
      },
      {
        id: 'ui-gallery-long',
        label: 'Long submenu',
        section: 'menus',
        showInMenu: true,
        children: Array.from({ length: LONG_MENU_SIZE }, (_, i) => ({
          id: `ui-gallery-long-${i + 1}`,
          label: `Item ${i + 1}`,
          showInMenu: true,
          handler: () => this.toast(`Item ${i + 1}`, 'info'),
        })),
      },
    ]
  }
}
