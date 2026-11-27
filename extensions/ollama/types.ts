import type { IpcChannelMap } from '@nuxyorg/extension-sdk'
import type { QueryAttachment } from '@nuxyorg/core'

export interface OllamaModel {
  name: string
  modified_at: string
  size: number
}

export interface OllamaTagsResponse {
  models: OllamaModel[]
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
  model?: string
  /** Base64 images sent with this message (vision models); never persisted to history. */
  images?: string[]
  /** `nuxy-ext://attachments/…` thumbnails shown in the bubble. */
  thumbs?: string[]
}

/** The shape `/api/chat` receives (UI-only fields stripped). */
export interface OllamaWireMessage {
  role: ChatMessage['role']
  content: string
  images?: string[]
}

export interface OllamaShowResponse {
  capabilities?: string[]
}

export interface ImageReadPayload {
  path: string
}

export interface CapabilitiesPayload {
  model: string
}

export interface ChatPayload {
  messages: ChatMessage[]
}

export interface ChatResult {
  content: string
}

export interface OllamaChatResponse {
  message?: {
    role: string
    content: string
  }
}

export interface QueryPayload {
  model?: string
  prompt: string
}

export interface ConfigurePayload {
  model?: string
  host?: string
  thinkingColor?: string
  systemPrompt?: string
  temperature?: number
}

export interface OllamaConfig {
  model: string
  host: string
  thinkingColor: string
  systemPrompt?: string
  temperature?: number
}

export interface HealthResult {
  ok: boolean
}

export interface HistorySavePayload {
  messages: ChatMessage[]
}

export interface EvalPayload {
  text?: string
  attachments?: QueryAttachment[]
}

export interface EvalItem {
  id: string
  title: string
  subtitle: string
  /** Rendered as a list row even though the manifest's providerType is "result". */
  display?: 'card' | 'row'
  icon?: string
  execute: {
    channel: string
    payload: { text: string }
  }
  /** 0–1 ranking hint for the omnibar (missing = 0.5). */
  confidence?: number
}

export interface EvalResult {
  items: EvalItem[]
}

export interface OpenWithQueryPayload {
  text: string
}

export interface OpenWithQueryResult {
  toolId: string
  query: string
}

export interface IpcChannels extends IpcChannelMap {
  chat: { input: ChatPayload; output: ChatResult }
  query: { input: QueryPayload; output: ChatResult }
  models: { input: void; output: string[] }
  health: { input: void; output: HealthResult }
  configure: { input: ConfigurePayload; output: void }
  getConfig: { input: void; output: OllamaConfig }
  'history:save': { input: HistorySavePayload; output: void }
  'history:load': { input: void; output: ChatMessage[] }
  'history:clear': { input: void; output: void }
  'image:read': { input: ImageReadPayload; output: string }
  capabilities: { input: CapabilitiesPayload; output: string[] }
  visionModels: { input: void; output: string[] }
}
