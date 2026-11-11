import type { IpcResult } from '@nuxyorg/core'
import { saveAttachment } from '../../attachments/store.js'

/** Kernel channel that stores an omnibar attachment (data URL, file path or clipboard). */
export const ATTACHMENTS_SAVE_CHANNEL = 'attachments:save'

type Handler = (payload: unknown) => IpcResult | Promise<IpcResult>

export const attachmentHandlers: Record<string, Handler> = {
  [ATTACHMENTS_SAVE_CHANNEL]: (payload) => saveAttachment(payload),
}
