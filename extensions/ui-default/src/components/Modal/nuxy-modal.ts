// DEPRECATED: <nuxy-modal>, <nuxy-alert-dialog> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
import './index.css'
import '../Text/nuxy-portal.ts'
import '../Icon/nuxy-icon.ts'
import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  state,
  ref,
  type PropertyValues,
} from '@nuxyorg/core'
import { bindDialogKeyHandlers } from '../../utils/focus-trap.ts'
import { animateOut, Motion } from '../../../../shared/motion.ts'

const BACKDROP_EXIT: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }]
const PANEL_EXIT: Keyframe[] = [
  { opacity: 1, transform: 'scale(1)' },
  { opacity: 0, transform: 'scale(0.98)' },
]

@customElement('nuxy-modal')
export class NuxyModalElement extends LitElement {
  @property({ type: Boolean, reflect: true })
  declare open: boolean

  @property({ type: String })
  declare size: string

  @property({ type: String })
  declare title: string

  /** Keeps the portal mounted while the exit animation runs. */
  @state()
  declare private visible: boolean

  @state()
  declare private exiting: boolean

  private dialogEl: HTMLDivElement | null = null
  private backdropEl: HTMLDivElement | null = null
  private unbindKeys: (() => void) | null = null
  private prevBodyOverflow = ''
  private exitGen = 0

  constructor() {
    super()
    this.visible = false
    this.exiting = false
  }

  protected createRenderRoot(): HTMLElement {
    return this
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.exitGen++
    this.teardownOpenState()
  }

  willUpdate(changed: PropertyValues): void {
    if (!changed.has('open')) return
    if (this.open) {
      this.exitGen++
      this.exiting = false
      this.visible = true
    } else if (this.visible && !this.exiting) {
      this.exiting = true
    }
  }

  updated(changed: PropertyValues): void {
    super.updated(changed)
    if (changed.has('open') && this.open) {
      this.setupOpenState()
    }
    if (this.exiting && (changed.has('exiting') || (changed.has('open') && !this.open))) {
      void this.runExit()
    }
  }

  private onDialogRef = (el: Element | undefined): void => {
    this.dialogEl = (el as HTMLDivElement | null | undefined) ?? null
    if (this.open && this.dialogEl) {
      this.attachKeyHandlers()
      this.dialogEl.focus()
    }
  }

  private onBackdropRef = (el: Element | undefined): void => {
    this.backdropEl = (el as HTMLDivElement | null | undefined) ?? null
  }

  private setupOpenState(): void {
    this.lockBodyScroll()
    this.attachKeyHandlers()
    this.dialogEl?.focus()
  }

  private teardownOpenState(): void {
    this.unlockBodyScroll()
    this.unbindKeys?.()
    this.unbindKeys = null
  }

  private attachKeyHandlers(): void {
    if (!this.open || !this.dialogEl || this.unbindKeys) return
    this.unbindKeys = bindDialogKeyHandlers(this.dialogEl, this.requestClose)
  }

  private lockBodyScroll(): void {
    this.prevBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }

  private unlockBodyScroll(): void {
    document.body.style.overflow = this.prevBodyOverflow
  }

  private async runExit(): Promise<void> {
    const gen = ++this.exitGen
    const timing: KeyframeAnimationOptions = {
      duration: Motion.duration.normal,
      easing: Motion.ease.in,
      fill: 'forwards',
    }
    await Promise.all([
      animateOut(this.backdropEl, BACKDROP_EXIT, timing),
      animateOut(this.dialogEl, PANEL_EXIT, timing),
    ])
    if (gen !== this.exitGen || this.open) return
    this.exiting = false
    this.visible = false
    this.teardownOpenState()
  }

  private requestClose = (): void => {
    this.dispatchEvent(new CustomEvent('nuxy-modal-close', { bubbles: true, composed: true }))
  }

  private onBackdropClick = (): void => {
    this.requestClose()
  }

  private stopPropagation = (e: Event): void => {
    e.stopPropagation()
  }

  render() {
    if (!this.visible && !this.open) return nothing

    const size = this.getAttribute('size') ?? this.size ?? 'md'
    const extraClass = this.getAttribute('class') ?? ''
    const titleAttr = this.getAttribute('title') ?? this.title ?? ''
    const exitingClass = this.exiting ? ' nuxy-modal-backdrop--exiting' : ''

    return html`
      <nuxy-portal>
        <div
          class="nuxy-modal-backdrop${exitingClass}"
          role="presentation"
          ${ref(this.onBackdropRef)}
          @click=${this.onBackdropClick}
        >
          <div
            class=${['nuxy-modal', `nuxy-modal--${size}`, extraClass].filter(Boolean).join(' ')}
            role="dialog"
            aria-modal="true"
            aria-labelledby="nuxy-modal-title"
            tabindex="-1"
            ${ref(this.onDialogRef)}
            @click=${this.stopPropagation}
          >
            <div class="nuxy-modal__header">
              <h2 id="nuxy-modal-title" class="nuxy-modal__title">
                ${titleAttr || html`<slot name="title">Dialog</slot>`}
              </h2>
              <button
                type="button"
                class="nuxy-modal__close"
                aria-label="Close dialog"
                @click=${this.requestClose}
              >
                <nuxy-icon name="Close" size="16" opacity="1"></nuxy-icon>
              </button>
            </div>
            <div class="nuxy-modal__body"><slot></slot></div>
            <div class="nuxy-modal__footer"><slot name="footer"></slot></div>
          </div>
        </div>
      </nuxy-portal>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-modal': NuxyModalElement
  }
}
