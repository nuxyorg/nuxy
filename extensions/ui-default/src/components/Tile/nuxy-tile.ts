import { LitElement, html, css, nothing, customElement, property, state } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import '../Text/nuxy-truncate.ts'

/**
 * Dashboard tile (GNOME quick-settings style): an icon box, a label and a
 * one-line status. `on` tints it with the accent; `menu` adds a chevron for a
 * tile that expands a `<nuxy-tile-panel>` below its row (`expanded`).
 * `active` is the keyboard focus ring and `dimmed` fades it while another
 * tile's panel is open.
 *
 * Slotted content (e.g. a `<nuxy-slider>`) renders under the label, so a
 * volume row is a tile too.
 *
 * A label or status that does not fit ends in an ellipsis and scrolls (marquee,
 * `<nuxy-truncate>`) while the tile is hovered or keyboard-focused (`active`).
 *
 * Keyboard-first: the host tool owns focus and key actions (arrows, Enter,
 * Space); a click only dispatches the usual `click` for mouse users.
 */
@customElement('nuxy-tile')
export class NuxyTileElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      min-width: 0;
      transition: opacity var(--motion-duration-moderate) var(--motion-ease-standard);
    }

    :host([dimmed]) {
      opacity: 0.35;
    }

    .nuxy-tile {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-width: 0;
      box-sizing: border-box;
      padding: var(--space-2);
      border-radius: var(--radius-lg);
      border: 1px solid var(--syntax-comment);
      color: var(--text-primary);
      cursor: pointer;
      outline: none;
      transition:
        background-color var(--motion-duration-fast) var(--motion-ease-standard),
        border-color var(--motion-duration-fast) var(--motion-ease-standard);
    }

    .nuxy-tile:hover {
      background: var(--syntax-comment);
    }

    /* Before [active]: keyboard focus wins over the on tint. */
    :host([on]) .nuxy-tile {
      background: color-mix(in srgb, var(--control-accent) 7%, transparent);
      border-color: color-mix(in srgb, var(--control-accent) 30%, var(--syntax-comment));
    }

    :host([active]) .nuxy-tile {
      background: var(--highlight-bg, var(--syntax-comment));
      border-color: var(--highlight-border, var(--control-accent));
    }

    :host([expanded]) .nuxy-tile {
      border-color: var(--control-accent);
    }

    .nuxy-tile__icon {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      width: 36px;
      height: 36px;
      border-radius: var(--radius-md);
      border: 1px solid var(--syntax-comment);
      color: var(--text-muted);
      transition:
        color var(--motion-duration-fast) var(--motion-ease-standard),
        border-color var(--motion-duration-fast) var(--motion-ease-standard),
        background-color var(--motion-duration-fast) var(--motion-ease-standard);
    }

    :host([on]) .nuxy-tile__icon {
      color: var(--control-accent);
      border-color: var(--control-accent);
      background: color-mix(in srgb, var(--control-accent) 12%, transparent);
    }

    .nuxy-tile__body {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 2px;
      flex: 1;
      min-width: 0;
    }

    .nuxy-tile__label,
    .nuxy-tile__sublabel {
      min-width: 0;
      white-space: nowrap;
    }

    .nuxy-tile__label {
      font-size: var(--font-md);
      line-height: 1.3;
    }

    .nuxy-tile__sublabel {
      font-size: var(--font-sm);
      color: var(--text-muted);
      line-height: 1.3;
    }

    .nuxy-tile__chevron {
      display: flex;
      flex-shrink: 0;
      color: var(--text-muted);
      transition: transform var(--motion-transform-duration) var(--motion-ease-standard);
    }

    :host([expanded]) .nuxy-tile__chevron {
      transform: rotate(90deg);
    }
  `

  @property({ type: String })
  declare icon: string
  @property({ type: String })
  declare label: string
  @property({ type: String })
  declare sublabel: string
  @property({ type: Boolean, reflect: true })
  declare on: boolean
  @property({ type: Boolean, reflect: true })
  declare active: boolean
  /** Has an expandable panel (shows a chevron). */
  @property({ type: Boolean, reflect: true })
  declare menu: boolean
  @property({ type: Boolean, reflect: true })
  declare expanded: boolean
  @property({ type: Boolean, reflect: true })
  declare dimmed: boolean
  /** A command for this tile is running: the label shimmers in place. */
  @property({ type: Boolean })
  declare busy: boolean

  @state()
  declare private hovered: boolean

  render(): TemplateResult {
    const label = this.label ?? ''
    const scroll = Boolean(this.active || this.hovered)
    return html`
      <div
        class="nuxy-tile"
        @pointerenter=${() => (this.hovered = true)}
        @pointerleave=${() => (this.hovered = false)}
        role="button"
        aria-pressed=${this.on ? 'true' : 'false'}
        aria-expanded=${this.menu ? (this.expanded ? 'true' : 'false') : nothing}
      >
        <span class="nuxy-tile__icon"
          ><nuxy-icon name=${this.icon ?? ''} size="18"></nuxy-icon
        ></span>
        <span class="nuxy-tile__body">
          ${label
            ? html`<span class="nuxy-tile__label"
                >${this.busy
                  ? html`<nuxy-shimmer-text size="inherit" text=${label}></nuxy-shimmer-text>`
                  : html`<nuxy-truncate ?active=${scroll}>${label}</nuxy-truncate>`}</span
              >`
            : nothing}
          ${this.sublabel
            ? html`<span class="nuxy-tile__sublabel"
                ><nuxy-truncate ?active=${scroll}>${this.sublabel}</nuxy-truncate></span
              >`
            : nothing}
          <slot></slot>
        </span>
        ${this.menu
          ? html`<span class="nuxy-tile__chevron"
              ><nuxy-icon name="chevron-right" size="14"></nuxy-icon
            ></span>`
          : nothing}
      </div>
    `
  }
}

/**
 * The panel a `<nuxy-tile menu>` expands into (Wi-Fi networks, devices…).
 * Place it right after the tile's row; it slides in with the motion tokens.
 */
@customElement('nuxy-tile-panel')
export class NuxyTilePanelElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      border: 1px solid var(--syntax-comment);
      border-radius: var(--radius-lg);
      background: var(--bg-base);
      overflow: hidden;
      animation: nuxy-tile-panel-in var(--motion-duration-moderate) var(--motion-ease-out);
    }

    .nuxy-tile-panel__header {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      padding: var(--space-3) var(--space-3) var(--space-1);
      color: var(--control-accent);
    }

    .nuxy-tile-panel__label {
      font-size: var(--font-lg);
      color: var(--text-primary);
    }

    .nuxy-tile-panel__body {
      padding-bottom: var(--space-2);
    }

    @keyframes nuxy-tile-panel-in {
      from {
        opacity: 0;
        transform: translateY(calc(-4px * var(--motion-distance)));
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }
  `

  @property({ type: String })
  declare icon: string
  @property({ type: String })
  declare label: string
  @property({ type: Boolean })
  declare busy: boolean

  render(): TemplateResult {
    return html`
      <div class="nuxy-tile-panel__header">
        <nuxy-icon name=${this.icon ?? ''} size="18"></nuxy-icon>
        <span class="nuxy-tile-panel__label">${this.label ?? ''}</span>
        ${this.busy ? html`<nuxy-spinner size="14"></nuxy-spinner>` : nothing}
      </div>
      <div class="nuxy-tile-panel__body"><slot></slot></div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tile': NuxyTileElement
    'nuxy-tile-panel': NuxyTilePanelElement
  }
}
