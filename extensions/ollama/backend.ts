import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  ChatMessage,
  ChatPayload,
  ChatResult,
  OllamaChatResponse,
  OllamaTagsResponse,
  QueryPayload,
  ConfigurePayload,
  OllamaConfig,
  HealthResult,
  EvalResult,
  OpenWithQueryPayload,
  OpenWithQueryResult,
  HistorySavePayload,
  EvalPayload,
  ImageReadPayload,
  CapabilitiesPayload,
  OllamaShowResponse,
} from './types.ts'
import { bytesToBase64, isAttachmentPath } from './utils/vision.ts'

const DEFAULT_MODEL = 'llama3'
const DEFAULT_HOST = 'http://localhost:11434'
const DEFAULT_THINKING_COLOR = 'light'
const EXT_ID = 'com.nuxy.ollama'

export async function register(core: CoreContext): Promise<void> {
  const config: OllamaConfig = {
    model: DEFAULT_MODEL,
    host: DEFAULT_HOST,
    thinkingColor: DEFAULT_THINKING_COLOR,
  }

  const savedHost = await core.settings.read<string>('host')
  const savedModel = await core.settings.read<string>('model')
  const savedThinkingColor = await core.settings.read<string>('thinkingColor')
  const savedSystemPrompt = await core.settings.read<string>('systemPrompt')
  const savedTemperature = await core.settings.read<number>('temperature')
  if (savedHost) config.host = savedHost
  if (savedModel) config.model = savedModel
  if (savedThinkingColor) config.thinkingColor = savedThinkingColor
  if (savedSystemPrompt != null) config.systemPrompt = savedSystemPrompt
  if (savedTemperature != null) config.temperature = savedTemperature

  async function chat(payload: ChatPayload): Promise<ChatResult> {
    const messages = config.systemPrompt
      ? [{ role: 'system' as const, content: config.systemPrompt }, ...payload.messages]
      : payload.messages
    const response = await fetch(`${config.host}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages,
        stream: false,
        ...(config.temperature !== undefined
          ? { options: { temperature: config.temperature } }
          : {}),
      }),
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Ollama HTTP ${response.status}: ${text}`)
    }

    const data = (await response.json()) as OllamaChatResponse
    return { content: data.message?.content ?? '' }
  }

  core.registry.registerTool({ name: 'ollama' })
  core.registry.registerProvider({ name: 'ollama' })

  async function showCapabilities(model: string): Promise<string[]> {
    try {
      const response = await fetch(`${config.host}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      })
      if (!response.ok) return []
      const data = (await response.json()) as OllamaShowResponse
      return Array.isArray(data.capabilities) ? data.capabilities : []
    } catch {
      return []
    }
  }

  // Public: the shell opens the tool through this from the omnibar item.
  core.ipc.handle(
    'openWithQuery',
    async (payload: unknown): Promise<OpenWithQueryResult> => {
      const text = (payload as Partial<OpenWithQueryPayload> | null | undefined)?.text
      return { toolId: EXT_ID, query: typeof text === 'string' ? text : '' }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<EvalResult> => {
      const p = (payload ?? {}) as EvalPayload
      const text = p.text ?? ''
      const hasImage = (p.attachments ?? []).some((a) => a?.kind === 'image')
      if (hasImage) {
        return {
          items: [
            {
              id: EXT_ID,
              display: 'row',
              icon: 'ai',
              title: core.i18n.t('provider.askImage'),
              subtitle: text.trim()
                ? core.i18n.t('provider.subtitle', { text })
                : core.i18n.t('provider.imageSubtitle'),
              execute: { channel: 'openWithQuery', payload: { text } },
            },
          ],
        }
      }
      if (!text.trim()) return { items: [] }

      return {
        items: [
          {
            id: EXT_ID,
            display: 'row',
            icon: 'ai',
            title: core.i18n.t('provider.askOllama'),
            subtitle: core.i18n.t('provider.subtitle', { text }),
            execute: {
              channel: 'openWithQuery',
              payload: { text },
            },
            // Generic fallback that matches any text — rank below specific results.
            confidence: 0.1,
          },
        ],
      }
    },
    { expose: 'public' }
  )

  // Private: reads an omnibar attachment for a vision message.
  core.ipc.handle('image:read', async (payload: unknown): Promise<string> => {
    const path = (payload as Partial<ImageReadPayload> | null | undefined)?.path
    if (!isAttachmentPath(path)) throw new Error('Not an omnibar attachment')
    return bytesToBase64(await core.fs.readFileBinary(path))
  })

  core.ipc.handle('capabilities', async (payload: unknown): Promise<string[]> => {
    const model = (payload as Partial<CapabilitiesPayload> | null | undefined)?.model
    if (typeof model !== 'string' || !model) return []
    return showCapabilities(model)
  })

  // `/api/tags` does not report vision reliably; ask `/api/show` per model.
  core.ipc.handle('visionModels', async (): Promise<string[]> => {
    try {
      const response = await fetch(`${config.host}/api/tags`)
      if (!response.ok) return []
      const data = (await response.json()) as OllamaTagsResponse
      const names = (data.models ?? []).map((m) => m.name)
      const caps = await Promise.all(names.map((n) => showCapabilities(n)))
      return names.filter((_, i) => caps[i].includes('vision'))
    } catch {
      return []
    }
  })

  core.ipc.handle('chat', async (payload: unknown): Promise<ChatResult> => {
    return chat(payload as ChatPayload)
  })

  core.ipc.handle('query', async (payload: unknown): Promise<ChatResult> => {
    const { model, prompt } = payload as QueryPayload
    if (model) config.model = model
    return chat({ messages: [{ role: 'user', content: prompt }] })
  })

  core.ipc.handle(
    'models',
    async (): Promise<string[]> => {
      try {
        const response = await fetch(`${config.host}/api/tags`)
        if (!response.ok) return []
        const data = (await response.json()) as OllamaTagsResponse
        return (data.models ?? []).map((m) => m.name)
      } catch {
        return []
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle('health', async (): Promise<HealthResult> => {
    try {
      const response = await fetch(`${config.host}/api/tags`)
      return { ok: response.ok }
    } catch {
      return { ok: false }
    }
  })

  core.ipc.handle('configure', async (payload: unknown): Promise<void> => {
    const { model, host, thinkingColor, systemPrompt, temperature } =
      (payload as ConfigurePayload) ?? {}
    if (model !== undefined) {
      config.model = model
      await core.settings.write('model', model)
    }
    if (host !== undefined) {
      config.host = host
      await core.settings.write('host', host)
    }
    if (thinkingColor !== undefined) {
      config.thinkingColor = thinkingColor
      await core.settings.write('thinkingColor', thinkingColor)
    }
    if (systemPrompt !== undefined) {
      config.systemPrompt = systemPrompt
      await core.settings.write('systemPrompt', systemPrompt)
    }
    if (temperature !== undefined) {
      config.temperature = temperature
      await core.settings.write('temperature', temperature)
    }
  })

  core.ipc.handle('getConfig', async (): Promise<OllamaConfig> => {
    const freshThinkingColor = await core.settings.read<string>('thinkingColor')
    return {
      host: config.host,
      model: config.model,
      thinkingColor: freshThinkingColor ?? config.thinkingColor,
      systemPrompt: config.systemPrompt,
      temperature: config.temperature,
    }
  })

  core.ipc.handle('history:save', async (payload: unknown): Promise<void> => {
    const { messages } = payload as HistorySavePayload
    await core.storage.write<ChatMessage[]>('history.json', messages)
  })

  core.ipc.handle('history:load', async (): Promise<ChatMessage[]> => {
    const saved = await core.storage.read<ChatMessage[]>('history.json')
    return saved ?? []
  })

  core.ipc.handle('history:clear', async (): Promise<void> => {
    await core.storage.write<ChatMessage[]>('history.json', [])
  })
}
