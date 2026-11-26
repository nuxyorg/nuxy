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
import type { ToolPathSegment } from './types.ts'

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

    .nuxy-shell-omni-bar__tool-name--icon {
      display: inline-flex;
      align-items: center;
    }

    .nuxy-shell-omni-bar__input {
      flex: 1;
      min-width: 0;
      background: transparent;
      border: none;
      outline: none;
      color: var(--syntax-variable);
      font-size: var(--font-body);
      font-family: inherit;
      caret-color: var(--omnibar-accent, var(--control-accent));
      z-index: var(--z-1);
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

  @queryDecorator('input') private _inputEl!: HTMLInputElement | null

  get nativeInput(): HTMLInputElement | null {
    return this._inputEl ?? null
  }

  updated(changed: Map<string, unknown>): void {
    if (!this._inputEl) return
    if (changed.has('query') && this._inputEl.value !== this.query) {
      this._inputEl.value = this.query
    }
    if (this._inputEl.placeholder !== this.placeholder) {
      this._inputEl.placeholder = this.placeholder
    }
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
        // Parents read as their icon (the active tool stays a name); the name
        // moves to title / aria-label. No icon, or one that looks like the
        // leading search icon, keeps the name.
        const asIcon = parent && seg.icon && seg.icon.toLowerCase() !== OMNI_ICON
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
                  : ''}"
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
      <input
        class="nuxy-shell-omni-bar__input"
        autofocus
        spellcheck="false"
        .value=${this.query}
        .placeholder=${this.placeholder}
        aria-label=${this.ariaLabel || nothing}
        ?disabled=${this.disabled}
        @input=${(e: Event) => {
          this.query = (e.target as HTMLInputElement).value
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
        }}
      />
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
