import type { QueryAttachment, ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { setToolSearchPlaceholder, BaseExtensionController } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import type { ChatMessage, OllamaConfig, OllamaWireMessage } from './types.ts'
import { invoke } from './utils/ipc.ts'
import { attachmentThumbUrl, parseAskDeeplink } from './utils/vision.ts'

const EXT_ID = 'com.nuxy.ollama'
const DEFAULT_HOST = 'http://localhost:11434'

export interface OllamaState {
  messages: ChatMessage[]
  models: string[]
  selectedModel: string
  loading: boolean
  error: string | null
  queuedMessage: string | null
  query: string
  /** Omnibar images waiting to be sent with the next user message (thumbnail above the input). */
  pendingImages: QueryAttachment[]
  /** The active model can't see images: alert + vision model picker. */
  visionAlert: boolean
  /** Installed models whose `/api/show` capabilities include `vision`. */
  visionModels: string[]
  pickerIndex: number
  /** Vision model picked for this conversation only (not saved to settings). */
  visionModel: string | null
}

/** `/api/chat` messages: UI-only fields (model, thumbs) stripped. */
export function toWireMessage(m: ChatMessage): OllamaWireMessage {
  return m.images?.length
    ? { role: m.role, content: m.content, images: m.images }
    : { role: m.role, content: m.content }
}

/** History is kept small: base64 images are not persisted (thumbnails are). */
function withoutImages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => {
    if (!m.images) return m
    const { images: _images, ...rest } = m
    void _images
    return rest
  })
}

export class OllamaController extends BaseExtensionController<OllamaState> {
  private abortController: AbortController | null = null
  private queuedText: string | null = null
  private prevQuery = ''
  /** Resolves once config, history and models are loaded. */
  private ready: Promise<void> = Promise.resolve()
  private attachmentKey: string[] = []
  /** Send the omnibar text as soon as the image can be sent. */
  private autoSubmit = false
  private visionGeneration = 0
  private lastAsk: string | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        messages: [],
        models: [],
        selectedModel: '',
        loading: false,
        error: null,
        queuedMessage: null,
        query: '',
        pendingImages: [],
        visionAlert: false,
        visionModels: [],
        pickerIndex: 0,
        visionModel: null,
      },
      onUpdate
    )
  }

  connect(): void {
    if (!window.core?.ipc) return
    this.syncSearchPlaceholder()
    this.bindKeyboard()

    this.ready = Promise.all([
      invoke<OllamaConfig>('getConfig').catch((err) => {
        logCaughtError(EXT_ID, err, 'getConfig')
        return null
      }),
      invoke<ChatMessage[]>('history:load').catch((err) => {
        logCaughtError(EXT_ID, err, 'history:load')
        return [] as ChatMessage[]
      }),
      invoke<string[]>('models').catch((err) => {
        logCaughtError(EXT_ID, err, 'models')
        return [] as string[]
      }),
    ]).then(([cfg, history, models]) => {
      const list = Array.isArray(models) ? models : []
      const savedModel = cfg?.model ?? ''
      const activeModel = savedModel && list.includes(savedModel) ? savedModel : (list[0] ?? '')
      this.store.setState({
        models: list,
        selectedModel: activeModel,
        messages: Array.isArray(history) && history.length > 0 ? history : this.state.messages,
      })
      window.core?.shell?.refreshShellActions()
    })
  }

  disconnect(): void {
    this.visionGeneration++
    this.autoSubmit = false
    this.abortController?.abort()
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
    window.core?.shell?.registerShellActions(null)
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'empty.hint')
  }

  setQuery(query: string): void {
    if (query === this.prevQuery) return
    this.prevQuery = query
    this.store.setState({ query })
  }

  setSelectedModel(model: string): void {
    this.store.setState({ selectedModel: model, visionModel: null })
    window.core?.shell?.refreshShellActions()
    if (this.state.pendingImages.length) void this.checkVision()
  }

  /** Model used for the next request: the per-conversation vision pick, else the selected one. */
  get activeModel(): string {
    return this.state.visionModel ?? this.state.selectedModel
  }

  // ── Vision ────────────────────────────────────────────────────────────────

  /**
   * Omnibar attachments (`NuxyToolElement.attachments`). Images are sent with
   * the next user message. On `handoff` (the tool was opened with them from
   * the shell) omnibar text is sent right away, once the model is known to
   * support images; an image pasted inside the chat waits for Enter.
   */
  setAttachments(
    list: QueryAttachment[] | null | undefined,
    options: { handoff?: boolean } = {}
  ): void {
    const images = (list ?? []).filter((a) => a?.kind === 'image')
    const key = images.map((a) => a.path)
    if (
      key.length === this.attachmentKey.length &&
      key.every((k, i) => k === this.attachmentKey[i])
    ) {
      return
    }
    this.attachmentKey = key
    if (images.length === 0) {
      this.autoSubmit = false
      this.visionGeneration++
      this.store.setState({ pendingImages: [], visionAlert: false })
      return
    }
    this.autoSubmit = Boolean(options.handoff) && this.state.query.trim().length > 0
    this.store.setState({ pendingImages: images })
    void this.checkVision()
  }

  /** `/api/show` capability check for the active model; shows the picker when it lacks vision. */
  async checkVision(): Promise<void> {
    const generation = ++this.visionGeneration
    await this.ready
    if (generation !== this.visionGeneration) return
    const model = this.activeModel
    const caps = await invoke<string[]>('capabilities', { model }).catch((err) => {
      logCaughtError(EXT_ID, err, 'capabilities')
      return [] as string[]
    })
    if (generation !== this.visionGeneration || this.state.pendingImages.length === 0) return
    if (Array.isArray(caps) && caps.includes('vision')) {
      this.store.setState({ visionAlert: false })
      this.maybeAutoSubmit()
      return
    }
    const models = await invoke<string[]>('visionModels').catch((err) => {
      logCaughtError(EXT_ID, err, 'visionModels')
      return [] as string[]
    })
    if (generation !== this.visionGeneration) return
    this.store.setState({
      visionAlert: true,
      visionModels: Array.isArray(models) ? models : [],
      pickerIndex: 0,
    })
  }

  private maybeAutoSubmit(): void {
    if (!this.autoSubmit) return
    this.autoSubmit = false
    if (this.state.query.trim()) void this.handleSend()
  }

  /** Uses `model` for this conversation only (not written to settings). */
  pickVisionModel(model: string): void {
    this.visionGeneration++
    this.store.setState({ visionModel: model, visionAlert: false })
    window.core?.shell?.refreshShellActions()
    this.maybeAutoSubmit()
  }

  movePicker(delta: number): void {
    const max = Math.max(0, this.state.visionModels.length - 1)
    const next = Math.min(Math.max(this.state.pickerIndex + delta, 0), max)
    this.store.setState({ pickerIndex: next })
  }

  /** Drops the image and carries on as a text chat. */
  dismissVision(): void {
    this.visionGeneration++
    this.autoSubmit = false
    this.store.setState({ pendingImages: [], visionAlert: false })
  }

  /** `nuxy://com.nuxy.ollama/ask?q=…` arrives as committedQuery: put the text in the omnibar. */
  handleCommittedQuery(committed: string): void {
    const text = parseAskDeeplink(committed)
    if (!text || text === this.lastAsk) return
    this.lastAsk = text
    window.core?.shell?.controlOmniBar({ type: 'set', value: text })
  }

  /**
   * Re-fetches the model list from Ollama (e.g. after pulling a new model
   * while the app is open) and falls back to the first available model if
   * the currently selected one no longer exists.
   */
  async refreshModels(): Promise<void> {
    const list = await invoke<string[]>('models').catch((err) => {
      logCaughtError(EXT_ID, err, 'models')
      return [] as string[]
    })
    const models = Array.isArray(list) ? list : []
    const selectedModel = models.includes(this.state.selectedModel)
      ? this.state.selectedModel
      : (models[0] ?? '')
    this.store.setState({ models, selectedModel })
    window.core?.shell?.refreshShellActions()
  }

  async handleSend(overrideText?: string): Promise<void> {
    const text = overrideText ?? this.state.query.trim()
    if (!text || this.state.loading) return
    const pending = this.state.pendingImages
    // Images can't go to a model without vision: the alert's picker decides first.
    if (pending.length > 0 && this.state.visionAlert) return

    if (!overrideText) {
      window.core?.shell?.controlOmniBar('clear')
    }

    let userMessage: ChatMessage = { role: 'user', content: text }
    if (pending.length > 0) {
      this.store.setState({ pendingImages: [] })
      try {
        const images = await Promise.all(
          pending.map((a) => invoke<string>('image:read', { path: a.path }))
        )
        userMessage = {
          ...userMessage,
          images,
          thumbs: pending.map((a) => attachmentThumbUrl(a.path)),
        }
      } catch (err) {
        logCaughtError(EXT_ID, err, 'image:read')
        this.store.setState({ error: (err as Error)?.message ?? String(err) })
        return
      }
    }

    const next: ChatMessage[] = [...this.state.messages, userMessage]
    this.store.setState({ messages: next, error: null })
    await this.streamChat(next)
  }

  /**
   * Regenerates the assistant's reply for the most recent user turn — drops
   * the existing assistant message (if any) without duplicating the user
   * message, then re-streams from Ollama.
   */
  async handleRetry(): Promise<void> {
    const messages = this.state.messages
    if (messages.length === 0) return
    const last = messages[messages.length - 1]
    const index = last?.role === 'assistant' ? messages.length - 1 : messages.length
    await this.handleRetryMessage(index)
  }

  /** Whether Ctrl+R (retry) can run: not loading and a user turn to re-send. */
  get canRetry(): boolean {
    if (this.state.loading) return false
    const messages = this.state.messages
    const base = messages.at(-1)?.role === 'assistant' ? messages.slice(0, -1) : messages
    return base.length > 0 && base[base.length - 1]?.role === 'user'
  }

  /**
   * Copies the most recent message's text to the system clipboard via the
   * renderer's own clipboard access (extensions use `core.clipboard` only
   * from the backend Worker context).
   */
  handleCopyLastMessage(): void {
    this.handleCopyMessage(this.state.messages.length - 1)
  }

  /**
   * Regenerates the assistant reply at `index`, dropping it and any messages
   * after it before re-streaming from the preceding user turn.
   */
  async handleRetryMessage(index: number): Promise<void> {
    if (this.state.loading) return
    const messages = this.state.messages
    const target = messages[index]
    const base =
      target?.role === 'assistant' ? messages.slice(0, index) : messages.slice(0, index + 1)
    if (base.length === 0 || base[base.length - 1]?.role !== 'user') return
    this.store.setState({ messages: base, error: null })
    await this.streamChat(base)
  }

  /** Copies the message at `index` to the system clipboard. */
  handleCopyMessage(index: number): void {
    const msg = this.state.messages[index]
    if (!msg?.content) return
    navigator.clipboard
      .writeText(msg.content)
      .catch((err) => logCaughtError(EXT_ID, err, 'clipboard.writeText'))
  }

  private async streamChat(next: ChatMessage[]): Promise<void> {
    const controller = new AbortController()
    this.abortController = controller
    this.store.setState({ loading: true })

    let assistantContent = ''

    try {
      const sessionModel = this.state.visionModel
      if (!sessionModel && this.state.selectedModel) {
        await invoke('configure', { model: this.state.selectedModel })
      }
      const cfg = await invoke<OllamaConfig>('getConfig')
      const host = cfg?.host ?? DEFAULT_HOST
      const model = sessionModel ?? cfg?.model ?? this.state.selectedModel

      this.store.setState({ messages: [...next, { role: 'assistant', content: '', model }] })

      const response = await fetch(`${host}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: next.map(toWireMessage), stream: true }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const errText = await response.text()
        throw new Error(`Ollama HTTP ${response.status}: ${errText}`)
      }

      const reader = response.body?.getReader()
      if (!reader) throw new Error('Ollama response had no readable body')
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const chunk = JSON.parse(line) as { message?: { content: string } }
            if (chunk.message?.content) {
              assistantContent += chunk.message.content
              const updated = [...this.state.messages]
              const last = updated[updated.length - 1]
              if (last?.role === 'assistant') {
                updated[updated.length - 1] = { ...last, content: assistantContent }
              }
              this.store.setState({ messages: updated })
            }
          } catch {
            // ignore malformed stream chunk
          }
        }
      }

      const finalMessages: ChatMessage[] = [
        ...next,
        { role: 'assistant', content: assistantContent, model },
      ]
      this.store.setState({ messages: finalMessages })
      invoke('history:save', { messages: withoutImages(finalMessages) }).catch((err) =>
        logCaughtError(EXT_ID, err, 'history:save')
      )
    } catch (err) {
      const e = err as Error
      if (e?.name === 'AbortError') {
        if (assistantContent) {
          const model = this.state.messages.at(-1)?.model
          const partial: ChatMessage[] = [
            ...next,
            { role: 'assistant', content: assistantContent, model },
          ]
          this.store.setState({ messages: partial })
          invoke('history:save', { messages: withoutImages(partial) }).catch((err) =>
            logCaughtError(EXT_ID, err, 'history:save')
          )
        } else {
          this.store.setState({ messages: next })
        }
      } else {
        const message = e?.message ?? String(err)
        if (/Ollama HTTP 404/.test(message)) {
          this.store.setState({
            error: this.t.t('error.modelNotFound', { model: this.state.selectedModel }),
          })
          void this.refreshModels()
        } else {
          this.store.setState({ error: message })
        }
        const messages = this.state.messages
        const last = messages[messages.length - 1]
        if (last?.role === 'assistant' && last.content === '') {
          this.store.setState({ messages: messages.slice(0, -1) })
        }
      }
    } finally {
      this.store.setState({ loading: false })
      this.abortController = null
    }
  }

  handleQueue(text: string): void {
    this.queuedText = text
    this.store.setState({ queuedMessage: text })
    window.core?.shell?.controlOmniBar('clear')
  }

  handleAbort(): void {
    this.abortController?.abort()
  }

  handleClearChat(): void {
    this.store.setState({ messages: [], visionModel: null })
    invoke('history:clear').catch((err) => logCaughtError(EXT_ID, err, 'history:clear'))
  }

  getKeyActions(): ShellAction[] {
    return this.buildActions()
  }

  protected onStoreChange(): void {
    const { loading, queuedMessage } = this.state
    if (!loading && this.queuedText) {
      const text = this.queuedText
      this.queuedText = null
      this.store.setState({ queuedMessage: null })
      void this.handleSend(text)
    }
    window.core?.shell?.refreshShellActions()
    void queuedMessage
    super.onStoreChange()
  }

  private buildActions(): ShellAction[] {
    const { loading, query, models } = this.state
    const t = this.t.t

    const actions: ShellAction[] = [
      {
        id: 'ollama-send',
        key: 'Enter',
        label: loading && query.trim().length > 0 ? t('actions.queue') : t('actions.send'),
        hint: '↵',
        activeOn: () => this.state.query.trim().length > 0 && !this.state.visionAlert,
        handler: () => {
          const text = this.state.query.trim()
          if (!text) return
          if (this.state.loading) this.handleQueue(text)
          else void this.handleSend()
        },
      },
      pairedKeyAction({
        id: 'ollama-vision-navigate',
        label: t('vision.pickerTitle'),
        activeOn: () => this.state.visionAlert && this.state.visionModels.length > 1,
        negative: () => this.movePicker(-1),
        positive: () => this.movePicker(1),
      }),
      {
        id: 'ollama-vision-pick',
        key: 'Enter',
        label: t('vision.pick'),
        hint: '↵',
        activeOn: () => this.state.visionAlert && this.state.visionModels.length > 0,
        handler: () => {
          const model = this.state.visionModels[this.state.pickerIndex]
          if (model) this.pickVisionModel(model)
        },
      },
      {
        id: 'ollama-vision-dismiss',
        key: 'Escape',
        label: t('vision.dismiss'),
        breadcrumb: [t('vision.pickerTitle')],
        hint: 'Esc',
        activeOn: () => this.state.visionAlert && !this.state.loading,
        handler: () => this.dismissVision(),
      },
      {
        id: 'ollama-stop',
        key: 'Escape',
        label: t('actions.stop'),
        // A running generation is no screen: the thinking indicator shows it.
        breadcrumb: [],
        hint: 'Esc',
        activeOn: () => this.state.loading,
        handler: () => this.handleAbort(),
      },
      {
        id: 'ollama-clear-history',
        label: t('actions.clearHistory'),
        section: 'actions',
        showInMenu: true,
        handler: () => this.handleClearChat(),
      },
      {
        id: 'ollama-refresh-models',
        label: t('actions.refreshModels'),
        section: 'actions',
        showInMenu: true,
        handler: () => void this.refreshModels(),
      },
      {
        id: 'ollama-copy-last-message',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copyLastMessage'),
        hint: ['⌃', 'C'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.state.messages.length > 0,
        handler: () => this.handleCopyLastMessage(),
      },
      {
        id: 'ollama-retry',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.retry'),
        hint: ['⌃', 'R'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.canRetry,
        handler: () => void this.handleRetry(),
      },
    ]

    if (models.length > 0) {
      actions.push({
        id: 'ollama-models',
        label: t('actions.models'),
        section: 'actions',
        showInMenu: true,
        handler: () => {},
        children: models.map((m) => ({
          id: `ollama-select-model-${m}`,
          label: m,
          handler: () => this.setSelectedModel(m),
        })),
      })
    }

    return actions
  }

  private bindKeyboard(): void {
    window.core?.shell?.registerShellActions(() => this.buildActions())
    this.cleanups.push(() => {
      window.core?.shell?.registerShellActions(null)
    })
  }
}
