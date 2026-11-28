import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  query as queryDecorator,
  type TemplateResult,
  type QueryAttachment,
} from '@nuxyorg/core'
import { renderAttachmentChips } from './attachment-chips.ts'
import type { OmniInputElement, ToolPathSegment } from './types.ts'
import { measureOmniText, nextOmniRows, omniLineHeight } from './utils/omni-input-rows.ts'

/** The leading omnibar icon (lowercased); a parent with this icon shows its name so the two do not read alike. */
const OMNI_ICON = 'search'

@customElement('nuxy-shell-omni-bar')
export class NuxyShellOmniBarElement extends LitElement {
  static styles = css`
    :host {
      position: relative;
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding: 10px var(--space-5);
      min-height: 46px;
      cursor: grab;
      /* One line of the query; the icon and tool path centre on it. */
      --omni-line: calc(var(--font-body) * 1.4);
      --omni-fade: calc(var(--omni-line) * 0.8);
    }

    /* Several rows: the icon and tool path stay on the first line instead of
       floating in the middle of the text block. */
    :host([multiline]) {
      align-items: flex-start;
    }

    :host([multiline]) .nuxy-shell-omni-bar__icon,
    :host([multiline]) .nuxy-shell-omni-bar__sep,
    :host([multiline]) .nuxy-shell-omni-bar__tool-name,
    :host([multiline]) .nuxy-shell-omni-bar__portal {
      display: inline-flex;
      align-items: center;
      height: var(--omni-line);
    }

    :host(:active) {
      cursor: grabbing;
    }

    :host([static]) {
      cursor: default;
    }

    .nuxy-shell-omni-bar__icon {
      display: flex;
      color: var(--omnibar-icon, var(--syntax-comment));
      flex-shrink: 0;
      z-index: var(--z-1);
    }

    .nuxy-shell-omni-bar__sep {
      display: inline-flex;
      align-items: center;
      color: var(--text-muted, var(--syntax-keyword));
      user-select: none;
      flex-shrink: 0;
      z-index: var(--z-1);
    }

    .nuxy-shell-omni-bar__tool-name {
      font-size: var(--font-body);
      color: var(--omnibar-accent, var(--control-accent));
      font-weight: 500;
      letter-spacing: 0.01em;
      flex-shrink: 0;
      z-index: var(--z-1);
    }

    .nuxy-shell-omni-bar__tool-name--parent {
      opacity: 0.6;
    }

    /* Inner screens can be long (a file or note name): they shrink, the input keeps room. */
    .nuxy-shell-omni-bar__tool-name--screen {
      flex-shrink: 1;
      min-width: 3ch;
      max-width: 40%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* The icon already sets a parent apart from the active tool's name; dimming
       it too made it read as another color. */
    .nuxy-shell-omni-bar__tool-name--icon {
      display: inline-flex;
      align-items: center;
      opacity: 1;
    }

    /* A textarea that switches between height tiers (_fitRows): one row that
       scrolls sideways like a plain input, then a snap to several rows once a
       long query (e.g. a question for a chat model) outgrows it. Flex owns the
       width; it never follows the text. */
    .nuxy-shell-omni-bar__input {
      flex: 1 1 0;
      width: 0;
      min-width: 0;
      align-self: center;
      overflow: hidden;
      resize: none;
      padding: 0;
      margin: 0;
      line-height: var(--omni-line);
      overflow-wrap: anywhere;
      scrollbar-width: thin;
      scrollbar-color: var(--scrollbar-thumb, rgba(255, 255, 255, 0.15)) transparent;
      background: transparent;
      border: none;
      outline: none;
      color: var(--syntax-variable);
      font-size: var(--font-body);
      font-family: inherit;
      caret-color: var(--omnibar-accent, var(--control-accent));
      z-index: var(--z-1);
    }

    /* Clipped text fades out at the edge it continues past. */
    :host([multiline]) .nuxy-shell-omni-bar__input {
      overflow-y: auto;
      --fade-top: 0px;
      --fade-bottom: 0px;
    }

    :host([scroll-top]) .nuxy-shell-omni-bar__input {
      --fade-top: var(--omni-fade);
    }

    :host([scroll-bottom]) .nuxy-shell-omni-bar__input {
      --fade-bottom: var(--omni-fade);
    }

    :host([multiline]:is([scroll-top], [scroll-bottom])) .nuxy-shell-omni-bar__input {
      mask-image: linear-gradient(
        to bottom,
        transparent,
        #000 var(--fade-top),
        #000 calc(100% - var(--fade-bottom)),
        transparent
      );
    }

    .nuxy-shell-omni-bar__input::selection {
      background: var(--omnibar-selection, Highlight);
      color: var(--omnibar-selection-text, HighlightText);
    }

    .nuxy-shell-omni-bar__input::-moz-selection {
      background: var(--omnibar-selection, Highlight);
      color: var(--omnibar-selection-text, HighlightText);
    }

    .nuxy-shell-omni-bar__input::placeholder {
      color: var(--syntax-keyword);
    }

    .nuxy-shell-omni-bar__input:disabled {
      pointer-events: none;
    }

    .nuxy-shell-omni-bar__chip {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      flex-shrink: 0;
      padding: 2px var(--space-2) 2px 2px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--syntax-comment);
      color: var(--syntax-variable);
      font-size: var(--font-sm);
      z-index: var(--z-1);
      cursor: default;
    }

    .nuxy-shell-omni-bar__chip[data-selected='true'] {
      border-color: var(--omnibar-accent, var(--control-accent));
      background: var(--highlight-bg, var(--syntax-comment));
    }

    .nuxy-shell-omni-bar__chip-thumb {
      width: 24px;
      height: 24px;
      object-fit: cover;
      border-radius: var(--radius-sm);
      display: block;
    }

    .nuxy-shell-omni-bar__chip-label {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .nuxy-shell-omni-bar__portal {
      display: flex;
      align-items: center;
      padding-right: var(--space-3);
      flex-shrink: 0;
      margin-left: auto;
    }

    .nuxy-shell-omni-bar__icon-inner {
      display: flex;
      align-items: center;
    }

    .nuxy-shell-omni-bar__spinner-wrap {
      display: inline-flex;
      opacity: 0;
      scale: 0.7;
      transition:
        opacity 200ms ease,
        scale 200ms ease;
    }

    :host([loading]) .nuxy-shell-omni-bar__spinner-wrap {
      opacity: 1;
      scale: 1;
    }
  `

  @property()
  declare query: string
  @property({ type: Boolean, reflect: true })
  declare static: boolean
  @property({ attribute: 'active-tool-name' })
  declare activeToolName: string
  /** Tools that led to the active one, then the active one; wins over `activeToolName`. */
  @property({ attribute: false })
  declare toolPath: ToolPathSegment[]
  @property()
  declare placeholder: string
  @property({ attribute: 'aria-label' })
  declare ariaLabel: string
  @property({ type: Boolean })
  declare disabled: boolean
  @property({ type: Boolean })
  declare loading: boolean
  /** Attachment chips shown left of the input. */
  @property({ attribute: false })
  declare attachments: QueryAttachment[]
  /** Highlights the last chip (Backspace on empty text). */
  @property({ type: Boolean, attribute: false })
  declare attachmentSelected: boolean

  @queryDecorator('.nuxy-shell-omni-bar__input')
  declare private _inputEl: OmniInputElement | null

  get nativeInput(): OmniInputElement | null {
    return this._inputEl ?? null
  }

  private _resizeObserver: ResizeObserver | null = null
  private _observedWidth = -1
  private _rows = 1

  /** Pick the height tier for the current text (see utils/omni-input-rows). */
  private _fitRows(): void {
    const field = this._inputEl
    if (!field) return
    const base = {
      rows: this._rows,
      textWidth: measureOmniText(field, field.value),
      fieldWidth: field.clientWidth,
    }
    let rows = nextOmniRows({ ...base, wrappedLines: 1 })
    const lineHeight = omniLineHeight(field)
    if (rows > 1) {
      // Only measure the wrapped text when it will not fit on one row:
      // toggling wrap in the one-row state would lose the sideways scroll.
      field.wrap = 'soft'
      field.style.height = 'auto'
      const wrappedLines = Math.max(1, Math.round(field.scrollHeight / lineHeight))
      rows = nextOmniRows({ ...base, wrappedLines })
    }
    this._rows = rows
    this.toggleAttribute('multiline', rows > 1)
    if (rows > 1) {
      field.wrap = 'soft'
      field.style.height = `${rows * lineHeight}px`
    } else {
      field.wrap = 'off'
      field.style.height = ''
    }
    this._syncScrollEdges()
  }

  /** Mark the edges the text continues past (they fade out) when rows scroll. */
  private _syncScrollEdges(): void {
    const field = this._inputEl
    const scrolls = Boolean(field) && this._rows > 1
    const top = scrolls && field!.scrollTop > 1
    const bottom = scrolls && field!.scrollTop + field!.clientHeight < field!.scrollHeight - 1
    this.toggleAttribute('scroll-top', top)
    this.toggleAttribute('scroll-bottom', bottom)
  }

  /** The text rewraps when the field's width changes (window resize, chips). */
  private _observeWidth(): void {
    const field = this._inputEl
    if (this._resizeObserver || !field || typeof ResizeObserver === 'undefined') return
    this._resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? -1
      if (width === this._observedWidth) return
      this._observedWidth = width
      this._fitRows()
    })
    this._resizeObserver.observe(field)
  }

  connectedCallback(): void {
    super.connectedCallback()
    if (this.hasUpdated) this._observeWidth()
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this._resizeObserver?.disconnect()
    this._resizeObserver = null
    this._observedWidth = -1
  }

  updated(changed: Map<string, unknown>): void {
    if (!this._inputEl) return
    this._observeWidth()
    const query = this.query ?? ''
    if (changed.has('query') && this._inputEl.value !== query) {
      this._inputEl.value = query
    }
    const placeholder = this.placeholder ?? ''
    if (this._inputEl.placeholder !== placeholder) {
      this._inputEl.placeholder = placeholder
    }
    this._fitRows()
  }

  private _renderIcon(): TemplateResult {
    return html`<nuxy-icon name="Search" size="16" opacity="1"></nuxy-icon>`
  }

  render(): TemplateResult {
    const path: ToolPathSegment[] = this.toolPath?.length
      ? this.toolPath
      : this.activeToolName
        ? [{ name: this.activeToolName }]
        : []

    return html`
      <span class="nuxy-shell-omni-bar__icon" aria-hidden="true"> ${this._renderIcon()} </span>
      ${path.map((seg, i) => {
        const parent = i < path.length - 1
        // Parent tools read as their icon (the active tool stays a name, also
        // before its inner screens); the name moves to title / aria-label. No
        // icon, or one that looks like the leading search icon, keeps the name.
        const parentTool = parent && !seg.screen && !path[i + 1].screen
        const asIcon = parentTool && seg.icon && seg.icon.toLowerCase() !== OMNI_ICON
        return html`
          <span class="nuxy-shell-omni-bar__sep" aria-hidden="true"
            ><nuxy-icon name="chevron-right" size="14" opacity="1"></nuxy-icon
          ></span>
          ${asIcon
            ? html`<span
                class="nuxy-shell-omni-bar__tool-name nuxy-shell-omni-bar__tool-name--parent nuxy-shell-omni-bar__tool-name--icon"
                role="img"
                title=${seg.name}
                aria-label=${seg.name}
                ><nuxy-icon name=${seg.icon!} size="16" opacity="1"></nuxy-icon
              ></span>`
            : html`<span
                class="nuxy-shell-omni-bar__tool-name ${parent
                  ? 'nuxy-shell-omni-bar__tool-name--parent'
                  : ''} ${seg.screen ? 'nuxy-shell-omni-bar__tool-name--screen' : ''}"
                title=${seg.screen ? seg.name : nothing}
                >${seg.name}</span
              >`}
        `
      })}
      ${path.length
        ? html`<span class="nuxy-shell-omni-bar__sep" aria-hidden="true"
            ><nuxy-icon name="chevron-right" size="14" opacity="1"></nuxy-icon
          ></span>`
        : nothing}
      ${renderAttachmentChips(this.attachments ?? [], Boolean(this.attachmentSelected))}
      <textarea
        class="nuxy-shell-omni-bar__input"
        rows="1"
        autofocus
        spellcheck="false"
        .value=${this.query ?? ''}
        .placeholder=${this.placeholder ?? ''}
        aria-label=${this.ariaLabel || nothing}
        ?disabled=${this.disabled}
        @scroll=${() => this._syncScrollEdges()}
        @input=${(e: Event) => {
          const field = e.target as OmniInputElement
          // The query stays one logical line, as with the old <input>; only its
          // display wraps. Pasted line breaks become spaces.
          if (/[\r\n]/.test(field.value)) {
            const caret = field.selectionStart
            field.value = field.value.replace(/\r\n|[\r\n]/g, ' ')
            if (caret != null) field.setSelectionRange(caret, caret)
          }
          this.query = field.value
          this._fitRows()
          this.dispatchEvent(
            new CustomEvent('nuxy-omni-input', {
              detail: { value: this.query },
              bubbles: true,
              composed: true,
            })
          )
        }}
        @keydown=${(e: KeyboardEvent) => {
          this.dispatchEvent(
            new CustomEvent('nuxy-omni-keydown', {
              detail: { nativeEvent: e },
              bubbles: true,
              composed: true,
            })
          )
          // After the listeners: Enter never inserts a newline in the textarea.
          if (e.key === 'Enter' && !e.isComposing) e.preventDefault()
        }}
      ></textarea>
      <div class="nuxy-shell-omni-bar__portal">
        <slot></slot>
        <span class="nuxy-shell-omni-bar__spinner-wrap" aria-hidden="true">
          <nuxy-spinner size="sm"></nuxy-spinner>
        </span>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-shell-omni-bar': NuxyShellOmniBarElement
  }
}
