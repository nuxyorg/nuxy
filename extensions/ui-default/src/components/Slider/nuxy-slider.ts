import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

@customElement('nuxy-slider')
export class NuxySliderElement extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      width: 100%;
    }

    .nuxy-slider__track-wrapper {
      position: relative;
      height: 20px;
      display: flex;
      align-items: center;
    }

    .nuxy-slider__input {
      width: 100%;
      height: 4px;
      -webkit-appearance: none;
      appearance: none;
      background: transparent;
      outline: none;
      cursor: pointer;
      position: relative;
      z-index: 1;
    }

    .nuxy-slider__input::-webkit-slider-runnable-track {
      height: 4px;
      border-radius: var(--radius-xs);
      background: linear-gradient(
        to right,
        var(--control-accent) 0 var(--nuxy-slider-fill, 0%),
        var(--syntax-comment) var(--nuxy-slider-fill, 0%) 100%
      );
    }

    .nuxy-slider__input::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--control-accent);
      cursor: pointer;
      margin-top: -6px;
      transition: transform var(--motion-transform-duration) var(--motion-ease-standard);
    }

    .nuxy-slider__input::-webkit-slider-thumb:hover {
      transform: scale(1.2);
    }

    .nuxy-slider__input::-moz-range-track {
      height: 4px;
      border-radius: var(--radius-xs);
      background: linear-gradient(
        to right,
        var(--control-accent) 0 var(--nuxy-slider-fill, 0%),
        var(--syntax-comment) var(--nuxy-slider-fill, 0%) 100%
      );
    }

    .nuxy-slider__input::-moz-range-thumb {
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--control-accent);
      border: none;
      cursor: pointer;
    }

    .nuxy-slider__input::-moz-range-progress {
      height: 4px;
      border-radius: var(--radius-xs);
      background: var(--control-accent);
    }

    .nuxy-slider__labels {
      display: flex;
      justify-content: space-between;
      font-size: var(--font-xs);
      color: var(--text-muted);
    }

    .nuxy-slider__value {
      font-size: var(--font-sm);
      color: var(--control-accent);
      font-variant-numeric: tabular-nums;
    }

    :host([disabled]) .nuxy-slider__input {
      opacity: 0.4;
      cursor: not-allowed;
    }
  `

  @property({ type: Number })
  declare min: number
  @property({ type: Number })
  declare max: number
  @property({ type: Number })
  declare step: number
  @property({ type: Boolean, reflect: true })
  declare disabled: boolean
  @property({ attribute: 'show-value', type: Boolean })
  declare showValue: boolean
  @property({ attribute: 'show-labels', type: Boolean })
  declare showLabels: boolean
  @property({ type: String })
  declare id: string

  /**
   * Current value. Reactive (attribute `value` or property), so programmatic
   * updates always apply — including after the user dragged the thumb.
   */
  @property({ type: Number })
  declare value: number | undefined
  @property({ attribute: 'default-value', type: Number })
  declare defaultValue: number | undefined

  private getCurrent(): number {
    const v = this.value ?? this.defaultValue
    return typeof v === 'number' && Number.isFinite(v) ? v : 0
  }

  private clamp(value: number): number {
    const min = this.min
    const max = this.max
    if (typeof min === 'number' && value < min) value = min
    if (typeof max === 'number' && value > max) value = max
    return value
  }

  /** Filled share of the track (0–100%), drives the accent-coloured left side. */
  private fillPercent(current: number): string {
    const min = typeof this.min === 'number' && Number.isFinite(this.min) ? this.min : 0
    const max = typeof this.max === 'number' && Number.isFinite(this.max) ? this.max : 100
    if (max <= min) return '0%'
    const ratio = Math.min(1, Math.max(0, (current - min) / (max - min)))
    return `${Number((ratio * 100).toFixed(4))}%`
  }

  private onInput(e: Event): void {
    if (this.disabled) return
    const input = e.target as HTMLInputElement
    const next = this.clamp(Number(input.value))
    // Keep the property in sync with the DOM so Lit's committed `.value`
    // matches what the user sees and later programmatic updates are applied.
    this.value = next
    this.dispatchEvent(
      new CustomEvent('nuxy-slider-change', { detail: { value: next }, bubbles: true })
    )
  }

  render(): TemplateResult {
    const min = this.min
    const max = this.max
    const step = this.step
    const disabled = this.disabled
    const showValue = this.showValue
    const showLabels = this.showLabels
    const current = this.getCurrent()
    const inputId = this.id || undefined

    return html`
      <span class="nuxy-slider__value" ?hidden=${!showValue}>${current}</span>
      <div class="nuxy-slider__track-wrapper">
        <input
          type="range"
          class="nuxy-slider__input"
          style=${`--nuxy-slider-fill: ${this.fillPercent(current)}`}
          min=${min ?? nothing}
          max=${max ?? nothing}
          step=${step ?? nothing}
          .value=${String(current)}
          ?disabled=${disabled}
          aria-valuemin=${min}
          aria-valuemax=${max}
          aria-valuenow=${current}
          id=${inputId ?? nothing}
          @input=${this.onInput}
        />
      </div>
      <div class="nuxy-slider__labels" ?hidden=${!showLabels}>
        ${showLabels ? html`<span>${min}</span><span>${max}</span>` : nothing}
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-slider': NuxySliderElement
  }
}
