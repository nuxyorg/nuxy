import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { IslandEvent, NotificationEvent } from '@nuxyorg/core'
import { formatRemaining } from '@nuxyorg/core'
import type {
  CreatePayload,
  CreateResult,
  EvalPayload,
  IdsPayload,
  ListResult,
  ProviderItem,
  Reminder,
  SnoozePayload,
  UpdatePayload,
} from './types.ts'
import { nextOccurrence, parseReminderInput, parseWhen } from './utils/parse.ts'
import { describeRepeat, formatDue } from './utils/format.ts'
import { isDone } from './utils/query.ts'

const EXT_ID = 'com.nuxy.reminders'
const STORAGE_FILE = 'reminders.json'
/** Largest delay `setTimeout` accepts; longer waits are armed in chunks. */
export const MAX_TIMEOUT_MS = 2 ** 31 - 1
/** Firing later than this after `dueAt` counts as missed. */
const MISSED_GRACE_MS = 60_000
export const NOTIFICATION_SNOOZE_MIN = 10
const SNOOZE_ACTION = 'snooze'
const TAG_PREFIX = 'reminder:'
const MIN = 60_000
/** How long a due reminder stays open on the island. */
const ISLAND_DURATION_MS = 12_000
/** Default for the `sound` setting (`sounds/kalimba.oga`, made with earshot forge); `'none'` = silent. */
const DEFAULT_SOUND = 'kalimba'

function isReminder(r: unknown): r is Reminder {
  const x = r as Reminder
  return (
    !!x &&
    typeof x.id === 'string' &&
    typeof x.text === 'string' &&
    typeof x.dueAt === 'number' &&
    typeof x.createdAt === 'number'
  )
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'reminders' })
  core.registry.registerProvider({ name: 'reminders' })

  const t = (key: string, vars?: Record<string, string | number>, count?: number): string =>
    core.i18n.t(key, vars, count)
  const locale = (): string => core.i18n.locale || 'en'

  let reminders: Reminder[] = []
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** reminder id → shown notification or island activity */
  const shown = new Map<string, { kind: 'notification' | 'island'; id: string }>()

  const find = (id: string): Reminder | undefined => reminders.find((r) => r.id === id)
  const label = (r: Reminder): string => r.text || t('reminder.untitled')

  async function save(): Promise<void> {
    await core.storage.write<Reminder[]>(STORAGE_FILE, reminders)
    syncStatus()
  }

  /** Keeps the next upcoming reminder in the island's dot-click overview. */
  function syncStatus(): void {
    const upcoming = reminders.filter((r) => !isDone(r)).sort((a, b) => a.dueAt - b.dueAt)
    const next = upcoming[0]
    const status = next
      ? {
          title: label(next),
          body: upcoming.length > 1 ? t('island.more', { count: upcoming.length - 1 }) : undefined,
          icon: 'alarm',
          endsAt: next.dueAt,
          openTool: `reminder/${next.id}`,
        }
      : null
    try {
      core.island
        .setStatus(status)
        .catch((err) => core.logger.warn('reminders: island status failed', err))
    } catch (err) {
      core.logger.warn('reminders: island status unavailable', err)
    }
  }

  function disarm(id: string): void {
    const timer = timers.get(id)
    if (timer !== undefined) clearTimeout(timer)
    timers.delete(id)
  }

  function arm(r: Reminder): void {
    disarm(r.id)
    if (isDone(r)) return
    const delay = r.dueAt - Date.now()
    if (delay > MAX_TIMEOUT_MS) {
      timers.set(
        r.id,
        setTimeout(() => {
          const current = find(r.id)
          if (current) arm(current)
        }, MAX_TIMEOUT_MS)
      )
      return
    }
    timers.set(
      r.id,
      setTimeout(() => void fire(r.id, false), Math.max(0, delay))
    )
  }

  async function closeNotification(id: string): Promise<void> {
    const entry = shown.get(id)
    if (!entry) return
    shown.delete(id)
    try {
      if (entry.kind === 'island') await core.island.dismiss(entry.id)
      else await core.notifications.close(entry.id)
    } catch (err) {
      core.logger.warn('reminders: closing notification failed', err)
    }
  }

  /** Shows the reminder on the island; false when no island anchor is connected. */
  /** `{ sound }` for show options, or `{}` when the user chose no sound. */
  async function soundOption(): Promise<{ sound?: string }> {
    const v = await core.settings.read<string>('sound').catch(() => null)
    const sound = v || DEFAULT_SOUND
    return sound === 'none' ? {} : { sound }
  }

  async function showOnIsland(
    r: Reminder,
    missed: boolean,
    now: number,
    sound: { sound?: string }
  ): Promise<boolean> {
    try {
      const { id, available } = await core.island.show({
        title: label(r),
        body: missed
          ? t('island.missed', { time: formatDue(r.dueAt, now, locale()) })
          : t('island.caption'),
        icon: 'alarm',
        priority: 'high',
        duration: ISLAND_DURATION_MS,
        ...sound,
        actions: [
          {
            id: SNOOZE_ACTION,
            label: t('notification.snooze', { count: NOTIFICATION_SNOOZE_MIN }),
          },
        ],
        tag: `${TAG_PREFIX}${r.id}`,
        openTool: `reminder/${r.id}`,
      })
      if (!available) return false
      shown.set(r.id, { kind: 'island', id })
      return true
    } catch (err) {
      core.logger.warn('reminders: island failed, falling back to a notification', err)
      return false
    }
  }

  async function notify(r: Reminder, missed: boolean, now: number): Promise<void> {
    const sound = await soundOption()
    if (await showOnIsland(r, missed, now, sound)) return
    const body = missed
      ? t('notification.missedBody', { text: label(r), time: formatDue(r.dueAt, now, locale()) })
      : label(r)
    try {
      const { id } = await core.notifications.show({
        title: t('notification.title'),
        body,
        urgency: 'normal',
        ...sound,
        actions: [
          {
            id: SNOOZE_ACTION,
            label: t('notification.snooze', { count: NOTIFICATION_SNOOZE_MIN }),
          },
        ],
        tag: `${TAG_PREFIX}${r.id}`,
        openTool: `reminder/${r.id}`,
      })
      shown.set(r.id, { kind: 'notification', id })
    } catch (err) {
      core.logger.error('reminders: notification failed', err)
    }
  }

  async function fire(id: string, missedAtStart: boolean): Promise<void> {
    timers.delete(id)
    const r = find(id)
    if (!r || isDone(r)) return
    const now = Date.now()
    const missed = missedAtStart || now - r.dueAt > MISSED_GRACE_MS
    if (r.repeat) {
      r.lastFiredAt = now
      r.dueAt = nextOccurrence(r.repeat, now)
      delete r.snoozedFrom
      arm(r)
    } else {
      r.firedAt = now
      if (missed) r.missed = true
    }
    try {
      await save()
    } catch (err) {
      core.logger.error('reminders: save failed', err)
    }
    await notify(r, missed, now)
    core.logger.info('reminders: fired', { id, missed })
  }

  async function snooze(ids: string[], minutes: number, fromNow: boolean): Promise<Reminder[]> {
    await ready
    const now = Date.now()
    const changed: Reminder[] = []
    for (const id of ids) {
      const r = find(id)
      if (!r) continue
      const base = fromNow || isDone(r) ? now : Math.max(now, r.dueAt)
      r.snoozedFrom ??= r.dueAt
      r.dueAt = base + minutes * MIN
      delete r.firedAt
      delete r.missed
      arm(r)
      void closeNotification(id)
      changed.push(r)
    }
    if (changed.length) await save()
    return changed
  }

  async function load(): Promise<void> {
    try {
      const data = await core.storage.read<Reminder[]>(STORAGE_FILE)
      reminders = Array.isArray(data) ? data.filter(isReminder) : []
    } catch (err) {
      core.logger.error('reminders: failed to load', err)
      reminders = []
    }
    const now = Date.now()
    for (const r of reminders) {
      if (isDone(r)) continue
      if (r.dueAt <= now) void fire(r.id, true)
      else arm(r)
    }
    syncStatus()
  }

  const ready = load()

  function onAction(e: NotificationEvent | IslandEvent): void {
    if (!e.tag?.startsWith(TAG_PREFIX)) return
    const id = e.tag.slice(TAG_PREFIX.length)
    if (e.action === SNOOZE_ACTION) {
      shown.delete(id)
      void snooze([id], NOTIFICATION_SNOOZE_MIN, true).catch((err) =>
        core.logger.error('reminders: snooze failed', err)
      )
    } else if (e.clicked) {
      shown.delete(id)
    }
  }

  core.notifications.onAction(onAction)
  core.island.onAction(onAction)

  function evalItem(text: string): ProviderItem[] {
    const now = Date.now()
    const parsed = parseReminderInput(text, now)
    if (!parsed) return []
    const time = parsed.repeat
      ? describeRepeat(parsed.repeat, locale(), t)
      : formatDue(parsed.dueAt, now, locale())
    return [
      {
        id: EXT_ID,
        title: t('provider.title', {
          text: parsed.text || t('reminder.untitled'),
          time,
          remaining: formatRemaining(parsed.dueAt - now, locale()),
        }),
        subtitle: t('provider.subtitle'),
        icon: 'alarm',
        confidence: parsed.keyword ? 0.95 : parsed.text ? 0.8 : 0.5,
        execute: { channel: 'create', payload: { text } },
      },
    ]
  }

  async function glance(): Promise<ProviderItem[]> {
    await ready
    const active = reminders.filter((r) => !isDone(r)).sort((a, b) => a.dueAt - b.dueAt)
    const next = active[0]
    if (!next) return []
    const count = active.length
    const time = formatDue(next.dueAt, Date.now(), locale())
    return [
      {
        id: EXT_ID,
        title: t('glance.title', { count, time }, count),
        glanceShort: time,
        subtitle: label(next),
      },
    ]
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: ProviderItem[] }> => {
      const p = (payload ?? {}) as EvalPayload
      if (p.glance) return { items: await glance() }
      const text = p.text ?? ''
      if (!text.trim()) return { items: [] }
      return { items: evalItem(text) }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'create',
    async (payload: unknown): Promise<CreateResult> => {
      await ready
      const text = (payload as CreatePayload | null)?.text ?? ''
      const now = Date.now()
      const parsed = parseReminderInput(text, now)
      if (!parsed) throw new Error(t('error.invalid'))
      const reminder: Reminder = {
        id: crypto.randomUUID(),
        text: parsed.text,
        dueAt: parsed.dueAt,
        createdAt: now,
        ...(parsed.repeat ? { repeat: parsed.repeat } : {}),
      }
      reminders.push(reminder)
      await save()
      arm(reminder)
      return { reminder, hide: true }
    },
    { expose: 'public' }
  )

  core.ipc.handle('list', async (): Promise<ListResult> => {
    await ready
    return { reminders }
  })

  core.ipc.handle('update', async (payload: unknown): Promise<Reminder> => {
    await ready
    const p = (payload ?? {}) as UpdatePayload
    const r = p.id ? find(p.id) : undefined
    if (!r) throw new Error(t('error.notFound'))
    if (p.when !== undefined) {
      const when = parseWhen(p.when, Date.now())
      if (!when) throw new Error(t('error.invalidTime'))
      r.dueAt = when.dueAt
      if (when.repeat) r.repeat = when.repeat
      else delete r.repeat
      delete r.firedAt
      delete r.missed
      delete r.snoozedFrom
      void closeNotification(r.id)
    }
    if (typeof p.text === 'string') r.text = p.text.trim()
    await save()
    arm(r)
    return r
  })

  core.ipc.handle('delete', async (payload: unknown): Promise<{ removed: number }> => {
    await ready
    const ids = new Set((payload as IdsPayload | null)?.ids ?? [])
    const before = reminders.length
    for (const id of ids) {
      disarm(id)
      void closeNotification(id)
    }
    reminders = reminders.filter((r) => !ids.has(r.id))
    const removed = before - reminders.length
    if (removed) await save()
    return { removed }
  })

  core.ipc.handle('snooze', async (payload: unknown): Promise<ListResult> => {
    const p = (payload ?? {}) as SnoozePayload
    const minutes = Number(p.minutes)
    if (!Number.isFinite(minutes) || minutes <= 0) throw new Error(t('error.invalidTime'))
    return { reminders: await snooze(p.ids ?? [], minutes, false) }
  })

  core.ipc.handle('clearDone', async (): Promise<{ removed: number }> => {
    await ready
    const done = reminders.filter(isDone)
    for (const r of done) void closeNotification(r.id)
    reminders = reminders.filter((r) => !isDone(r))
    if (done.length) await save()
    return { removed: done.length }
  })
}
