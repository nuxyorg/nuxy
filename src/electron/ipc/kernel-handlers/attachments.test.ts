import { describe, it, expect, vi } from 'vitest'

const saveAttachment = vi.hoisted(() => vi.fn())

vi.mock('../../attachments/store.js', () => ({ saveAttachment }))

import { attachmentHandlers, ATTACHMENTS_SAVE_CHANNEL } from './attachments.js'

describe('attachmentHandlers', () => {
  it('exposes attachments:save', () => {
    expect(ATTACHMENTS_SAVE_CHANNEL).toBe('attachments:save')
    expect(Object.keys(attachmentHandlers)).toEqual(['attachments:save'])
  })

  it('delegates to the attachment store', async () => {
    saveAttachment.mockResolvedValue({ success: true, data: { sha1: 'x' } })
    const res = await attachmentHandlers['attachments:save']({ clipboard: true })
    expect(saveAttachment).toHaveBeenCalledWith({ clipboard: true })
    expect(res).toEqual({ success: true, data: { sha1: 'x' } })
  })
})
