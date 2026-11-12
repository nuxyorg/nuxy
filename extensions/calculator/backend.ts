import type { CoreContext } from '@nuxyorg/extension-sdk'
import { safeEvalMath } from './safe-eval.ts'
import { convertUnits, formatNumber, parseConversion } from './units.ts'
import type { EvalResult } from './types.ts'

export function register(core: CoreContext): void {
  core.registry.registerProvider({
    name: 'calculator',
  })

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<EvalResult> => {
      const text = (payload as { text?: string } | null | undefined)?.text ?? ''
      const conversion = parseConversion(text)
      if (conversion) {
        const { value, from, to } = conversion
        const converted = convertUnits(value, from, to)
        return {
          items: [
            {
              id: 'unit-result',
              title: `= ${formatNumber(converted)} ${to.symbol}`,
              subtitle: `${formatNumber(value)} ${from.symbol} → ${to.symbol}`,
              value: converted,
            },
          ],
        }
      }
      const result = safeEvalMath(text)
      if (!Number.isNaN(result)) {
        return {
          items: [
            {
              id: 'calc-result',
              title: `= ${result}`,
              subtitle: 'Calculator Provider',
              value: result,
            },
          ],
        }
      }
      return { items: [] }
    },
    { expose: 'public' }
  )
}
