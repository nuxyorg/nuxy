/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import { buildRequest, FEW_SHOTS, SYSTEM_PROMPT } from '../utils/prompt.ts'
import { TOOLS, buildQuery } from '../utils/tools.ts'

describe('buildRequest', () => {
  const req = buildRequest('8 kere 84 kaç eder?')

  it('starts with the system prompt and ends with the user text', () => {
    expect(req.messages[0]).toEqual({ role: 'system', content: SYSTEM_PROMPT })
    expect(req.messages.at(-1)).toEqual({ role: 'user', content: '8 kere 84 kaç eder?' })
  })

  it('is deterministic, short and without a thinking block', () => {
    expect(req.temperature).toBe(0)
    expect(req.max_tokens).toBeLessThanOrEqual(256)
    expect(req.tool_choice).toBe('auto')
    expect(req.chat_template_kwargs).toEqual({ enable_thinking: false })
    expect(req.tools).toBe(TOOLS)
  })

  it('keeps the examples as real chat turns between system and user', () => {
    expect(req.messages.slice(1, -1)).toEqual(FEW_SHOTS)
  })
})

describe('FEW_SHOTS', () => {
  const calls = FEW_SHOTS.flatMap((m) => (m.role === 'assistant' ? (m.tool_calls ?? []) : []))

  it('shows every tool at least once', () => {
    const shown = new Set(calls.map((c) => c.function.name))
    for (const tool of TOOLS) expect(shown).toContain(tool.function.name)
  })

  it('only contains calls that build a valid query', () => {
    for (const call of calls) {
      expect(buildQuery(call.function.name, JSON.parse(call.function.arguments))).not.toBeNull()
    }
  })

  it('answers every tool call with a tool result carrying its id', () => {
    FEW_SHOTS.forEach((m, i) => {
      if (m.role !== 'assistant' || !m.tool_calls) return
      const next = FEW_SHOTS[i + 1]
      expect(next.role).toBe('tool')
      expect(next.role === 'tool' && next.tool_call_id).toBe(m.tool_calls[0].id)
    })
  })

  it('includes a plain chat turn without a tool', () => {
    expect(FEW_SHOTS.some((m) => m.role === 'assistant' && !m.tool_calls)).toBe(true)
  })

  it('keeps the system prompt short enough for a small model', () => {
    expect(SYSTEM_PROMPT.length).toBeLessThan(2500)
  })
})
