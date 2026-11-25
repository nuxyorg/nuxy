/**
 * Centered confirm / add panel shared by tools that park an external action
 * (magnet add, download queue, …) until the user picks Add or Discard.
 *
 * Not a custom element: callers spread {@link confirmPanelStyles} into their
 * Lit `static styles` and call {@link renderConfirmPanel} from `render()`.
 * Focused button index is owned by the tool controller (← → + Enter).
 */
import { html, css, nothing, type CSSResult, type TemplateResult } from '@nuxyorg/core'

export interface ConfirmPanelItem {
  title: string
  detail?: string
}

export interface ConfirmPanelOptions {
  /** `nuxy-icon` name; omit to hide the icon. */
  icon?: string
  title: string
  items: ConfirmPanelItem[]
  primaryLabel: string
  secondaryLabel: string
  /** `0` = primary (Add), `1` = secondary (Discard). */
  focusedIndex: 0 | 1
  disabled?: boolean
  hint?: string
  error?: string | null
  status?: string | null
  onPrimary: () => void
  onSecondary: () => void
}

export const confirmPanelStyles: CSSResult = css`
  .nuxy-confirm-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
    text-align: center;
    align-items: center;
    max-width: 420px;
    width: 100%;
    box-sizing: border-box;
  }

  .nuxy-confirm-panel__icon {
    display: flex;
    color: var(--control-accent, var(--omnibar-accent));
    margin-bottom: var(--space-1);
  }

  .nuxy-confirm-panel__items {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    width: 100%;
    max-width: 360px;
  }

  .nuxy-confirm-panel__item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-md, 8px);
    background: var(--surface-raised, rgba(255, 255, 255, 0.04));
    text-align: left;
  }

  .nuxy-confirm-panel__item-title {
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .nuxy-confirm-panel__actions {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    margin-top: var(--space-2);
  }

  .nuxy-confirm-panel__btn {
    appearance: none;
    margin: 0;
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius-md);
    border: 1px solid var(--syntax-comment);
    background: transparent;
    color: var(--syntax-variable);
    font: inherit;
    font-size: var(--font-sm);
    font-weight: 600;
    cursor: pointer;
    min-width: 7.5rem;
  }

  .nuxy-confirm-panel__btn:hover:not(:disabled) {
    background: var(--surface-raised, rgba(255, 255, 255, 0.06));
  }

  .nuxy-confirm-panel__btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .nuxy-confirm-panel__btn--active {
    border-color: var(--control-accent, var(--omnibar-accent));
    background: color-mix(in srgb, var(--control-accent, var(--omnibar-accent)) 18%, transparent);
    color: var(--control-accent, var(--omnibar-accent));
  }

  .nuxy-confirm-panel__btn--danger.nuxy-confirm-panel__btn--active {
    border-color: var(--color-danger, var(--syntax-invalid));
    background: color-mix(in srgb, var(--color-danger, var(--syntax-invalid)) 16%, transparent);
    color: var(--color-danger, var(--syntax-invalid));
  }
`

export function renderConfirmPanel(options: ConfirmPanelOptions): TemplateResult {
  const {
    icon,
    title,
    items,
    primaryLabel,
    secondaryLabel,
    focusedIndex,
    disabled = false,
    hint,
    error,
    status,
    onPrimary,
    onSecondary,
  } = options

  return html`
    <div class="nuxy-confirm-panel">
      ${icon
        ? html`<span class="nuxy-confirm-panel__icon" aria-hidden="true">
            <nuxy-icon name=${icon} size="28" opacity="1"></nuxy-icon>
          </span>`
        : nothing}
      <nuxy-text size="sm" bold>${title}</nuxy-text>
      ${items.length > 0
        ? html`<div class="nuxy-confirm-panel__items">
            ${items.map(
              (item) => html`
                <div class="nuxy-confirm-panel__item">
                  <nuxy-text class="nuxy-confirm-panel__item-title" size="sm" bold
                    >${item.title}</nuxy-text
                  >
                  ${item.detail
                    ? html`<nuxy-text size="xs" variant="muted" mono>${item.detail}</nuxy-text>`
                    : nothing}
                </div>
              `
            )}
          </div>`
        : nothing}
      ${error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing}
      <div class="nuxy-confirm-panel__actions" role="group" aria-label=${primaryLabel}>
        <button
          type="button"
          class="nuxy-confirm-panel__btn ${focusedIndex === 0
            ? 'nuxy-confirm-panel__btn--active'
            : ''}"
          ?disabled=${disabled}
          @click=${onPrimary}
        >
          ${primaryLabel}
        </button>
        <button
          type="button"
          class="nuxy-confirm-panel__btn nuxy-confirm-panel__btn--danger ${focusedIndex === 1
            ? 'nuxy-confirm-panel__btn--active'
            : ''}"
          ?disabled=${disabled}
          @click=${onSecondary}
        >
          ${secondaryLabel}
        </button>
      </div>
      ${status
        ? html`<nuxy-text size="xs" variant="muted">${status}</nuxy-text>`
        : hint
          ? html`<nuxy-text size="xs" variant="muted">${hint}</nuxy-text>`
          : nothing}
    </div>
  `
}
