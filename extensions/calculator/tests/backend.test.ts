import { describe, it, expect, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'

describe('calculator backend', () => {
  it('registers as a provider with the correct name', () => {
    const { core } = createMockCore()
    register(core)
    expect(core.registry.registerProvider).toHaveBeenCalledOnce()
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'calculator' })
  })

  it('exposes eval publicly, matching manifest.ipc.public', () => {
    const { core, publicChannels } = createMockCore()
    register(core)
    expect(publicChannels).toEqual(new Set(['eval']))
  })

  describe('eval handler', () => {
    let core: any
    let handlers: Record<string, (payload?: any) => Promise<any>>

    beforeEach(() => {
      ;({ core, handlers } = createMockCore())
      register(core)
    })

    it('returns one result item for simple addition', async () => {
      const res = await handlers.eval({ text: '2 + 2' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        id: 'calc-result',
        title: '= 4',
        subtitle: 'Calculator Provider',
        value: 4,
      })
    })

    it('returns empty items for invalid input', async () => {
      const res = await handlers.eval({ text: 'hello world' })
      expect(res.items).toHaveLength(0)
    })

    it('converts units inline when a target unit is given', async () => {
      const res = await handlers.eval({ text: '100 km to mi' })
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        id: 'unit-result',
        title: '= 62.13711922 mi',
        subtitle: '100 km → mi',
      })
      expect(res.items[0].value).toBeCloseTo(62.1371, 4)
    })

    it('converts temperatures, including negative values', async () => {
      const res = await handlers.eval({ text: '-40 c to f' })
      expect(res.items[0]).toMatchObject({ title: '= -40 °F', subtitle: '-40 °C → °F', value: -40 })
    })

    it('still evaluates plain math', async () => {
      const res = await handlers.eval({ text: '2 * (3 + 4)' })
      expect(res.items[0]).toMatchObject({ id: 'calc-result', value: 14 })
    })

    it('rejects injection attempts silently', async () => {
      const res = await handlers.eval({ text: 'process.exit(0)' })
      expect(res.items).toHaveLength(0)
    })
  })
})
