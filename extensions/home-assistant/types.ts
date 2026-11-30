import type { ProviderEvalPayload } from '@nuxyorg/core'
import type { IpcChannelMap } from '@nuxyorg/extension-sdk'

export interface HaCredentials {
  host: string
  token: string
}

/** Raw shape returned by Home Assistant `GET /api/states`. */
export interface RawHaState {
  entity_id: string
  state: string
  attributes: Record<string, unknown>
  /** ISO timestamp from REST; compressed WS uses `lc` instead. */
  last_changed?: string
}

/** Sensor/binary_sensor linked to a climate device (same object-id prefix). */
export interface HaRelatedMetric {
  entityId: string
  key: string
  name: string
  state: string
  unit?: string
  display: string
}

/** Problem badge payload computed in the backend (see utils/problems.ts). */
export interface HaProblem {
  id: 'filter' | 'unavailable' | 'battery' | 'abnormalTemp' | 'doorOpen' | 'plugOffWatts'
  severity: 'warning' | 'critical'
  titleKey: string
  detailKey: string
  detailVars?: Record<string, string | number>
  entityId: string
  value: string
  action?: { kind: 'resetFilter'; entityId: string } | { kind: 'none' }
}

export interface HaEntity {
  entityId: string
  domain: string
  name: string
  state: string
  /** Home Assistant area name when the entity is assigned to one (Spec 07). */
  area?: string
  unit?: string
  attributes: Record<string, unknown>
  /** Epoch ms of HA `last_changed` (unavailable / door-open timing). */
  lastChangedMs?: number
  /** Sibling HA sensors folded onto climate / switch / light / binary_sensor parents. */
  related?: HaRelatedMetric[]
  /** Climate only: same-device toggles (display light, beep…) folded into the card. */
  linked?: HaEntity[]
  /**
   * Climate only: entities from the SmartThings Extras HA integration on the same device
   * (air-flow direction, AI Motion Wind, cleaning, away saving, …).
   */
  extras?: HaEntity[]
  /** Active (unacknowledged) problems for the `!` badge — filled by the backend. */
  problems?: HaProblem[]
}

export type HaConnectionState = 'ready' | 'misconfigured' | 'unreachable' | 'auth_failed' | 'error'

export interface HaStatusResult {
  state: HaConnectionState
  message?: string
  host?: string
  entityCount?: number
}

export interface ListEntitiesPayload {
  query?: string
}

export interface CallServicePayload {
  entityId: string
  domain: string
  service: string
  data?: Record<string, unknown>
}

export interface StatesPayload {
  entityIds: string[]
}

export interface EntityIdPayload {
  entityId: string
}

export interface SetClimatePayload {
  entityId: string
  temperature?: number
  hvacMode?: string
}

export type HaActionId =
  | 'toggle'
  | 'turnOn'
  | 'turnOff'
  | 'lock'
  | 'unlock'
  | 'open'
  | 'close'
  | 'stop'
  | 'warmer'
  | 'cooler'

export interface HaServiceCall {
  domain: string
  service: string
  data: Record<string, unknown>
}

export interface OpenToolPayload {
  query: string
}

export interface OpenToolResult {
  toolId: string
  query: string
}

/** Item returned by the omnibar `eval` channel. */
export interface HaEvalItem {
  id: string
  title: string
  subtitle: string
  icon: string
  execute:
    | { channel: 'ha:toggle'; payload: EntityIdPayload }
    | { channel: 'ha:open'; payload: OpenToolPayload }
    | {
        channel: 'ha:command'
        payload: {
          entityId: string
          domain: string
          service: string
          data?: Record<string, unknown>
        }
      }
  /** Shift+Enter opens the tool filtered to this entity. */
  toolQuery: string
  confidence: number
}

/** Card footprint in grid cells (width × height). */
export type HaCardSize = '1x1' | '1x2' | '2x1' | '2x2' | '3x3'

/** What a switch-like tile shows when it also has related metrics. */
export type HaCardMode = 'switch' | 'detail' | 'both'

/** Persisted free-grid placement (see utils/layout.ts). */
export interface HaLayoutItem {
  col: number
  row: number
  hidden?: boolean
  size?: HaCardSize
  mode?: HaCardMode
}

/** @deprecated Prefer HaLayoutV2 — normalizeLayout migrates v1 → v2. */
export interface HaLayoutV1 {
  version: 1
  items: Record<string, HaLayoutItem>
}

export interface HaLayoutV2 {
  version: 2
  items: Record<string, HaLayoutItem>
  /** Spec 07: entity ids removed from the board (or migrated from `hidden`); not auto-packed. */
  skipped?: string[]
}

/** Current on-disk layout shape. */
export type HaLayout = HaLayoutV2

export interface IpcChannels extends IpcChannelMap {
  getStatus: { input: void; output: HaStatusResult }
  list: { input: ListEntitiesPayload | void; output: HaEntity[] }
  callService: { input: CallServicePayload; output: HaEntity[] }
  states: { input: StatesPayload; output: HaEntity[] }
  toggle: { input: EntityIdPayload; output: void }
  turnOn: { input: EntityIdPayload; output: void }
  turnOff: { input: EntityIdPayload; output: void }
  setClimate: { input: SetClimatePayload; output: void }
  /** @deprecated Always 0 — live updates use the WebSocket push path. */
  getRefreshSeconds: { input: void; output: number }
  watch: { input: void; output: void }
  unwatch: { input: void; output: void }
  resync: { input: void; output: HaEntity[] }
  openUi: { input: void; output: void }
  getLayout: { input: void; output: HaLayout }
  setLayout: { input: HaLayout; output: HaLayout }
  /** Downsampled history series for sparkline / detail chart (Spec 06). */
  getHistory: {
    input: {
      entityIds: string[]
      range?: '24h' | '7d' | '30d'
      compare?: boolean
    }
    output: {
      series: Record<string, Array<{ t: number; v: number | null; min?: number; max?: number }>>
      compare?: Record<string, Array<{ t: number; v: number | null; min?: number; max?: number }>>
    }
  }
  acknowledgeProblem: {
    input: { entityId: string; problemId: HaProblem['id']; value: string }
    output: HaEntity[]
  }
  eval: { input: ProviderEvalPayload; output: { items: HaEvalItem[] } }
  'ha:toggle': { input: EntityIdPayload; output: void }
  'ha:open': { input: OpenToolPayload; output: OpenToolResult }
  'ha:command': {
    input: {
      entityId: string
      domain: string
      service: string
      data?: Record<string, unknown>
    }
    output: void
  }
}
