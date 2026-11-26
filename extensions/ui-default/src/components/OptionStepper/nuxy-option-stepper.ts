import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  query,
  type PropertyValues,
  type TemplateResult,
} from '@nuxyorg/core'

import { animate, getAnimationsMode, Motion } from '../../../../shared/motion'
import { SLIDE_EASE, SLIDE_MS } from '../../../../shared/slide'
import type { OptionStepperOption } from './index.ts'

export type { OptionStepperOption }

/**
 * Which way the label moves when the value goes from option `from` to option `to`:
 * the shorter way round the list (so 16 → 2 after a "next" step slides forward).
 */
export function stepDirection(from: number, to: number, length: number): 1 | -1 {
  if (from < 0 || length <= 0) return 1
  const forward = (((to - from) % length) + length) % length
  return forward <= length - forward ? 1 : -1
}

function parseOptions(raw: unknown): OptionStepperOption[] {
  const list = typeof raw === 'string' ? safeParse(raw) : raw
  if (!Array.isArray(list)) return []
  return list.filter(
    (o): o is OptionStepperOption =>
      !!o && typeof o.value === 'string' && typeof o.label === 'string'
  )
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return []
  }
}

/**
 * One value out of a short list, stepped with ←→ (or the chevrons). Controlled like
 * `<nuxy-select-box>`: the parent owns `value`, binds the keys, and listens for
 * `nuxy-option-stepper-change` `{ value, direction }` from chevron clicks.
 *
 * On a change the old label slides out the way the step went while the new one
 * slides in from the other side and the chevron of that side nudges. The box is as
 * wide as the widest label (hidden copies of every label share its grid cell), so
 * the chevrons never move; set a `width` on the element to line it up with other
 * controls.
 *
 * The slide follows `direction` when the parent sets it with the new value (it knows
 * which key was pressed); otherwise the shorter way round the list. With two options
 * both ways are as short, so a parent binding ←→ should set it.
 *
 * `editable` adds a typed value: while `editing` (controlled, like `value`) an input
 * takes the label's place, between the same chevrons, so nothing moves. Enter or
 * leaving the input fires `nuxy-option-stepper-commit` `{ value }`; Escape fires
 * `nuxy-option-stepper-cancel` and does not reach the shell. A value that is not one
 * of the options is shown as written.
 *
 * @fires nuxy-option-stepper-change
 * @fires nuxy-option-stepper-commit
 * @fires nuxy-option-stepper-cancel
 */
@customElement('nuxy-option-stepper')
export class NuxyOptionStepperElement extends LitElement {
  static styles = css`
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      color: var(--text-secondary);
      font-size: var(--font-sm);
      user-select: none;
    }

    :host([active]) {
      color: var(--text-primary);
    }

    .nuxy-option-stepper__chevron {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      cursor: pointer;
      opacity: 0.35;
      transition: opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }

    :host([active]) .nuxy-option-stepper__chevron,
    .nuxy-option-stepper__chevron:hover {
      opacity: 1;
    }

    .nuxy-option-stepper__viewport {
      flex: 1;
      min-width: 0;
      display: grid;
      justify-items: center;
      overflow: hidden;
      white-space: nowrap;
      padding-inline: var(--space-1);
    }

    /* Labels (and the input) share the one grid cell, so they slide across each other. */
    .nuxy-option-stepper__label,
    .nuxy-option-stepper__input {
      grid-area: 1 / 1;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .nuxy-option-stepper__label {
      will-change: transform, opacity;
    }

    .nuxy-option-stepper__input {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      padding: 0;
      border: 0;
      border-bottom: 1px solid var(--control-accent);
      outline: none;
      background: transparent;
      color: var(--text-primary);
      font: inherit;
      text-align: center;
      user-select: text;
    }

    .nuxy-option-stepper__label--sizer {
      visibility: hidden;
    }

    .nuxy-option-stepper__label--leaving {
      pointer-events: none;
    }
  `

  /** JSON array of `{ value, label }`. */
  @property({ attribute: 'options' })
  declare options: string | OptionStepperOption[]

  @property({ type: String })
  declare value: string

  /** The row holding the keyboard: full-strength chevrons and text. */
  @property({ type: Boolean, reflect: true })
  declare active: boolean

  /** Way the next value change slides (1 = from the right); unset: the shorter way. */
  @property({ type: Number })
  declare direction: 1 | -1 | null

  /** Allows a typed value (see `editing`). */
  @property({ type: Boolean, reflect: true })
  declare editable: boolean

  /** An input replaces the label (only when `editable`). */
  @property({ type: Boolean, reflect: true })
  declare editing: boolean

  @property({ type: String })
  declare placeholder: string

  @query('.nuxy-option-stepper__input')
  declare private inputEl: HTMLInputElement | null

  @query('.nuxy-option-stepper__label--current')
  declare private currentEl: HTMLElement | null

  @query('.nuxy-option-stepper__label--leaving')
  declare private leavingEl: HTMLElement | null

  @query('.nuxy-option-stepper__chevron--prev')
  declare private prevEl: HTMLElement | null

  @query('.nuxy-option-stepper__chevron--next')
  declare private nextEl: HTMLElement | null

  /** Label sliding out, kept until its animation ends. */
  private leaving: string | null = null
  private slideDir: 1 | -1 = 1
  private leaveTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    super()
    this.options = []
    this.value = ''
    this.active = false
    this.direction = null
    this.editable = false
    this.editing = false
    this.placeholder = ''
  }

  private get isEditing(): boolean {
    return this.editable && this.editing
  }

  private get list(): OptionStepperOption[] {
    return parseOptions(this.options)
  }

  private labelOf(value: string | undefined): string {
    return this.list.find((o) => o.value === value)?.label ?? value ?? ''
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    this.leaveTimer = null
    this.leaving = null
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has('value')) return
    const old = changed.get('value') as string | undefined
    if (
      old === undefined ||
      old === this.value ||
      !this.hasUpdated ||
      getAnimationsMode() === 'off'
    ) {
      return
    }
    const list = this.list
    this.slideDir =
      this.direction === 1 || this.direction === -1
        ? this.direction
        : stepDirection(
            list.findIndex((o) => o.value === old),
            list.findIndex((o) => o.value === this.value),
            list.length
          )
    // No slide under an open input.
    if (!this.isEditing) this.leaving = this.labelOf(old)
  }

  protected updated(changed: PropertyValues<this>): void {
    if (changed.has('value') && this.leaving !== null) this.slide()
    if ((changed.has('editing') || changed.has('editable')) && this.isEditing) {
      const input = this.inputEl
      if (input) {
        input.value = this.value
        input.focus()
        input.select()
      }
    }
  }

  private emit(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }))
  }

  /** Set after Enter / Escape, so the blur that follows does not commit again. */
  private settled = false

  private onInputKeydown = (e: KeyboardEvent): void => {
    const input = e.currentTarget as HTMLInputElement
    if (e.key === 'Enter') {
      // Not stopped: Ctrl+Enter still reaches the shell's actions after the commit.
      this.settled = true
      this.emit('nuxy-option-stepper-commit', { value: input.value })
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      this.settled = true
      this.emit('nuxy-option-stepper-cancel')
    }
  }

  private onInputFocus = (): void => {
    this.settled = false
  }

  private onInputBlur = (e: FocusEvent): void => {
    if (this.settled || !this.isEditing) return
    this.emit('nuxy-option-stepper-commit', { value: (e.currentTarget as HTMLInputElement).value })
  }

  private slide(): void {
    const dir = this.slideDir
    const timing: KeyframeAnimationOptions = { duration: SLIDE_MS, easing: SLIDE_EASE }
    animate(
      this.currentEl,
      [
        { transform: `translateX(${dir * 70}%)`, opacity: 0, filter: 'blur(2px)' },
        { transform: 'translateX(0)', opacity: 1, filter: 'blur(0)' },
      ],
      timing,
      { reduced: 'fade' }
    )
    animate(
      this.leavingEl,
      [
        { transform: 'translateX(0)', opacity: 1, filter: 'blur(0)' },
        { transform: `translateX(${-dir * 70}%)`, opacity: 0, filter: 'blur(2px)' },
      ],
      timing,
      { reduced: 'fade' }
    )
    animate(
      dir > 0 ? this.nextEl : this.prevEl,
      [
        { transform: 'translateX(0)' },
        { transform: `translateX(${dir * 3}px)` },
        { transform: 'translateX(0)' },
      ],
      timing,
      { reduced: 'skip' }
    )
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    const settleMs = getAnimationsMode() === 'reduced' ? Motion.duration.fast : SLIDE_MS
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null
      this.leaving = null
      this.requestUpdate()
    }, settleMs)
  }

  private step(dir: 1 | -1): void {
    const list = this.list
    if (list.length === 0) return
    const at = list.findIndex((o) => o.value === this.value)
    const next = list[(((at < 0 ? 0 : at + dir) % list.length) + list.length) % list.length]
    this.emit('nuxy-option-stepper-change', { value: next.value, direction: dir })
  }

  render(): TemplateResult {
    return html`
      <button
        class="nuxy-option-stepper__chevron nuxy-option-stepper__chevron--prev"
        tabindex="-1"
        aria-hidden="true"
        @click=${() => this.step(-1)}
      >
        <nuxy-icon name="chevron-left" size="14" opacity="1" stroke-width="2"></nuxy-icon>
      </button>
      <span
        class="nuxy-option-stepper__viewport"
        aria-live="polite"
        data-slide=${this.leaving !== null ? String(this.slideDir) : nothing}
      >
        ${this.list.map(
          (o) =>
            html`<span
              class="nuxy-option-stepper__label nuxy-option-stepper__label--sizer"
              aria-hidden="true"
              >${o.label}</span
            >`
        )}
        ${this.leaving !== null
          ? html`<span
              class="nuxy-option-stepper__label nuxy-option-stepper__label--leaving"
              aria-hidden="true"
              >${this.leaving}</span
            >`
          : nothing}
        ${this.isEditing
          ? html`<input
              class="nuxy-option-stepper__input"
              type="text"
              spellcheck="false"
              placeholder=${this.placeholder || nothing}
              @keydown=${this.onInputKeydown}
              @focus=${this.onInputFocus}
              @blur=${this.onInputBlur}
            />`
          : html`<span
              class="nuxy-option-stepper__label nuxy-option-stepper__label--current"
              title=${this.labelOf(this.value)}
              >${this.labelOf(this.value)}</span
            >`}
      </span>
      <button
        class="nuxy-option-stepper__chevron nuxy-option-stepper__chevron--next"
        tabindex="-1"
        aria-hidden="true"
        @click=${() => this.step(1)}
      >
        <nuxy-icon name="chevron-right" size="14" opacity="1" stroke-width="2"></nuxy-icon>
      </button>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-option-stepper': NuxyOptionStepperElement
  }
}
