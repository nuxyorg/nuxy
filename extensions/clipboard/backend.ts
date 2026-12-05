import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ClipboardItem, AddHistoryItemInput } from './types.ts'
import { sortHistory, createHistoryItem } from './utils/history.ts'

export function register(core: CoreContext): void {
  core.registry.registerTool({
    name: 'clipboard',
  })

  let history: ClipboardItem[] = []
  /** Bumped on every change, so a polling frontend can skip unchanged histories. */
  let revision = 0
  let lastText = ''
  let lastImage: string | null = null
  /** `imageSignature` of the image last read; null when the clipboard held none. */
  let lastImageSig: string | null = null

  function setHistory(next: ClipboardItem[]): void {
    history = next
    revision++
  }

  /**
   * The clipboard image, read only when its signature changed since the last read:
   * `readImage` encodes the whole image, far too costly for every poll tick.
   * Returns `undefined` when the image is the one already read.
   */
  async function readChangedImage(): Promise<string | null | undefined> {
    const sig = await core.clipboard.imageSignature()
    if (sig === null) {
      lastImageSig = null
      return null
    }
    if (sig === lastImageSig) return undefined
    lastImageSig = sig
    return core.clipboard.readImage()
  }

  async function init(): Promise<void> {
    try {
      const stored = await core.storage.read<ClipboardItem[]>('history.json')
      setHistory(Array.isArray(stored) ? stored : [])
      core.logger.info(`Loaded ${history.length} clipboard history item(s) from storage.`)
    } catch (err) {
      core.logger.error('Failed to read clipboard history from storage, initializing empty.', err)
      setHistory([])
    }

    setHistory(sortHistory(history))

    try {
      // A password manager's secret is never recorded, not even at startup.
      const initial = await core.clipboard.readTextInfo()
      if (initial.concealed) return startPolling()
      lastText = initial.text || ''
      const storeImages = (await core.settings.read<boolean>('storeImages')) ?? true
      lastImage = storeImages ? ((await readChangedImage()) ?? null) : null
      if (history.length === 0) {
        if (lastImage) {
          await addHistoryItem({ text: lastText || 'Image', image: lastImage })
        } else if (lastText && lastText.trim()) {
          await addHistoryItem({ text: lastText })
        }
      }
    } catch (err) {
      core.logger.error('Failed to read initial system clipboard.', err)
    }
    startPolling()
  }

  function startPolling(): void {
    const monitorTick = async (): Promise<void> => {
      try {
        const storeImages = (await core.settings.read<boolean>('storeImages')) ?? true
        const { text: currentText, concealed } = await core.clipboard.readTextInfo()
        // undefined: the same image as before is still on the clipboard.
        const image = concealed ? null : storeImages ? await readChangedImage() : null

        if (concealed) {
          // A password manager's secret: never recorded. Forget what was read last,
          // so the same text or image copied back afterwards is recorded again.
          lastText = ''
          lastImage = null
          lastImageSig = null
        } else if (image === undefined) {
          // The image read last is still on the clipboard: nothing new.
        } else if (image) {
          if (image !== lastImage) {
            lastImage = image
            lastText = currentText
            await addHistoryItem({ text: currentText || 'Image', image })
          }
        } else if (currentText && currentText.trim() && currentText !== lastText) {
          lastText = currentText
          lastImage = null
          await addHistoryItem({ text: currentText })
        }
      } catch (err) {
        core.logger.silly('Error reading clipboard in poll loop', err)
      }

      let pollDelay = 1000
      try {
        const pollInterval = await core.settings.read<number>('pollIntervalMs')
        if (pollInterval) pollDelay = pollInterval
      } catch {
        // keep default delay
      }
      setTimeout(monitorTick, pollDelay)
    }

    setTimeout(monitorTick, 1000)
  }

  async function addHistoryItem(input: AddHistoryItemInput): Promise<void> {
    const newItem = createHistoryItem(input)

    const merged = [
      newItem,
      ...history.filter((i) => {
        if (input.image) return i.image !== input.image
        return i.text !== input.text
      }),
    ]

    const maxHistoryItems = (await core.settings.read<number>('maxHistoryItems')) ?? 100
    const pinned = merged.filter((i) => i.pinned)
    const unpinned = merged.filter((i) => !i.pinned)
    setHistory(sortHistory([...pinned, ...unpinned.slice(0, maxHistoryItems)]))

    try {
      await core.storage.write('history.json', history)
    } catch (err) {
      core.logger.error('Failed to write clipboard history to storage.', err)
    }
  }

  async function persistAfterMutation(): Promise<void> {
    try {
      await core.storage.write('history.json', history)
    } catch (err) {
      core.logger.error('Failed to persist clipboard history.', err)
    }
  }

  core.ipc.handle('getHistory', async (): Promise<ClipboardItem[]> => history)

  /**
   * For polling: the history only when it changed since `revision` (images make it
   * megabytes; sending it every second while the tool is open churned memory).
   */
  core.ipc.handle(
    'getHistoryIfChanged',
    async (payload: unknown): Promise<{ revision: number; items: ClipboardItem[] | null }> => {
      const known = (payload as { revision?: unknown } | null)?.revision
      return { revision, items: known === revision ? null : history }
    }
  )

  core.ipc.handle('getPollIntervalMs', async (): Promise<number> => {
    const pollInterval = await core.settings.read<number>('pollIntervalMs')
    return pollInterval && pollInterval > 0 ? pollInterval : 1000
  })

  core.ipc.handle('clearHistory', async (): Promise<ClipboardItem[]> => {
    setHistory(history.filter((i) => i.pinned))
    await persistAfterMutation()
    return history
  })

  core.ipc.handle('pinItem', async (payload: unknown): Promise<ClipboardItem[]> => {
    const item = history.find((i) => i.id === (payload as string))
    if (item) {
      item.pinned = true
      setHistory(sortHistory(history))
      await persistAfterMutation()
    }
    return history
  })

  core.ipc.handle('unpinItem', async (payload: unknown): Promise<ClipboardItem[]> => {
    const item = history.find((i) => i.id === (payload as string))
    if (item) {
      item.pinned = false
      setHistory(sortHistory(history))
      await persistAfterMutation()
    }
    return history
  })

  core.ipc.handle('deleteItem', async (payload: unknown): Promise<ClipboardItem[]> => {
    setHistory(history.filter((item) => item.id !== (payload as string)))
    await persistAfterMutation()
    return history
  })

  core.ipc.handle('checkFile', async (payload: unknown): Promise<boolean> => {
    return core.fs.fileExists(payload as string)
  })

  core.ipc.handle('copyFile', async (payload: unknown): Promise<ClipboardItem[]> => {
    const found = history.find((item) => item.id === (payload as string))
    if (!found) return history
    const path = found.text?.trim()
    if (!path) return history
    const exists = await core.fs.fileExists(path)
    if (!exists) throw new Error(`File not found: ${path}`)
    await core.clipboard.writeFiles([path])
    found.copiedAt = new Date().toISOString()
    setHistory([found, ...history.filter((item) => item.id !== found.id)])
    await core.storage.write('history.json', history)
    return history
  })

  core.ipc.handle('copyItem', async (payload: unknown): Promise<ClipboardItem[]> => {
    const found = history.find((item) => item.id === (payload as string))
    if (found) {
      try {
        if (found.image && core.clipboard.writeImage) {
          await core.clipboard.writeImage(found.image)
          lastImage = found.image
          lastText = found.text || ''
        } else {
          await core.clipboard.writeText(found.text)
          lastText = found.text
          lastImage = null
        }
        found.copiedAt = new Date().toISOString()
        setHistory(sortHistory([found, ...history.filter((item) => item.id !== found.id)]))
        await core.storage.write('history.json', history)
      } catch (err) {
        core.logger.error(`Failed to copy item "${found.id}" to clipboard.`, err)
      }
    }
    return history
  })

  void init()
}
