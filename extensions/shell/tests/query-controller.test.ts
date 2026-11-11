import { describe, it, expect, beforeEach } from 'vitest'
import { makeHost } from './helpers.ts'

describe('QueryController', () => {
  let QueryController: typeof import('../controllers/query-controller.ts').QueryController

  beforeEach(async () => {
    ;({ QueryController } = await import('../controllers/query-controller.ts'))
  })

  it('registers itself with the host on construction', () => {
    const host = makeHost()
    new QueryController(host)
    expect(host.addController).toHaveBeenCalledWith(expect.any(Object))
  })

  it('initializes query and savedQuery to empty string', () => {
    const host = makeHost()
    const ctrl = new QueryController(host)
    expect(ctrl.query).toBe('')
    expect(ctrl.savedQuery).toBe('')
  })

  it('setQuery updates query and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new QueryController(host)
    ctrl.setQuery('hello')
    expect(ctrl.query).toBe('hello')
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('setSavedQuery updates savedQuery and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new QueryController(host)
    ctrl.setSavedQuery('world')
    expect(ctrl.savedQuery).toBe('world')
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('handleChange sets both query and savedQuery and calls requestUpdate once', () => {
    const host = makeHost()
    const ctrl = new QueryController(host)
    ctrl.handleChange('search term')
    expect(ctrl.query).toBe('search term')
    expect(ctrl.savedQuery).toBe('search term')
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('reset clears query and savedQuery to empty string', () => {
    const host = makeHost()
    const ctrl = new QueryController(host)
    ctrl.handleChange('some query')
    host.requestUpdate.mockClear()
    ctrl.reset()
    expect(ctrl.query).toBe('')
    expect(ctrl.savedQuery).toBe('')
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  describe('attachments', () => {
    const att = (sha1: string) => ({
      kind: 'image' as const,
      path: `/c/${sha1}.png`,
      mime: 'image/png',
      width: 1,
      height: 1,
      size: 1,
      sha1,
    })

    it('starts with no attachments and no selected chip', () => {
      const ctrl = new QueryController(makeHost())
      expect(ctrl.attachments).toEqual([])
      expect(ctrl.attachmentSelected).toBe(false)
    })

    it('addAttachment appends, dedupes by sha1 and caps the list', () => {
      const ctrl = new QueryController(makeHost())
      ctrl.addAttachment(att('a'))
      ctrl.addAttachment(att('a'))
      expect(ctrl.attachments.map((a) => a.sha1)).toEqual(['a'])
      for (const id of ['b', 'c', 'd', 'e']) ctrl.addAttachment(att(id))
      expect(ctrl.attachments.map((a) => a.sha1)).toEqual(['b', 'c', 'd', 'e'])
    })

    it('removeLastAttachment drops the last chip and clears the selection', () => {
      const ctrl = new QueryController(makeHost())
      ctrl.addAttachment(att('a'))
      ctrl.addAttachment(att('b'))
      ctrl.setAttachmentSelected(true)
      ctrl.removeLastAttachment()
      expect(ctrl.attachments.map((a) => a.sha1)).toEqual(['a'])
      expect(ctrl.attachmentSelected).toBe(false)
    })

    it('setAttachmentSelected is ignored without attachments', () => {
      const ctrl = new QueryController(makeHost())
      ctrl.setAttachmentSelected(true)
      expect(ctrl.attachmentSelected).toBe(false)
    })

    it('reset clears the text and the attachments', () => {
      const ctrl = new QueryController(makeHost())
      ctrl.handleChange('q')
      ctrl.addAttachment(att('a'))
      ctrl.setAttachmentSelected(true)
      ctrl.reset()
      expect(ctrl.query).toBe('')
      expect(ctrl.attachments).toEqual([])
      expect(ctrl.attachmentSelected).toBe(false)
    })

    it('clearAttachments keeps the text', () => {
      const ctrl = new QueryController(makeHost())
      ctrl.handleChange('q')
      ctrl.addAttachment(att('a'))
      ctrl.clearAttachments()
      expect(ctrl.query).toBe('q')
      expect(ctrl.attachments).toEqual([])
    })

    it('uses the host store when present', async () => {
      const { createStore } = await import('@nuxyorg/extension-sdk')
      const host = makeHost() as any
      host.store = createStore({
        query: '',
        savedQuery: '',
        attachments: [],
        attachmentSelected: false,
      })
      const ctrl = new QueryController(host)
      ctrl.addAttachment(att('a'))
      expect(host.store.getState().attachments.map((a: any) => a.sha1)).toEqual(['a'])
      ctrl.reset()
      expect(host.store.getState().attachments).toEqual([])
    })
  })
})
