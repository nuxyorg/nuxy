// DEPRECATED: <nuxy-dropdown-menu>, <nuxy-dropdown-item>, <nuxy-dropdown-header>, <nuxy-dropdown-divider> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
import {
  LitElement,
  html,
  css,
  customElement,
  property,
  state,
  ref,
  createRef,
} from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import { animateOut, Motion } from '../../../../shared/motion.ts'

const MENU_EXIT: Keyframe[] = [
  { opacity: 1, transform: 'translateY(0)' },
  { opacity: 0, transform: 'translateY(4px)' },
]

@customElement('nuxy-dropdown-menu')
export class NuxyDropdownMenuElement extends LitElement {
  static styles = css`
    :host {
      position: relative;
      display: inline-block;
    }

    .nuxy-dropdown-menu {
      position: absolute;
      top: 100%;
      margin-top: 4px;
      right: 0;
      z-index: var(--z-popover);
      background: var(--bg-base);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: var(--radius-lg);
      box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.3);
      min-width: 180px;
      padding: var(--space-2) 0;
      animation: nuxy-slide-up var(--motion-duration-moderate) var(--motion-ease-out);
      transform-origin: top right;
      display: none;
    }

    .nuxy-dropdown-menu--left {
      right: auto;
      left: 0;
      transform-origin: top left;
    }

    .nuxy-dropdown-menu--open,
    .nuxy-dropdown-menu--exiting {
      display: block;
    }

    .nuxy-dropdown-menu--exiting {
      animation: none;
      pointer-events: none;
    }

    @keyframes nuxy-slide-up {
      from {
        transform: translateY(calc(4px * var(--motion-distance)));
        opacity: 0;
      }
      to {
        transform: translateY(0);
        opacity: 1;
      }
    }
  `

  @property({ type: String })
  declare align: string

  @state()
  declare private isOpen: boolean

  @state()
  declare private exiting: boolean

  private outsideHandler: ((e: MouseEvent) => void) | null = null
  private readonly menuRef = createRef<HTMLDivElement>()
  private exitGen = 0

  constructor() {
    super()
    this.exiting = false
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.exitGen++
    this.removeOutsideListener()
  }

  private onTriggerClick = (): void => {
    this.setOpen(!this.isOpen)
  }

  private setOpen(open: boolean): void {
    if (open) {
      this.exitGen++
      this.exiting = false
      this.menuRef.value?.getAnimations?.().forEach((a) => a.cancel())
      this.isOpen = true
      this.addOutsideListener()
      return
    }
    this.removeOutsideListener()
    if (!this.isOpen && !this.exiting) return
    if (this.exiting) return
    this.isOpen = false
    this.exiting = true
    void this.runExit()
  }

  private async runExit(): Promise<void> {
    const gen = ++this.exitGen
    await animateOut(this.menuRef.value, MENU_EXIT, {
      duration: Motion.duration.normal,
      easing: Motion.ease.in,
      fill: 'forwards',
    })
    if (gen !== this.exitGen) return
    this.exiting = false
  }

  private addOutsideListener(): void {
    if (this.outsideHandler) return
    this.outsideHandler = (e: MouseEvent) => {
      if (!this.contains(e.target as Node)) {
        this.setOpen(false)
      }
    }
    document.addEventListener('mousedown', this.outsideHandler)
  }

  private removeOutsideListener(): void {
    if (!this.outsideHandler) return
    document.removeEventListener('mousedown', this.outsideHandler)
    this.outsideHandler = null
  }

  render(): TemplateResult {
    const align = (this.align || this.getAttribute('align')) ?? 'right'
    const menuClass = [
      'nuxy-dropdown-menu',
      align === 'left' ? 'nuxy-dropdown-menu--left' : '',
      this.isOpen ? 'nuxy-dropdown-menu--open' : '',
      this.exiting ? 'nuxy-dropdown-menu--exiting' : '',
    ]
      .filter(Boolean)
      .join(' ')

    return html`
      <span @click=${this.onTriggerClick}><slot name="trigger"></slot></span>
      <div class=${menuClass} ${ref(this.menuRef)}><slot name="menu"></slot></div>
    `
  }
}

@customElement('nuxy-dropdown-item')
export class NuxyDropdownItemElement extends LitElement {
  static styles = css`
    :host {
      display: contents;
    }

    button {
      width: 100%;
      text-align: left;
      background: transparent;
      border: none;
      padding: var(--space-2) var(--space-4);
      font-size: var(--font-sm);
      color: var(--syntax-variable);
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: var(--space-3);
      transition:
        background var(--motion-duration-fast) var(--motion-ease-standard),
        color var(--motion-duration-fast) var(--motion-ease-standard);
      outline: none;
      font-family: inherit;
    }

    button:hover:not(:disabled),
    button:focus:not(:disabled) {
      background: rgba(255, 255, 255, 0.06);
      color: var(--control-accent);
    }

    button.nuxy-dropdown-item--danger {
      color: var(--syntax-invalid);
    }

    button.nuxy-dropdown-item--danger:hover:not(:disabled),
    button.nuxy-dropdown-item--danger:focus:not(:disabled) {
      background: rgba(255, 29, 100, 0.08);
      color: var(--syntax-invalid);
    }

    button:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }
  `

  @property({ type: String })
  declare variant: string
  @property({ type: Boolean })
  declare disabled: boolean

  render(): TemplateResult {
    const variant = (this.variant || this.getAttribute('variant')) ?? 'default'
    const disabled = this.disabled || this.hasAttribute('disabled')
    const extraClass = this.getAttribute('class') ?? ''

    const btnClass = [
      'nuxy-dropdown-item',
      variant === 'danger' ? 'nuxy-dropdown-item--danger' : '',
      extraClass,
    ]
      .filter(Boolean)
      .join(' ')

    return html`
      <button type="button" class=${btnClass} ?disabled=${disabled}>
        <slot></slot>
      </button>
    `
  }
}

@customElement('nuxy-dropdown-divider')
export class NuxyDropdownDividerElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      height: 1px;
      background: rgba(255, 255, 255, 0.06);
      margin: var(--space-1) 0;
    }
  `

  connectedCallback(): void {
    super.connectedCallback()
    this.setAttribute('role', 'separator')
  }

  render() {
    return html``
  }
}

@customElement('nuxy-dropdown-header')
export class NuxyDropdownHeaderElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      font-size: var(--font-xs);
      color: var(--text-muted);
      font-weight: 600;
      padding: var(--space-1) var(--space-4);
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
  `

  render() {
    return html`<slot></slot>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-dropdown-menu': NuxyDropdownMenuElement
    'nuxy-dropdown-item': NuxyDropdownItemElement
    'nuxy-dropdown-divider': NuxyDropdownDividerElement
    'nuxy-dropdown-header': NuxyDropdownHeaderElement
  }
}
