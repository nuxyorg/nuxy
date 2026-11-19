import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { ShellAction } from '@nuxyorg/core'
import type { CatalogEntry, UiGalleryState } from './types.ts'
import {
  CATALOG,
  categoryKey,
  filterCatalog,
  groupCatalog,
  visibleCatalog,
  type CatalogGroup,
} from './utils/catalog.ts'

type ToastType = 'success' | 'error' | 'info' | 'warning'

const EXT_ID = 'com.nuxy.ui-gallery'
const LONG_MENU_SIZE = 30

export class UiGalleryController extends BaseExtensionController<UiGalleryState> {
  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        activeIndex: 0,
        showDeprecated: false,
        radio: 'a',
        checks: { one: true, two: false, three: false },
      },
      onUpdate
    )
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  disconnect(): void {
    this.t.destroy()
  }

  /** Visible entries: deprecated ones only with "Show deprecated", then the query. */
  get filtered(): CatalogEntry[] {
    return filterCatalog(visibleCatalog(CATALOG, this.state.showDeprecated), this.state.query)
  }

  get groups(): CatalogGroup[] {
    return groupCatalog(this.filtered)
  }

  get active(): CatalogEntry | null {
    return this.filtered[this.state.activeIndex] ?? null
  }

  categoryLabel(category: string): string {
    return this.t.t(`category.${categoryKey(category)}`)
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

  private toggleDeprecated(): void {
    const activeId = this.active?.id
    this.store.setState({ showDeprecated: !this.state.showDeprecated })
    const kept = this.filtered.findIndex((e) => e.id === activeId)
    this.store.setState({ activeIndex: Math.max(0, kept) })
    this.refresh()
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
    this.setActiveIndex(this.filtered.findIndex((e) => e.category === category))
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    return [
      {
        key: 'ArrowUp',
        label: t('actions.navigate'),
        hint: '↑↓',
        allowRepeat: true,
        handler: () => this.move(-1),
      },
      { key: 'ArrowDown', label: '', allowRepeat: true, handler: () => this.move(1) },
      {
        key: 'Enter',
        label: t('actions.toast'),
        hint: '↵',
        handler: () =>
          this.active && this.toast(t('actions.selected', { label: this.active.label }), 'info'),
      },
      {
        id: 'ui-gallery-show-deprecated',
        label: t('menu.showDeprecated'),
        section: 'view',
        checked: this.state.showDeprecated,
        showInMenu: true,
        handler: () => this.toggleDeprecated(),
      },
      ...this.menuActions(),
    ]
  }

  /** Ctrl+K palette test menu: sections, checks, a long list and deep nesting. */
  private menuActions(): ShellAction[] {
    const t = this.t.t
    const { radio, checks } = this.state
    const radioItem = (id: 'a' | 'b' | 'c', labelKey: string): ShellAction => ({
      id: `ui-gallery-radio-${id}`,
      label: t(labelKey),
      checked: radio === id,
      showInMenu: true,
      handler: () => this.store.setState({ radio: id }),
    })
    const checkItem = (id: string, labelKey: string): ShellAction => ({
      id: `ui-gallery-check-${id}`,
      label: t(labelKey),
      checked: Boolean(checks[id]),
      showInMenu: true,
      handler: () => this.store.setState({ checks: { ...checks, [id]: !checks[id] } }),
    })
    const toastItem = (
      type: ToastType,
      labelKey: string,
      id = `ui-gallery-toast-${type}`
    ): ShellAction => ({
      id,
      label: t(labelKey),
      section: 'toasts',
      showInMenu: true,
      handler: () => this.toast(t(labelKey), type),
    })

    return [
      toastItem('success', 'menu.toastSuccess'),
      toastItem('error', 'menu.toastError'),
      toastItem('info', 'menu.toastInfo'),
      toastItem('warning', 'menu.toastWarning'),
      {
        id: 'ui-gallery-jump',
        label: t('menu.jump'),
        section: 'navigate',
        showInMenu: true,
        children: this.groups.map(({ category }) => ({
          id: `ui-gallery-jump-${categoryKey(category)}`,
          label: this.categoryLabel(category),
          showInMenu: true,
          handler: () => this.jumpToCategory(category),
        })),
      },
      {
        id: 'ui-gallery-nested',
        label: t('menu.nested'),
        section: 'menus',
        showInMenu: true,
        children: [
          {
            id: 'ui-gallery-nested-radio',
            label: t('menu.level2Radio'),
            showInMenu: true,
            children: [
              radioItem('a', 'menu.optionA'),
              radioItem('b', 'menu.optionB'),
              radioItem('c', 'menu.optionC'),
            ],
          },
          {
            id: 'ui-gallery-nested-deep',
            label: t('menu.level2Deeper'),
            showInMenu: true,
            children: [
              {
                id: 'ui-gallery-nested-l3',
                label: t('menu.level3'),
                showInMenu: true,
                children: [
                  {
                    id: 'ui-gallery-nested-l4',
                    label: t('menu.level4'),
                    showInMenu: true,
                    children: [
                      checkItem('one', 'menu.checkOne'),
                      checkItem('two', 'menu.checkTwo'),
                      checkItem('three', 'menu.checkThree'),
                    ],
                  },
                  checkItem('l3', 'menu.level3Check'),
                ],
              },
              toastItem('info', 'menu.level2Toast', 'ui-gallery-nested-toast'),
            ],
          },
        ],
      },
      {
        id: 'ui-gallery-long',
        label: t('menu.long'),
        section: 'menus',
        showInMenu: true,
        children: Array.from({ length: LONG_MENU_SIZE }, (_, i) => ({
          id: `ui-gallery-long-${i + 1}`,
          label: t('menu.item', { n: i + 1 }),
          showInMenu: true,
          handler: () => this.toast(t('menu.item', { n: i + 1 }), 'info'),
        })),
      },
    ]
  }
}
