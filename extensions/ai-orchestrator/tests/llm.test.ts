/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect, vi } from 'vitest'
import { chatCompletion, pickTool } from '../utils/llm.ts'
import { buildRequest } from '../utils/prompt.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('pickTool', () => {
  it('returns the first tool call with parsed arguments', () => {
    const picked = pickTool({
      choices: [
        {
          message: {
            content: '',
            tool_calls: [
              {
                id: 'a',
                type: 'function',
                function: { name: 'weather', arguments: '{"location":"Ankara"}' },
              },
              { id: 'b', type: 'function', function: { name: 'calculate', arguments: '{}' } },
            ],
          },
        },
      ],
    })
    expect(picked).toEqual({ name: 'weather', args: { location: 'Ankara' } })
  })

  it('keeps the name but nulls arguments that are not JSON', () => {
    const picked = pickTool({
      choices: [
        {
          message: {
            tool_calls: [
              { id: 'a', type: 'function', function: { name: 'weather', arguments: '{oops' } },
            ],
          },
        },
      ],
    })
    expect(picked).toEqual({ name: 'weather', args: null })
  })

  it('returns null for a plain answer or an empty response', () => {
    expect(pickTool({ choices: [{ message: { content: 'Selam!' } }] })).toBeNull()
    expect(pickTool({})).toBeNull()
  })
})

describe('chatCompletion', () => {
  it('posts the request to the OpenAI-compatible endpoint', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ choices: [] }))
    const req = buildRequest('merhaba')
    await chatCompletion(fetchImpl, 'http://127.0.0.1:1234', req, 5000)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:1234/v1/chat/completions')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual(req)
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('throws with the status and server message on an HTTP error', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ error: { message: 'The model produced output that does not match' } }, 500)
      )
    await expect(chatCompletion(fetchImpl, 'http://x', buildRequest('a'), 5000)).rejects.toThrow(
      /500.*does not match/
    )
  })

  it('aborts when the server does not answer in time', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError'))
          )
        })
    )
    await expect(chatCompletion(fetchImpl, 'http://x', buildRequest('a'), 20)).rejects.toThrow()
  })
})
