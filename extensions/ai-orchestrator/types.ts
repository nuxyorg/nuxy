export type ToolName =
  | 'calculate'
  | 'convert'
  | 'weather'
  | 'world_time'
  | 'reminder'
  | 'calendar_event'

export interface JsonSchema {
  type: string
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
}

/** OpenAI-style function tool, as llama-server's `/v1/chat/completions` takes it. */
export interface ToolDef {
  type: 'function'
  function: {
    name: ToolName
    description: string
    parameters: JsonSchema
  }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface ChatRequest {
  messages: ChatMessage[]
  tools: ToolDef[]
  tool_choice: 'auto'
  temperature: number
  max_tokens: number
  /** Qwen3: answer without a thinking block (faster, and it routes better). */
  chat_template_kwargs?: { enable_thinking: boolean }
}

export interface ChatResponse {
  choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[]
}

/** The model's first tool call, arguments parsed. */
export interface PickedTool {
  name: string
  args: unknown
}

export type Fallback = 'none' | 'ollama'

/** Read from settings.json fields; see `readConfig`. */
export interface OrchestratorConfig {
  /** Hugging Face `repo:quant` (llama-server `-hf`) or a path to a .gguf file (`-m`). */
  model: string
  /** llama-server binary (name on PATH or absolute path). */
  binary: string
  port: number
  /** When set, this server is used as is: nothing is spawned or unloaded. */
  serverUrl: string
  /** Unload the model after this long without activity. */
  idleMs: number
  /** What Enter does when the model picks no tool. */
  fallback: Fallback
}

export type ServerState = 'stopped' | 'starting' | 'ready' | 'failed'

export interface ServerStatus {
  state: ServerState
  baseUrl: string
  managed: boolean
  error?: string
}

/** `route` answer, read by the shell's `tryOrchestratorRoute`. */
export interface RouteData {
  /** Omnibar text for a provider (calculator, weather, …). */
  query?: string
  /** Tool to open, with `initialQuery` in its omnibar. */
  toolCalled?: string
  initialQuery?: string
  /** Which tool the model picked (diagnostics). */
  tool?: ToolName
}

export type RouteResult = { ok: true; data: RouteData | null } | { ok: false; error: string }
