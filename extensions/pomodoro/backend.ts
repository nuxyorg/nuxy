import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { IslandEvent, NotificationEvent } from '@nuxyorg/core'
import { formatRemaining } from '@nuxyorg/core'
import type {
  Durations,
  EvalPayload,
  Phase,
  PomodoroState,
  ProviderItem,
  SessionEnd,
  StartPayload,
  StartResult,
  StateResult,
} from './types.ts'
import { parseCommand, MAX_MINUTES } from './utils/parse.ts'
import {
  DEFAULT_DURATIONS,
  complete,
  initialState,
  pause,
  remaining,
  reset,
  resume,
  rollDay,
  skip,
  start,
} from './utils/timer.ts'

const EXT_ID = 'com.nuxy.pomodoro'
const STORAGE_FILE = 'state.json'
const TAG = 'pomodoro'
const START_ACTION = 'start'
const SKIP_ACTION = 'skip'
/** How long a session-end activity stays open on the island. */
const ISLAND_DURATION_MS = 10_000
/** `sounds/kalimba.oga`; `'none'` in settings = silent. */
const DEFAULT_SOUND = 'kalimba'

function isState(s: unknown): s is PomodoroState {
  const x = s as PomodoroState
  return (
    !!x &&
    typeof x.phase === 'string' &&
    typeof x.status === 'string' &&
    typeof x.remainingMs === 'number' &&
    typeof x.durationMs === 'number' &&
    !!x.today
  )
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'pomodoro' })
  core.registry.registerProvider({ name: 'pomodoro' })

  const t = (key: string, vars?: Record<string, string | number>, count?: number): string =>
    core.i18n.t(key, vars, count)
  const locale = (): string => core.i18n.locale || 'en'
  const phaseLabel = (p: Phase): string => t(`phase.${p}`)

  let state: PomodoroState = initialState(DEFAULT_DURATIONS, Date.now())
  let timer: ReturnType<typeof setTimeout> | null = null
  let shownIsland: string | null = null

  async function setting<T>(key: string): Promise<T | null> {
    try {
      return await core.settings.read<T>(key)
    } catch {
      return null
    }
  }

  async function minutes(key: string, fallback: number): Promise<number> {
    const n = Number(await setting<string | number>(key))
    return Number.isFinite(n) && n > 0 ? n : fallback
  }

  async function durations(): Promise<Durations> {
    return {
      work: await minutes('workMinutes', DEFAULT_DURATIONS.work),
      shortBreak: await minutes('shortBreakMinutes', DEFAULT_DURATIONS.shortBreak),
      longBreak: await minutes('longBreakMinutes', DEFAULT_DURATIONS.longBreak),
      longBreakEvery: await minutes('longBreakEvery', DEFAULT_DURATIONS.longBreakEvery),
    }
  }

  async function toggleSetting(key: string, fallback: boolean): Promise<boolean> {
    const v = await setting<boolean>(key)
    return typeof v === 'boolean' ? v : fallback
  }

  async function soundOption(): Promise<{ sound?: string }> {
    const sound = (await setting<string>('sound')) || DEFAULT_SOUND
    return sound === 'none' ? {} : { sound }
  }

  /** Keeps the running session in the island's dot-click overview. */
  function syncStatus(): void {
    const s = state
    const status =
      s.status === 'idle'
        ? null
        : {
            title: s.task || phaseLabel(s.phase),
            body: s.status === 'paused' ? t('status.paused') : phaseLabel(s.phase),
            icon: 'clock',
            ...(s.status === 'running' && s.endsAt !== null ? { endsAt: s.endsAt } : {}),
          }
    try {
      core.island
        .setStatus(status)
        .catch((err) => core.logger.warn('pomodoro: island status failed', err))
    } catch (err) {
      core.logger.warn('pomodoro: island status unavailable', err)
    }
  }

  function disarm(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  function arm(): void {
    disarm()
    if (state.status !== 'running' || state.endsAt === null) return
    timer = setTimeout(() => void finish(), Math.max(0, state.endsAt - Date.now()))
  }

  /** Stores, re-arms and publishes a new state. */
  async function commit(next: PomodoroState): Promise<StateResult> {
    state = next
    arm()
    syncStatus()
    try {
      await core.storage.write<PomodoroState>(STORAGE_FILE, state)
    } catch (err) {
      core.logger.error('pomodoro: save failed', err)
    }
    return { state, durations: await durations() }
  }

  async function dismissShown(): Promise<void> {
    const id = shownIsland
    if (!id) return
    shownIsland = null
    try {
      await core.island.dismiss(id)
    } catch (err) {
      core.logger.warn('pomodoro: dismiss failed', err)
    }
  }

  async function notify(end: SessionEnd): Promise<void> {
    const next = end.state
    const title = end.finished === 'work' ? t('done.work') : t('done.break')
    const body =
      next.status === 'running'
        ? t('next.running', { phase: phaseLabel(next.phase) })
        : t('next.waiting', { phase: phaseLabel(next.phase) })
    const actions =
      next.status === 'running'
        ? [
            {
              id: SKIP_ACTION,
              label: t(next.phase === 'work' ? 'action.skip' : 'action.skipBreak'),
            },
          ]
        : [
            {
              id: START_ACTION,
              label: t(next.phase === 'work' ? 'action.startWork' : 'action.startBreak'),
            },
          ]
    const sound = await soundOption()
    try {
      const { id, available } = await core.island.show({
        title,
        body,
        icon: 'clock',
        priority: 'high',
        duration: ISLAND_DURATION_MS,
        ...sound,
        actions,
        tag: TAG,
      })
      if (available) {
        shownIsland = id
        return
      }
    } catch (err) {
      core.logger.warn('pomodoro: island failed, falling back to a notification', err)
    }
    try {
      await core.notifications.show({
        title,
        body,
        urgency: 'normal',
        ...sound,
        actions,
        tag: TAG,
      })
    } catch (err) {
      core.logger.error('pomodoro: notification failed', err)
    }
  }

  async function finish(): Promise<void> {
    timer = null
    if (state.status !== 'running') return
    const d = await durations()
    const auto = await toggleSetting(
      state.phase === 'work' ? 'autoStartBreaks' : 'autoStartWork',
      state.phase === 'work'
    )
    const end = complete(state, d, Date.now(), auto)
    await commit(end.state)
    await notify(end)
    core.logger.info('pomodoro: session finished', { phase: end.finished })
  }

  async function load(): Promise<void> {
    const d = await durations()
    try {
      const data = await core.storage.read<PomodoroState>(STORAGE_FILE)
      state = isState(data)
        ? rollDay({ ...data, history: Array.isArray(data.history) ? data.history : [] }, Date.now())
        : initialState(d, Date.now())
    } catch (err) {
      core.logger.error('pomodoro: failed to load', err)
      state = initialState(d, Date.now())
    }
    // An untouched idle session follows the configured focus length.
    if (state.status === 'idle' && state.remainingMs === state.durationMs) {
      const ms = d[state.phase] * 60_000
      state = { ...state, remainingMs: ms, durationMs: ms }
    }
    arm()
    syncStatus()
  }

  const ready = load()

  async function doStart(p: StartPayload): Promise<StateResult> {
    await ready
    if (p.minutes !== undefined) {
      const m = Number(p.minutes)
      if (!Number.isFinite(m) || m < 1 || m > MAX_MINUTES)
        throw new Error(t('error.invalidMinutes'))
    }
    void dismissShown()
    if (state.status === 'paused') return commit(resume(state, Date.now()))
    if (state.status === 'running') return { state, durations: await durations() }
    return commit(start(state, Date.now(), p))
  }

  async function toggle(): Promise<StateResult> {
    await ready
    if (state.status === 'running') return commit(pause(state, Date.now()))
    return doStart({})
  }

  async function doSkip(): Promise<StateResult> {
    await ready
    void dismissShown()
    return commit(skip(state, await durations(), Date.now()).state)
  }

  function onAction(e: NotificationEvent | IslandEvent): void {
    if (e.tag !== TAG) return
    if (e.clicked || e.action) shownIsland = null
    const run = e.action === START_ACTION ? doStart({}) : e.action === SKIP_ACTION ? doSkip() : null
    run?.catch((err) => core.logger.error('pomodoro: action failed', err))
  }

  core.notifications.onAction(onAction)
  core.island.onAction(onAction)

  function evalItems(text: string): ProviderItem[] {
    const cmd = parseCommand(text)
    if (!cmd) return []
    if (state.status !== 'idle' && !cmd.minutes && !cmd.task) {
      const running = state.status === 'running'
      return [
        {
          id: EXT_ID,
          title: t(running ? 'provider.pause' : 'provider.resume', {
            phase: phaseLabel(state.phase),
            remaining: formatRemaining(remaining(state, Date.now()), locale()),
          }),
          subtitle: state.task || t('provider.subtitle'),
          icon: 'clock',
          confidence: 0.9,
          execute: { channel: 'toggle' },
        },
      ]
    }
    const mins = cmd.minutes ?? Math.round(state.durationMs / 60_000)
    const payload: StartPayload = { task: cmd.task }
    if (cmd.minutes) payload.minutes = cmd.minutes
    return [
      {
        id: EXT_ID,
        title: t('provider.start', { minutes: mins }),
        subtitle: cmd.task || t('provider.subtitle'),
        icon: 'clock',
        confidence: 0.9,
        execute: { channel: 'start', payload },
      },
    ]
  }

  function glance(): ProviderItem[] {
    if (state.status === 'idle') return []
    const left = formatRemaining(remaining(state, Date.now()), locale())
    return [
      {
        id: EXT_ID,
        title: t(state.status === 'running' ? 'glance.running' : 'glance.paused', {
          phase: phaseLabel(state.phase),
          remaining: left,
        }),
        glanceShort: left,
        subtitle: state.task || undefined,
      },
    ]
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: ProviderItem[] }> => {
      await ready
      const p = (payload ?? {}) as EvalPayload
      if (p.glance) return { items: glance() }
      return { items: evalItems(p.text ?? '') }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'start',
    async (payload: unknown): Promise<StartResult> => ({
      ...(await doStart((payload ?? {}) as StartPayload)),
      hide: true,
    }),
    { expose: 'public' }
  )

  core.ipc.handle('toggle', () => toggle(), { expose: 'public' })

  core.ipc.handle('state', async (): Promise<StateResult> => {
    await ready
    state = rollDay(state, Date.now())
    return { state, durations: await durations() }
  })

  core.ipc.handle('skip', () => doSkip())

  core.ipc.handle('reset', async (): Promise<StateResult> => {
    await ready
    void dismissShown()
    return commit(reset(state, await durations(), Date.now()))
  })
}
