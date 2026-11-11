import { html, nothing } from '@nuxyorg/core'
import type { QueryAttachment } from '@nuxyorg/core'
import { attachmentLabel, attachmentThumbUrl } from './utils/attachments.ts'

/**
 * Omnibar attachment chips (24px thumbnail + dimensions), rendered left of the input.
 * `selected` highlights the last chip (Backspace on empty text; a second Backspace removes it).
 */
export function renderAttachmentChips(attachments: QueryAttachment[], selected: boolean) {
  if (attachments.length === 0) return nothing
  const last = attachments.length - 1
  return attachments.map(
    (a, i) => html`
      <span
        class="nuxy-shell-omni-bar__chip"
        data-selected=${selected && i === last ? 'true' : 'false'}
        title=${a.path}
      >
        <img
          class="nuxy-shell-omni-bar__chip-thumb"
          src=${attachmentThumbUrl(a)}
          alt=""
          width="24"
          height="24"
          draggable="false"
        />
        <span class="nuxy-shell-omni-bar__chip-label">${attachmentLabel(a)}</span>
      </span>
    `
  )
}
