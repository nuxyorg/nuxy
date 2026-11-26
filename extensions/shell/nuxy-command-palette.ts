import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  state,
  query,
  ref,
  type TemplateResult,
  type ShellAction,
} from '@nuxyorg/core'
import { trapTabKey } from '@nuxyorg/extension-sdk'
import type { Position } from './types.ts'
import {
  filterCommandPaletteSections,
  flattenCommandPaletteSections,
} from './utils/command-palette-sections.ts'
import { formatShortcut } from './utils/shortcut-display.ts'
import { computeCommandPaletteRect } from './utils/command-palette-rect.ts'

const MAX_DEPTH = 10
/** Breadcrumb labels kept before the rest collapse to `…`. */
const BREADCRUMB_KEEP = 2

/** `[a, b, c, d]` → `['…', c, d]`: the last levels stay whole instead of being cut mid-word. */
function collapseBreadcrumb(labels: string[]): string[] {
  return labels.length > BREADCRUMB_KEEP ? ['…', ...labels.slice(-BREADCRUMB_KEEP)] : labels
}

function getZoom(): number {
  const z = document.documentElement.style.zoom
  if (!z) return 1
  if (z.endsWith('%')) return parseFloat(z) / 100
  return parseFloat(z) || 1
}

@customElement('nuxy-command-palette')
export class NuxyCommandPaletteElement extends LitElement {
  static styles = css`
    .nuxy-command-palette-backdrop {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: flex-end;
      justify-content: flex-end;
      padding: 32px;
      background-color: transparent;
      z-index: var(--z-modal);
    }

    .nuxy-command-palette {
      position: relative;
      box-sizing: border-box;
      width: 100%;
      max-width: 350px;
      animation: slide-up var(--motion-duration-normal) var(--motion-ease-out);
    }

    .nuxy-command-palette__panel {
      position: relative;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
      max-height: var(--nuxy-command-palette-max-height, none);
      background-color: var(--bg-base);
      border: 1px solid var(--syntax-comment);
      border-radius: var(--radius-xl);
      box-shadow: 0 20px 40px -10px var(--shadow-dark, rgba(0, 0, 0, 0.5));
      overflow: hidden;
    }

    /* A submenu is its own panel laid over its parent, shifted right per depth so
       the parent stays visible on the left. Anchored to the same bottom edge. */
    .nuxy-command-palette__panel + .nuxy-command-palette__panel {
      position: absolute;
      bottom: 0;
      right: 0;
      left: calc(var(--nuxy-command-palette-depth, 0) * var(--nuxy-command-palette-indent, 24px));
      /* Runs once when the submenu panel is inserted; becoming a parent later
         (class change) does not restart it. */
      animation: submenu-in var(--motion-duration-normal) var(--motion-ease-out);
    }

    @keyframes submenu-in {
      from {
        opacity: 0;
        transform: translateX(calc(-12px * var(--motion-distance)));
      }
      to {
        opacity: 1;
        transform: translateX(0);
      }
    }

    @keyframes dim-in {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }

    :host-context(:root[data-animations='off']) .nuxy-command-palette,
    :host-context(:root[data-animations='off']) .nuxy-command-palette__panel,
    :host-context(:root[data-animations='off']) .nuxy-command-palette__panel--behind::after {
      animation: none !important;
    }

    .nuxy-command-palette__panel--behind {
      cursor: pointer;
    }

    .nuxy-command-palette__panel--behind::after {
      content: '';
      position: absolute;
      inset: 0;
      background-color: color-mix(in srgb, var(--bg-base) 55%, transparent);
      pointer-events: none;
      animation: dim-in var(--motion-duration-normal) var(--motion-ease-out);
    }

    @keyframes slide-up {
      from {
        opacity: 0;
        transform: translateY(calc(10px * var(--motion-distance)));
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .nuxy-command-palette__input-wrapper {
      padding: 12px 16px;
      border-bottom: 1px solid var(--syntax-comment);
    }

    .nuxy-command-palette__input {
      width: 100%;
      background: transparent;
      border: none;
      outline: none;
      color: var(--syntax-variable);
      font-size: var(--font-lg);
    }

    .nuxy-command-palette__input::placeholder {
      color: var(--text-muted, var(--syntax-keyword));
    }

    .nuxy-command-palette__breadcrumb,
    .nuxy-command-palette__input-wrapper {
      flex-shrink: 0;
    }

    .nuxy-command-palette__list {
      flex: 1 1 auto;
      min-height: 0;
      max-height: var(--nuxy-command-palette-list-max-height, 300px);
      overflow-y: auto;
      padding: 0;
    }

    .nuxy-command-palette__empty {
      padding: 12px 16px;
      color: var(--text-muted, var(--syntax-keyword));
    }

    .nuxy-command-palette__divider {
      border: none;
      margin: 4px 0 4px;
      height: 1px;
      background: var(--syntax-comment);
    }

    .nuxy-command-palette__submenu-arrow {
      color: var(--text-muted, var(--syntax-keyword));
    }

    .nuxy-command-palette__check {
      color: var(--control-accent);
    }

    .nuxy-command-palette__breadcrumb-path {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .nuxy-command-palette__breadcrumb-sep {
      color: var(--text-muted, var(--syntax-keyword));
    }

    nuxy-list-item[active] .nuxy-command-palette__submenu-arrow {
      color: var(--control-accent);
    }

    .nuxy-command-palette__breadcrumb {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--syntax-comment);
      background-color: color-mix(in srgb, var(--syntax-comment) 20%, transparent);
    }

    .nuxy-command-palette__back {
      background: none;
      border: none;
      color: var(--text-secondary, var(--syntax-variable));
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2px 4px;
      border-radius: var(--radius-sm);
      transition:
        color var(--motion-duration-fast) var(--motion-ease-standard),
        background-color var(--motion-duration-fast) var(--motion-ease-standard);
    }

    .nuxy-command-palette__back:hover {
      color: var(--syntax-variable);
      background-color: color-mix(in srgb, var(--syntax-comment) 40%, transparent);
    }

    .nuxy-command-palette__breadcrumb-path {
      font-size: var(--font-sm);
      color: var(--text-secondary, var(--syntax-variable));
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `

  @state()
  declare private _query: string
  @state()
  declare private _selectedIndex: number
  @state()
  declare private _menuStack: ShellAction[][]
  @state()
  declare private _pathLabels: string[]

  /** Selected index / filter query of each parent level, restored on the way back. */
  private _selectedIndexStack: number[] = []
  private _queryStack: string[] = []

  private _actions: ShellAction[] = []
  private _container: HTMLElement | null = null
  private _footer: HTMLElement | null = null
  private _position: Position = { x: 0, y: 0 }
  private _translate: (key: string) => string = (k) => k
  private _onClose: (() => void) | null = null

  private _panelEl: HTMLDivElement | null = null
  private _keyHandler: ((e: KeyboardEvent) => void) | null = null

  get nativeInput(): HTMLInputElement | null {
    return this._inputEl
  }

  /** The input of the top (interactive) panel. */
  @query('.nuxy-command-palette__panel--top .nuxy-command-palette__input')
  declare private _inputEl: HTMLInputElement | null

  connectedCallback(): void {
    super.connectedCallback()
    this._resetStack()
    this._keyHandler = (e) => this._onKeyDown(e)
    window.addEventListener('keydown', this._keyHandler)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this._keyHandler) window.removeEventListener('keydown', this._keyHandler)
    this._keyHandler = null
  }

  protected firstUpdated(): void {
    this._focusInput()
  }

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has('_selectedIndex')) {
      // active-index on nuxy-list handles scroll
    }
    if (changed.has('_menuStack') || changed.has('_actions')) {
      this._focusInput()
    }
    this._updatePosition()
  }

  private _focusInput(): void {
    requestAnimationFrame(() => this._inputEl?.focus())
  }

  private _actionTreeKey(actions: ShellAction[]): string {
    return actions
      .map((a) => `${a.id}${a.children?.length ? `[${this._actionTreeKey(a.children)}]` : ''}`)
      .join(',')
  }

  set actions(value: ShellAction[]) {
    const prevKey = this._actionTreeKey(this._actions)
    const nextKey = this._actionTreeKey(value)
    this._actions = value
    if (!this.isConnected) return
    if (prevKey !== nextKey) {
      this._resetStack()
    } else {
      this._menuStack = [value, ...this._menuStack.slice(1)]
    }
    this.requestUpdate()
  }

  set containerEl(el: HTMLElement | null) {
    this._container = el
    if (this.isConnected) this._updatePosition()
  }

  /** The shell status bar; the palette is placed above it. */
  set footerEl(el: HTMLElement | null) {
    this._footer = el
    if (this.isConnected) this._updatePosition()
  }

  set position(value: Position) {
    this._position = value
    if (this.isConnected) this._updatePosition()
  }

  set translateFn(fn: (key: string) => string) {
    this._translate = fn
    if (this.isConnected) this.requestUpdate()
  }

  set onClose(fn: (() => void) | null) {
    this._onClose = fn
  }

  private _resetStack(): void {
    this._menuStack = [this._actions]
    this._pathLabels = []
    this._selectedIndexStack = []
    this._queryStack = []
    this._query = ''
    this._selectedIndex = 0
  }

  private _currentLevel(): ShellAction[] {
    return this._menuStack[this._menuStack.length - 1] ?? []
  }

  private _filteredActions(): ShellAction[] {
    return flattenCommandPaletteSections(this._filteredSections())
  }

  private _filteredSections() {
    return filterCommandPaletteSections(this._currentLevel(), this._query)
  }

  private _goBack(): void {
    if (this._menuStack.length > 1) this._popTo(this._menuStack.length - 2)
    else this._close()
  }

  /** Closes every submenu above `depth`, restoring that level's selection and filter. */
  private _popTo(depth: number): void {
    if (depth < 0 || depth >= this._menuStack.length - 1) return
    this._menuStack = this._menuStack.slice(0, depth + 1)
    this._pathLabels = this._pathLabels.slice(0, depth)
    this._query = this._queryStack[depth] ?? ''
    this._selectedIndex = this._selectedIndexStack[depth] ?? 0
    this._queryStack = this._queryStack.slice(0, depth)
    this._selectedIndexStack = this._selectedIndexStack.slice(0, depth)
  }

  private _openSubmenu(action: ShellAction): void {
    if (!action.children || this._menuStack.length >= MAX_DEPTH) return
    this._selectedIndexStack = [...this._selectedIndexStack, this._selectedIndex]
    this._queryStack = [...this._queryStack, this._query]
    this._menuStack = [...this._menuStack, action.children]
    this._pathLabels = [...this._pathLabels, action.label]
    this._query = ''
    this._selectedIndex = 0
  }

  private _executeAction(action: ShellAction): void {
    if (action.children) {
      this._openSubmenu(action)
    } else {
      action.handler?.()
      this._close()
    }
  }

  private _close(): void {
    this._onClose?.()
  }

  private _updatePosition(): void {
    if (!this._panelEl || !this._container) return

    const zoom = getZoom()
    const cssWindowHeight = window.innerHeight / zoom
    const { left, bottom, width, maxHeight } = computeCommandPaletteRect({
      x: this._position.x,
      y: this._position.y,
      winWidth: this._container.offsetWidth,
      winHeight: this._container.offsetHeight,
      viewportHeight: cssWindowHeight,
      footerHeight: this._footer?.offsetHeight ?? 0,
    })

    this._panelEl.style.position = 'absolute'
    this._panelEl.style.bottom = `${bottom}px`
    this._panelEl.style.left = `${left}px`
    this._panelEl.style.width = `${width}px`
    this._panelEl.style.setProperty('--nuxy-command-palette-max-height', `${maxHeight}px`)
    this._panelEl.style.margin = '0'
  }

  private _onKeyDown(e: KeyboardEvent): void {
    if (this._panelEl) trapTabKey(this._panelEl, e)
    if (e.defaultPrevented) return

    const filtered = this._filteredActions()

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      this._goBack()
    } else if (e.key === 'ArrowLeft' && this._query === '' && this._menuStack.length > 1) {
      e.preventDefault()
      this._goBack()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      this._selectedIndex = Math.min(this._selectedIndex + 1, Math.max(0, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      this._selectedIndex = Math.max(this._selectedIndex - 1, 0)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const action = filtered[this._selectedIndex]
      if (action) this._executeAction(action)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      const action = filtered[this._selectedIndex]
      if (action?.children) this._openSubmenu(action)
    }
  }

  private _onInputInput(e: Event): void {
    this._query = (e.target as HTMLInputElement).value
    this._selectedIndex = 0
  }

  private _renderList(depth: number, query: string, selectedIndex: number): TemplateResult {
    const sections = filterCommandPaletteSections(this._menuStack[depth] ?? [], query)
    const filtered = flattenCommandPaletteSections(sections)
    const isTop = depth === this._menuStack.length - 1

    if (filtered.length === 0) {
      return html`
        <div class="nuxy-command-palette__empty">
          ${this._translate('commandPalette.noActions')}
        </div>
      `
    }

    let actionIndex = 0

    return html`
      <nuxy-list active-index=${selectedIndex}>
        ${sections.flatMap((section, sectionIdx) => {
          const nodes: TemplateResult[] = []
          if (sectionIdx > 0) {
            nodes.push(html`<hr class="nuxy-command-palette__divider" role="separator" />`)
          }
          for (const action of section.actions) {
            const idx = actionIndex++
            nodes.push(html`
              <nuxy-list-item
                ?active=${idx === selectedIndex}
                @click=${() => {
                  if (isTop) this._executeAction(action)
                }}
              >
                <nuxy-list-item-body>
                  <nuxy-list-item-text>${action.label}</nuxy-list-item-text>
                </nuxy-list-item-body>
                <nuxy-list-item-actions>
                  ${action.checked
                    ? html`<nuxy-icon
                        class="nuxy-command-palette__check"
                        name="check"
                        size="16"
                        opacity="1"
                      ></nuxy-icon>`
                    : nothing}
                  ${action.children
                    ? html`<nuxy-icon
                        class="nuxy-command-palette__submenu-arrow"
                        name="chevron-right"
                        size="16"
                        opacity="1"
                      ></nuxy-icon>`
                    : (formatShortcut(action) ?? []).map(
                        (k) => html`<nuxy-kbd .keys=${k}></nuxy-kbd>`
                      )}
                </nuxy-list-item-actions>
              </nuxy-list-item>
            `)
          }
          return nodes
        })}
      </nuxy-list>
    `
  }

  /**
   * One panel per menu level. Parents stay rendered (same elements, frozen selection)
   * underneath, so opening or leaving a submenu never slides a highlight around.
   */
  private _renderPanel(depth: number): TemplateResult {
    const isTop = depth === this._menuStack.length - 1
    const query = isTop ? this._query : (this._queryStack[depth] ?? '')
    const selectedIndex = isTop ? this._selectedIndex : (this._selectedIndexStack[depth] ?? 0)
    const labels = this._pathLabels.slice(0, depth)
    const tabindex = isTop ? '0' : '-1'

    return html`
      <div
        class="nuxy-command-palette__panel ${isTop
          ? 'nuxy-command-palette__panel--top'
          : 'nuxy-command-palette__panel--behind'}"
        style="--nuxy-command-palette-depth: ${depth}"
        aria-hidden=${isTop ? 'false' : 'true'}
        ?inert=${!isTop}
        @click=${() => this._popTo(depth)}
      >
        ${labels.length
          ? html`<div class="nuxy-command-palette__breadcrumb">
              <button
                type="button"
                class="nuxy-command-palette__back"
                tabindex=${tabindex}
                aria-label=${this._translate('commandPalette.back')}
                @click=${(e: MouseEvent) => {
                  e.stopPropagation()
                  this._popTo(depth - 1)
                }}
              >
                <nuxy-icon name="arrow-left" size="16"></nuxy-icon>
              </button>
              <span class="nuxy-command-palette__breadcrumb-path" title=${labels.join(' › ')}
                >${collapseBreadcrumb(labels).map(
                  (label, i) =>
                    html`${i > 0
                        ? html`<nuxy-icon
                            class="nuxy-command-palette__breadcrumb-sep"
                            name="chevron-right"
                            size="12"
                          ></nuxy-icon>`
                        : nothing}<span>${label}</span>`
                )}</span
              >
            </div>`
          : nothing}
        <div class="nuxy-command-palette__input-wrapper">
          <input
            class="nuxy-command-palette__input"
            spellcheck="false"
            tabindex=${tabindex}
            ?readonly=${!isTop}
            placeholder=${this._translate('commandPalette.searchPlaceholder')}
            .value=${query}
            @input=${this._onInputInput}
          />
        </div>
        <div class="nuxy-command-palette__list">
          ${this._renderList(depth, query, selectedIndex)}
        </div>
      </div>
    `
  }

  render(): TemplateResult {
    return html`
      <div
        class="nuxy-command-palette-backdrop"
        @click=${(e: MouseEvent) => {
          if (e.target === e.currentTarget) this._close()
        }}
      >
        <div
          class="nuxy-command-palette"
          role="dialog"
          aria-modal="true"
          aria-label=${this._translate('commandPalette.searchPlaceholder')}
          ${ref((el) => {
            this._panelEl = el as HTMLDivElement | null
          })}
        >
          ${this._menuStack.map((_, depth) => this._renderPanel(depth))}
        </div>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-command-palette': NuxyCommandPaletteElement
  }
}
