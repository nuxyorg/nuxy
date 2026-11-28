/** llama-server client: one OpenAI-compatible chat completion, and reading its tool call. */
import type { ChatRequest, ChatResponse, PickedTool } from '../types.ts'

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>

export async function chatCompletion(
  fetchImpl: FetchFn,
  baseUrl: string,
  request: ChatRequest,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<ChatResponse> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const res = await fetchImpl(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    // Aborting the request also makes llama-server drop the task, so a newer one is not queued behind it.
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  if (!res.ok) {
    // llama-server answers 500 when the model writes a malformed tool call.
    let message = res.statusText
    try {
      const body = (await res.json()) as { error?: { message?: string } }
      message = body.error?.message ?? message
    } catch {
      /* not JSON */
    }
    throw new Error(`llama-server HTTP ${res.status}: ${message}`)
  }
  return (await res.json()) as ChatResponse
}

/** The first tool call of the answer, or null when the model replied with text. */
export function pickTool(response: ChatResponse): PickedTool | null {
  const call = response.choices?.[0]?.message?.tool_calls?.[0]
  if (!call?.function?.name) return null
  let args: unknown = null
  try {
    args = JSON.parse(call.function.arguments)
  } catch {
    /* unusable arguments: buildQuery rejects null */
  }
  return { name: call.function.name, args }
}
