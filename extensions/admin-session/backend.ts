import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ElevateStatus } from '@nuxyorg/core'
import { ELEVATE_MAX_MINUTES, elevateErrorCode, formatRemaining } from '@nuxyorg/core'
import type { EvalPayload, ProviderItem, StartPayload, StateResult } from './types.ts'
import { parseCommand } from './utils/parse.ts'

const EXT_ID = 'com.nuxy.admin-session'
const DEFAULT_MINUTES = 15
/** Re-reads the session while one is open: it can also end from another tool or by itself. */
const POLL_MS = 15_000

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'admin-session' })
  core.registry.registerProvider({ name: 'admin-session' })

  const t = (key: string, vars?: Record<string, string | number>): string => core.i18n.t(key, vars)
  const locale = (): string => core.i18n.locale || 'en'

  let session: ElevateStatus = { active: false, startedAt: null, expiresAt: null }
  let endTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null

  async function defaultMinutes(): Promise<number> {
    try {
      const n = Number(await core.settings.read<string | number>('defaultMinutes'))
      return Number.isInteger(n) && n >= 1 && n <= ELEVATE_MAX_MINUTES ? n : DEFAULT_MINUTES
    } catch {
      return DEFAULT_MINUTES
    }
  }

  function syncIsland(): void {
    const status =
      session.active && session.expiresAt !== null
        ? {
            title: t('island.title'),
            body: t('island.body'),
            icon: 'unlock',
            endsAt: session.expiresAt,
          }
        : null
    try {
      core.island
        .setStatus(status)
        .catch((err) => core.logger.warn('admin-session: island status failed', err))
    } catch (err) {
      core.logger.warn('admin-session: island status unavailable', err)
    }
  }

  function disarm(): void {
    if (endTimer !== null) clearTimeout(endTimer)
    if (pollTimer !== null) clearInterval(pollTimer)
    endTimer = null
    pollTimer = null
  }

  /** Stores a new session state, keeps the island in step and watches for the end. */
  function apply(next: ElevateStatus): void {
    session = next
    disarm()
    syncIsland()
    if (!session.active || session.expiresAt === null) return
    endTimer = setTimeout(() => void refresh(), Math.max(0, session.expiresAt - Date.now()) + 500)
    pollTimer = setInterval(() => void refresh(), POLL_MS)
  }

  async function refresh(): Promise<ElevateStatus> {
    try {
      const next = await core.elevate.status()
      if (next.active !== session.active || next.expiresAt !== session.expiresAt) apply(next)
      else if (!next.active) disarm()
    } catch (err) {
      core.logger.warn('admin-session: status failed', err)
    }
    return session
  }

  const ready = refresh()

  async function state(): Promise<StateResult> {
    await ready
    return { session: await refresh(), defaultMinutes: await defaultMinutes() }
  }

  function friendly(err: unknown): Error {
    const code = elevateErrorCode(err)
    return new Error(code ? t(`error.${code}`) : err instanceof Error ? err.message : String(err))
  }

  async function start(p: StartPayload): Promise<StateResult> {
    await ready
    const minutes = p.minutes === undefined ? await defaultMinutes() : Number(p.minutes)
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > ELEVATE_MAX_MINUTES) {
      throw new Error(t('error.invalidMinutes', { max: ELEVATE_MAX_MINUTES }))
    }
    try {
      apply(await core.elevate.start(minutes))
    } catch (err) {
      throw friendly(err)
    }
    core.logger.info('admin-session: started', { minutes })
    return { session, defaultMinutes: await defaultMinutes() }
  }

  async function stop(): Promise<StateResult> {
    await ready
    apply(await core.elevate.stop())
    core.logger.info('admin-session: ended')
    return { session, defaultMinutes: await defaultMinutes() }
  }

  function left(): string {
    return formatRemaining(Math.max(0, (session.expiresAt ?? 0) - Date.now()), locale())
  }

  async function evalItems(text: string): Promise<ProviderItem[]> {
    const cmd = parseCommand(text)
    if (!cmd) return []
    if (session.active && cmd.minutes === null) {
      return [
        {
          id: EXT_ID,
          title: t('provider.stop', { remaining: left() }),
          subtitle: t('provider.subtitle'),
          icon: 'lock',
          confidence: 0.9,
          execute: { channel: 'stop' },
        },
      ]
    }
    const minutes = cmd.minutes ?? (await defaultMinutes())
    return [
      {
        id: EXT_ID,
        title: t(session.active ? 'provider.extend' : 'provider.start', { minutes }),
        subtitle: t('provider.subtitle'),
        icon: 'unlock',
        confidence: 0.9,
        execute: { channel: 'start', payload: { minutes } },
      },
    ]
  }

  function glance(): ProviderItem[] {
    if (!session.active) return []
    const remaining = left()
    return [
      {
        id: EXT_ID,
        title: t('glance.active', { remaining }),
        glanceShort: remaining,
        icon: 'unlock',
      },
    ]
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: ProviderItem[] }> => {
      await ready
      const p = (payload ?? {}) as EvalPayload
      if (p.glance) return { items: glance() }
      return { items: await evalItems(p.text ?? '') }
    },
    { expose: 'public' }
  )

  core.ipc.handle('start', (payload: unknown) => start((payload ?? {}) as StartPayload), {
    expose: 'public',
  })

  core.ipc.handle('stop', () => stop(), { expose: 'public' })

  core.ipc.handle('state', () => state())
}
