import type { HaActionId, HaEntity, HaServiceCall } from '../types.ts'
import { buildServiceCall, climateTemperatureStep, nextClimateTemperature } from './domains.ts'
import {
  planCoverPosition,
  planCoverTilt,
  planLightBrightness,
  planLightColorTemp,
  planSceneOrScript,
} from './domain-controls.ts'
import { patchEntity } from './grouping.ts'

/** An unconfirmed change gives up (and shows HA's real state) after this long. */
export const CONFIRM_TIMEOUT_MS = 25_000

const SWITCH_DOMAINS = new Set(['light', 'switch', 'fan', 'input_boolean'])

export type HaIntent =
  | { kind: 'action'; action: HaActionId }
  /** select.select_option (SmartThings Extras selects). */
  | { kind: 'select'; option: string }
  /** number.set_value. */
  | { kind: 'number'; value: number }
  /** button.press — fire and forget. */
  | { kind: 'press' }
  | { kind: 'hvac'; mode: string }
  | { kind: 'fan'; mode: string }
  | { kind: 'preset'; mode: string }
  | { kind: 'brightness'; pct: number }
  | { kind: 'colorTemp'; kelvin: number }
  | { kind: 'hsColor'; hs: [number, number] }
  | { kind: 'coverPosition'; position: number }
  | { kind: 'coverTilt'; tilt: number }
  | { kind: 'sceneOrScript' }
  | { kind: 'mediaSkip'; direction: 1 | -1 }

/** What HA must report before the optimistic overlay is dropped. */
export type Expectation =
  | { kind: 'state'; oneOf: string[] }
  | { kind: 'stateNot'; value: string }
  | { kind: 'stateNum'; value: number }
  | { kind: 'attr'; name: string; equals: unknown }

export interface PendingChange {
  /** `<entityId>|<field>` — a newer change on the same field replaces the older one. */
  key: string
  entityId: string
  /** UI control that shows the busy indicator (`linked:…`, `hvac:cool`, `temp`, `tile`…). */
  controlId: string
  patch: Partial<HaEntity>
  expect: Expectation
  startedAt: number
}

export interface IntentPlan {
  call: HaServiceCall
  /** `null` when there is nothing to confirm (e.g. cover stop). */
  change: Omit<PendingChange, 'startedAt'> | null
}

function stateChange(
  entity: HaEntity,
  controlId: string,
  state: string,
  accept: string[] = [state]
): Omit<PendingChange, 'startedAt'> {
  return {
    key: `${entity.entityId}|state`,
    entityId: entity.entityId,
    controlId,
    patch: { state },
    expect: { kind: 'state', oneOf: accept },
  }
}

function attrChange(
  entity: HaEntity,
  controlId: string,
  name: string,
  value: unknown
): Omit<PendingChange, 'startedAt'> {
  return {
    key: `${entity.entityId}|${name}`,
    entityId: entity.entityId,
    controlId,
    patch: { attributes: { [name]: value } },
    expect: { kind: 'attr', name, equals: value },
  }
}

/**
 * Service call + optimistic overlay for a user intent. Toggles are sent as explicit
 * on/off so rapid presses converge on what the user sees, not on HA's stale state.
 */
export function planIntent(entity: HaEntity, intent: HaIntent, controlId: string): IntentPlan {
  const { entityId, domain } = entity
  const data = { entity_id: entityId }

  if (intent.kind === 'select') {
    return {
      call: {
        domain: 'select',
        service: 'select_option',
        data: { ...data, option: intent.option },
      },
      change: stateChange(entity, controlId, intent.option),
    }
  }
  if (intent.kind === 'number') {
    return {
      call: { domain: 'number', service: 'set_value', data: { ...data, value: intent.value } },
      change: {
        key: `${entityId}|state`,
        entityId,
        controlId,
        patch: { state: String(intent.value) },
        expect: { kind: 'stateNum', value: intent.value },
      },
    }
  }
  if (intent.kind === 'press') {
    return { call: { domain: 'button', service: 'press', data }, change: null }
  }

  if (intent.kind === 'hvac') {
    return {
      call: {
        domain: 'climate',
        service: 'set_hvac_mode',
        data: { ...data, hvac_mode: intent.mode },
      },
      change: stateChange(entity, controlId, intent.mode),
    }
  }
  if (intent.kind === 'fan') {
    return {
      call: {
        domain: 'climate',
        service: 'set_fan_mode',
        data: { ...data, fan_mode: intent.mode },
      },
      change: attrChange(entity, controlId, 'fan_mode', intent.mode),
    }
  }
  if (intent.kind === 'preset') {
    return {
      call: {
        domain: 'climate',
        service: 'set_preset_mode',
        data: { ...data, preset_mode: intent.mode },
      },
      change: attrChange(entity, controlId, 'preset_mode', intent.mode),
    }
  }
  if (intent.kind === 'brightness') {
    const pct = intent.pct
    return {
      call: planLightBrightness(entity, pct),
      change: {
        key: `${entityId}|brightness`,
        entityId,
        controlId,
        patch: {
          state: pct <= 0 ? 'off' : 'on',
          attributes: { brightness: Math.round((pct / 100) * 255), brightness_pct: pct },
        },
        expect: { kind: 'attr', name: 'brightness', equals: Math.round((pct / 100) * 255) },
      },
    }
  }
  if (intent.kind === 'colorTemp') {
    return {
      call: planLightColorTemp(entity, intent.kelvin),
      change: attrChange(entity, controlId, 'color_temp_kelvin', intent.kelvin),
    }
  }
  if (intent.kind === 'hsColor') {
    return {
      call: {
        domain: 'light',
        service: 'turn_on',
        data: { ...data, hs_color: intent.hs },
      },
      change: attrChange(entity, controlId, 'hs_color', intent.hs),
    }
  }
  if (intent.kind === 'coverPosition') {
    return {
      call: planCoverPosition(entity, intent.position),
      change: attrChange(entity, controlId, 'current_position', intent.position),
    }
  }
  if (intent.kind === 'coverTilt') {
    return {
      call: planCoverTilt(entity, intent.tilt),
      change: attrChange(entity, controlId, 'current_tilt_position', intent.tilt),
    }
  }
  if (intent.kind === 'sceneOrScript') {
    const call = planSceneOrScript(entity)
    if (entity.domain === 'script' && entity.state === 'on') {
      return { call, change: stateChange(entity, controlId, 'off') }
    }
    if (entity.domain === 'script') {
      return { call, change: stateChange(entity, controlId, 'on', ['on', 'off']) }
    }
    return { call, change: null }
  }
  if (intent.kind === 'mediaSkip') {
    return {
      call: {
        domain: 'media_player',
        service: intent.direction > 0 ? 'media_next_track' : 'media_previous_track',
        data,
      },
      change: null,
    }
  }

  const { action } = intent

  if (
    SWITCH_DOMAINS.has(domain) &&
    (action === 'toggle' || action === 'turnOn' || action === 'turnOff')
  ) {
    const on = action === 'toggle' ? entity.state !== 'on' : action === 'turnOn'
    return {
      call: { domain, service: on ? 'turn_on' : 'turn_off', data },
      change: stateChange(entity, controlId, on ? 'on' : 'off'),
    }
  }

  if (domain === 'lock' && (action === 'toggle' || action === 'lock' || action === 'unlock')) {
    const lock = action === 'toggle' ? entity.state !== 'locked' : action === 'lock'
    return {
      call: { domain: 'lock', service: lock ? 'lock' : 'unlock', data },
      change: stateChange(entity, controlId, lock ? 'locked' : 'unlocked'),
    }
  }

  if (domain === 'cover' && (action === 'open' || action === 'close')) {
    const open = action === 'open'
    return {
      call: buildServiceCall(entity, action),
      change: stateChange(
        entity,
        controlId,
        open ? 'opening' : 'closing',
        open ? ['open', 'opening'] : ['closed', 'closing']
      ),
    }
  }

  if (domain === 'climate') {
    if (action === 'warmer' || action === 'cooler') {
      const step = climateTemperatureStep(entity.attributes)
      const temperature = nextClimateTemperature(
        entity.attributes,
        action === 'warmer' ? step : -step
      )
      return {
        call: { domain: 'climate', service: 'set_temperature', data: { ...data, temperature } },
        change: attrChange(entity, controlId, 'temperature', temperature),
      }
    }
    if (action === 'turnOff') {
      return {
        call: { domain: 'climate', service: 'turn_off', data },
        change: stateChange(entity, controlId, 'off'),
      }
    }
    if (action === 'turnOn') {
      // HA restores the last mode; we cannot know which, so only show progress.
      return {
        call: { domain: 'climate', service: 'turn_on', data },
        change: {
          key: `${entityId}|state`,
          entityId,
          controlId,
          patch: {},
          expect: { kind: 'stateNot', value: 'off' },
        },
      }
    }
  }

  if (
    domain === 'media_player' &&
    (action === 'toggle' || action === 'turnOn' || action === 'turnOff')
  ) {
    const playing = action === 'toggle' ? entity.state !== 'playing' : action === 'turnOn'
    return {
      call: buildServiceCall(entity, action),
      change: stateChange(entity, controlId, playing ? 'playing' : 'paused', [
        playing ? 'playing' : 'paused',
        'idle',
        'on',
        'off',
      ]),
    }
  }

  return { call: buildServiceCall(entity, action), change: null }
}

export function isSatisfied(entity: HaEntity, exp: Expectation): boolean {
  switch (exp.kind) {
    case 'state':
      return exp.oneOf.includes(entity.state)
    case 'stateNot':
      return entity.state !== exp.value && entity.state !== 'unavailable'
    case 'stateNum':
      return Math.abs(Number(entity.state) - exp.value) < 1e-6
    case 'attr': {
      const v = entity.attributes[exp.name]
      if (typeof v === 'number' && typeof exp.equals === 'number') {
        return Math.abs(v - exp.equals) < 1e-6
      }
      return v === exp.equals
    }
  }
}

export function upsertPending(
  list: PendingChange[],
  change: Omit<PendingChange, 'startedAt'>,
  now: number
): PendingChange[] {
  return [...list.filter((p) => p.key !== change.key), { ...change, startedAt: now }]
}

export function findEntity(entities: HaEntity[], entityId: string): HaEntity | null {
  for (const e of entities) {
    if (e.entityId === entityId) return e
    const l =
      e.linked?.find((x) => x.entityId === entityId) ??
      e.extras?.find((x) => x.entityId === entityId)
    if (l) return l
  }
  return null
}

/** Writes HA's reported state/attributes onto the grouped list (name/related/linked kept). */
function applyFresh(entities: HaEntity[], fresh: HaEntity[]): HaEntity[] {
  const byId = new Map(fresh.map((f) => [f.entityId, f]))
  const take = (e: HaEntity): HaEntity => {
    const f = byId.get(e.entityId)
    return f ? { ...e, state: f.state, attributes: f.attributes, unit: f.unit ?? e.unit } : e
  }
  return entities.map((e) => {
    const top = take(e)
    return {
      ...top,
      ...(e.linked?.length ? { linked: e.linked.map(take) } : {}),
      ...(e.extras?.length ? { extras: e.extras.map(take) } : {}),
    }
  })
}

export interface ReconcileResult {
  entities: HaEntity[]
  pending: PendingChange[]
  expired: PendingChange[]
}

/**
 * Merges fresh HA states and re-applies every still-unconfirmed change on top, so a
 * slow cloud device never flips back to its old state while the command is in flight.
 */
export function reconcile(
  current: HaEntity[],
  fresh: HaEntity[],
  pending: PendingChange[],
  now: number,
  timeoutMs = CONFIRM_TIMEOUT_MS
): ReconcileResult {
  let entities = applyFresh(current, fresh)
  const kept: PendingChange[] = []
  const expired: PendingChange[] = []
  for (const p of pending) {
    const real = findEntity(entities, p.entityId)
    if (!real) continue
    if (isSatisfied(real, p.expect)) continue
    if (now - p.startedAt > timeoutMs) {
      expired.push(p)
      continue
    }
    kept.push(p)
  }
  for (const p of kept) entities = patchEntity(entities, p.entityId, p.patch)
  return { entities, pending: kept, expired }
}

const CONFIRM_SCHEDULE_MS = [350, 600, 900, 1200, 1500, 2000]

/** Delay before the n-th confirmation poll: fast at first, then every 2.5 s. */
export function confirmDelay(attempt: number): number {
  return CONFIRM_SCHEDULE_MS[attempt] ?? 2500
}
