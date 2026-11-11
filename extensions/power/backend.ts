import type { CoreContext } from '@nuxyorg/extension-sdk'
import {
  POWER_ACTIONS,
  isPowerAction,
  requiresConfirm,
  resolvePowerCommand,
  type PowerAction,
} from './utils/commands.ts'
import { matchPowerActions } from './utils/match.ts'
import { POWER_ICONS } from './utils/icons.ts'
import type {
  EvalPayload,
  PowerActionPayload,
  PowerEvalItem,
  PowerOpenToolResult,
} from './types.ts'

const EXT_ID = 'com.nuxy.power'

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'power' })
  core.registry.registerProvider({ name: 'power' })

  const t = (key: string): string => core.i18n.t(key)

  function parseAction(payload: unknown): PowerAction {
    const action = (payload as Partial<PowerActionPayload> | null | undefined)?.action
    if (!isPowerAction(action)) throw new Error(`Unknown power action: ${String(action)}`)
    return action
  }

  async function run(action: PowerAction): Promise<void> {
    const logoutCommand = await core.settings.read<string>('logoutCommand')
    const { cmd, args } = resolvePowerCommand(action, { logoutCommand })
    core.logger.info(`power: ${action}`, { cmd, args })
    const res = await core.shell.exec(cmd, args)
    if (res.code !== 0) {
      throw new Error(res.stderr?.trim() || `${cmd} exited with code ${res.code}`)
    }
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: PowerEvalItem[] }> => {
      const text = (payload as EvalPayload | null | undefined)?.text ?? ''
      const labels = Object.fromEntries(POWER_ACTIONS.map((a) => [a, t(`actions.${a}`)])) as Record<
        PowerAction,
        string
      >
      const actions = matchPowerActions(text, labels)
      const items = actions.map(
        (action): PowerEvalItem => ({
          id: EXT_ID,
          title: labels[action],
          subtitle: t(requiresConfirm(action) ? 'provider.confirmSubtitle' : 'provider.subtitle'),
          icon: POWER_ICONS[action],
          execute: {
            channel: requiresConfirm(action) ? 'power:confirm' : 'power:run',
            payload: { action },
          },
          confidence: actions.length === 1 ? 0.9 : 0.6,
        })
      )
      return { items }
    },
    { expose: 'public' }
  )

  // Omnibar entry point for actions that are safe to run without confirmation.
  core.ipc.handle(
    'power:run',
    async (payload: unknown): Promise<void> => {
      const action = parseAction(payload)
      if (requiresConfirm(action)) {
        throw new Error(`${action} requires confirmation from the Power tool`)
      }
      await run(action)
    },
    { expose: 'public' }
  )

  // Omnibar entry point for destructive actions: opens the tool focused on the action.
  core.ipc.handle(
    'power:confirm',
    async (payload: unknown): Promise<PowerOpenToolResult> => {
      const action = parseAction(payload)
      return { toolId: EXT_ID, query: action }
    },
    { expose: 'public' }
  )

  // Private: only the Power tool frontend calls this, after a hold-to-confirm.
  core.ipc.handle('power:execute', async (payload: unknown): Promise<void> => {
    await run(parseAction(payload))
  })
}
