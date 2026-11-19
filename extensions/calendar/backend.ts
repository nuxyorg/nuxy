// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  CalendarEvent,
  ComposePayload,
  DeletePayload,
  EvalItem,
  EvalPayload,
  EventDraft,
  EventInput,
  ListPayload,
  ListResult,
  MovePayload,
  OpenToolResult,
  UpdatePayload,
} from './types.ts'
import { EDS_PACKAGES, EdsFailure, runEds } from './utils/eds.ts'
import { isAgendaKeyword, parseDraft } from './utils/draft.ts'
import { nextEvent, normalizeEvents, todayEvents } from './utils/events.ts'
import { formatDraftWhen, formatEventTime, formatShortDate, formatTime } from './utils/format.ts'
import { shiftDays, startOfDay } from './utils/grid.ts'

const EXT_ID = 'com.nuxy.calendar'
const PACKAGES_ID = 'com.nuxy.packages'
/** How long the today/tomorrow snapshot used by eval/glance stays fresh. */
export const CACHE_TTL_MS = 60_000
/** A composed draft is only handed to a tool opened right after it. */
const DRAFT_TTL_MS = 60_000
const CARD_MAX_EVENTS = 4

export interface CalendarPrefs {
  /** 0 = Sunday, 1 = Monday. */
  weekStart: number
  /** Minutes. */
  defaultDuration: number
  /** Minutes before; 0 = none. */
  defaultReminder: number
  /** Calendar name or uid; blank = first writable calendar. */
  defaultCalendar: string
}

interface Snapshot {
  at: number
  events: CalendarEvent[]
  error: EdsFailure | null
}

function fail(code: 'bad-args', message: string): never {
  throw new Error(`[${code}] ${message}`)
}

function str(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function validateInput(p: unknown): EventInput {
  const v = (p ?? {}) as Partial<EventInput>
  if (!str(v.source) || !str(v.summary) || !str(v.start) || !str(v.end)) {
    fail('bad-args', 'source, summary, start and end are required')
  }
  return {
    source: v.source,
    summary: v.summary,
    start: v.start,
    end: v.end,
    allDay: Boolean(v.allDay),
    location: typeof v.location === 'string' ? v.location : '',
    description: typeof v.description === 'string' ? v.description : '',
    alarmMin: Number.isFinite(v.alarmMin) ? Number(v.alarmMin) : 0,
  }
}

function validateScope(mode: unknown): 'this' | 'all' {
  if (mode !== 'this' && mode !== 'all') fail('bad-args', 'mode must be "this" or "all"')
  return mode
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'calendar' })
  core.registry.registerProvider({ name: 'calendar' })

  const t = (key: string, vars?: Record<string, string | number>): string => core.i18n.t(key, vars)
  const locale = (): string => core.i18n.locale || 'en'
  const dayLabels = () => ({
    today: t('day.today'),
    tomorrow: t('day.tomorrow'),
    yesterday: t('day.yesterday'),
    allDay: t('day.allDay'),
  })

  let snapshot: Snapshot | null = null
  let refreshing: Promise<Snapshot> | null = null
  let pendingDraft: { draft: EventDraft; at: number } | null = null

  async function call<T>(cmd: string, args: string[] = []): Promise<T> {
    try {
      return await runEds<T>(core.shell.exec, cmd, args)
    } catch (err) {
      const e = err instanceof EdsFailure ? err : new EdsFailure('unknown', String(err))
      if (e.code !== 'missing-deps') core.logger.warn(`calendar: ${cmd} failed`, e.message)
      throw new Error(`[${e.code}] ${e.message}`)
    }
  }

  /**
   * Re-reads today + tomorrow (for eval / glance). Concurrent callers share one
   * run; `force` waits for a run in flight and then starts a new one.
   */
  async function refresh(force = false): Promise<Snapshot> {
    if (refreshing) {
      if (!force) return refreshing
      await refreshing
    }
    const from = startOfDay(Date.now())
    refreshing = runEds<ListResult>(core.shell.exec, 'list', [
      '--from',
      from.toISOString(),
      '--to',
      shiftDays(from, 2).toISOString(),
    ])
      .then(
        (res): Snapshot => ({
          at: Date.now(),
          events: normalizeEvents(res.events, res.sources),
          error: null,
        }),
        (err): Snapshot => ({
          at: Date.now(),
          events: [],
          error: err instanceof EdsFailure ? err : new EdsFailure('unknown', String(err)),
        })
      )
      .then((s) => {
        snapshot = s
        refreshing = null
        return s
      })
    return refreshing
  }

  /** Fresh snapshot, or the stale one (refreshing in the background) when available. */
  async function upcoming(): Promise<Snapshot> {
    if (snapshot && Date.now() - snapshot.at < CACHE_TTL_MS) return snapshot
    if (snapshot) {
      void refresh()
      return snapshot
    }
    return refresh()
  }

  function invalidate(): void {
    snapshot = snapshot ? { ...snapshot, at: 0 } : null
  }

  // Warm the cache so the first glance answers inside its 300 ms budget.
  void refresh()

  const openTool: OpenToolResult = { toolId: EXT_ID, query: '' }

  function todayCard(s: Snapshot): EvalItem {
    if (s.error?.code === 'missing-deps') {
      return {
        id: EXT_ID,
        title: t('provider.installTitle'),
        value: t('provider.missingDeps'),
        confidence: 0.8,
        execute: { channel: 'installDeps', payload: {} },
      }
    }
    const now = Date.now()
    const events = todayEvents(s.events, now)
    const shown = events.slice(0, CARD_MAX_EVENTS).map((e) => {
      const when = e.allDay ? t('day.allDay') : formatTime(e.startMs, locale())
      return `${when} ${e.summary}`
    })
    if (events.length > CARD_MAX_EVENTS) {
      shown.push(t('provider.more', { count: events.length - CARD_MAX_EVENTS }))
    }
    return {
      id: EXT_ID,
      title: t('provider.todayTitle', {
        date: formatShortDate(now, locale()),
        count: events.length,
      }),
      value: shown.length ? shown.join(' · ') : t('provider.noEventsToday'),
      confidence: 0.9,
      execute: { channel: 'open', payload: {} },
    }
  }

  async function prefs(): Promise<CalendarPrefs> {
    const read = async (key: string): Promise<string | null> => {
      const v = await core.settings.read<string | number>(key)
      return v === null || v === undefined ? null : String(v)
    }
    const num = (v: string | null, fallback: number): number => {
      const n = v === null || v === '' ? NaN : Number(v)
      return Number.isFinite(n) && n >= 0 ? n : fallback
    }
    const [weekStart, duration, reminder, calendar] = await Promise.all([
      read('weekStart'),
      read('defaultDuration'),
      read('defaultReminder'),
      read('defaultCalendar'),
    ])
    return {
      weekStart: weekStart === 'sunday' ? 0 : 1,
      defaultDuration: num(duration, 60) || 60,
      defaultReminder: num(reminder, 15),
      defaultCalendar: calendar?.trim() ?? '',
    }
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: EvalItem[] }> => {
      const p = (payload ?? {}) as EvalPayload
      if (p.glance) {
        const s = await upcoming()
        const next = nextEvent(s.events, Date.now())
        if (!next) return { items: [] }
        const time = formatTime(next.startMs, locale())
        return {
          items: [
            {
              id: EXT_ID,
              title: t('glance.next', { time, title: next.summary }),
              glanceShort: time,
              subtitle: `${formatEventTime(next, locale(), dayLabels())} · ${next.calendarName}`,
              execute: { channel: 'open', payload: {} },
            },
          ],
        }
      }
      const text = (p.text ?? '').trim()
      if (!text) return { items: [] }
      if (isAgendaKeyword(text)) return { items: [todayCard(await upcoming())] }

      const { defaultDuration } = await prefs()
      const draft = parseDraft(text, Date.now(), { defaultDurationMs: defaultDuration * 60_000 })
      if (!draft) return { items: [] }
      const when = `${draft.title} — ${formatDraftWhen(draft, Date.now(), locale(), dayLabels())}`
      return {
        items: [
          {
            id: EXT_ID,
            title: t('provider.addTitle'),
            subtitle: when,
            value: when,
            icon: 'calendar',
            display: 'row',
            confidence: 0.7,
            execute: { channel: 'compose', payload: { text } },
          },
        ],
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle('open', async (): Promise<OpenToolResult> => openTool, { expose: 'public' })

  core.ipc.handle(
    'compose',
    async (payload: unknown): Promise<OpenToolResult> => {
      const text = ((payload ?? {}) as ComposePayload).text ?? ''
      const { defaultDuration } = await prefs()
      const draft = parseDraft(text, Date.now(), { defaultDurationMs: defaultDuration * 60_000 })
      pendingDraft = draft ? { draft, at: Date.now() } : null
      return openTool
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'installDeps',
    async (): Promise<OpenToolResult> => ({ toolId: PACKAGES_ID, query: EDS_PACKAGES }),
    { expose: 'public' }
  )

  // ── Private (own frontend only) ─────────────────────────────────────────────

  core.ipc.handle('takeDraft', async (): Promise<EventDraft | null> => {
    const pending = pendingDraft
    pendingDraft = null
    if (!pending || Date.now() - pending.at > DRAFT_TTL_MS) return null
    return pending.draft
  })

  core.ipc.handle('prefs', async (): Promise<CalendarPrefs> => prefs())

  core.ipc.handle('refresh', async (): Promise<void> => {
    await refresh(true)
  })

  core.ipc.handle('list', async (payload: unknown): Promise<ListResult> => {
    const p = (payload ?? {}) as Partial<ListPayload>
    if (!str(p.from) || !str(p.to)) fail('bad-args', 'from and to are required')
    const args = ['--from', p.from, '--to', p.to]
    if (str(p.source)) args.push('--source', p.source)
    return call<ListResult>('list', args)
  })

  core.ipc.handle('create', async (payload: unknown): Promise<{ uid: string }> => {
    const input = validateInput(payload)
    const res = await call<{ uid: string }>('create', [JSON.stringify(input)])
    invalidate()
    return res
  })

  core.ipc.handle('update', async (payload: unknown): Promise<{ uid: string }> => {
    const p = (payload ?? {}) as Partial<UpdatePayload>
    const input = validateInput(p)
    const mode = validateScope(p.mode)
    if (!str(p.uid)) fail('bad-args', 'uid is required')
    const body: UpdatePayload = { ...input, uid: p.uid, rid: p.rid ?? null, mode }
    if (str(p.origStart)) body.origStart = p.origStart
    const res = await call<{ uid: string }>('update', [JSON.stringify(body)])
    invalidate()
    return res
  })

  core.ipc.handle('delete', async (payload: unknown): Promise<{ uid: string }> => {
    const p = (payload ?? {}) as Partial<DeletePayload>
    if (!str(p.source) || !str(p.uid)) fail('bad-args', 'source and uid are required')
    const body: DeletePayload = {
      source: p.source,
      uid: p.uid,
      rid: p.rid ?? null,
      mode: validateScope(p.mode),
    }
    const res = await call<{ uid: string }>('delete', [JSON.stringify(body)])
    invalidate()
    return res
  })

  core.ipc.handle('move', async (payload: unknown): Promise<{ uid: string }> => {
    const p = (payload ?? {}) as Partial<MovePayload>
    if (!str(p.source) || !str(p.uid) || !str(p.target)) {
      fail('bad-args', 'source, uid and target are required')
    }
    const body: MovePayload = { source: p.source, uid: p.uid, target: p.target }
    const res = await call<{ uid: string }>('move', [JSON.stringify(body)])
    invalidate()
    return res
  })

  core.ipc.handle('openMap', async (payload: unknown): Promise<void> => {
    const location = ((payload ?? {}) as { location?: string }).location?.trim()
    if (!location) fail('bad-args', 'location is required')
    await core.shell.open(
      `https://www.openstreetmap.org/search?query=${encodeURIComponent(location)}`
    )
  })
}
