import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import type { DevSettings } from './types.ts'
import { inlineAnswer } from './utils/detect.ts'
import { DEFAULT_SETTINGS, normalizeSettings, SETTING_KEYS } from './utils/settings.ts'
import { EXT_ID } from './utils/ipc.ts'

/** The omnibar never answers pastes larger than this (the tool still converts them). */
export const MAX_PROVIDER_INPUT = 1024 * 1024

/**
 * Provider only: `eval` runs the same pure detection as the tool and answers
 * high-confidence kinds in one line. Nothing is stored: inputs never touch disk.
 */
export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'dev-toolkit' })
  core.registry.registerProvider({ name: 'dev-toolkit' })

  async function readSettings(): Promise<DevSettings> {
    const values = await Promise.all(SETTING_KEYS.map((k) => core.settings.read<unknown>(k)))
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((k, i) => [k, values[i]])))
  }

  core.ipc.handle('settings', async (): Promise<DevSettings> => readSettings())

  core.ipc.handle(
    'eval',
    async (payload: ProviderEvalPayload | null) => {
      const text = (payload?.text ?? '').trim()
      if (payload?.glance || !text || text.length > MAX_PROVIDER_INPUT) return { items: [] }
      const t = (key: string, vars?: Record<string, string | number>, count?: number) =>
        core.i18n.t(key, vars, count)
      const answer = inlineAnswer(text, {
        t,
        locale: core.i18n.locale || 'en',
        now: Date.now(),
        settings: DEFAULT_SETTINGS,
      })
      if (!answer) return { items: [] }
      // Read the setting only when there is something to show.
      if ((await core.settings.read<boolean>('inlineAnswers')) === false) return { items: [] }
      return {
        items: [
          {
            id: `${EXT_ID}:${answer.kind}`,
            title: answer.title,
            subtitle: t('provider.subtitle', { kind: t(`kind.${answer.kind}`) }),
            value: answer.title,
            icon: 'code',
            confidence: answer.score,
            toolQuery: text,
          },
        ],
      }
    },
    { expose: 'public' }
  )
}
