import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { ShellAction } from '@nuxyorg/core'
import { dualAxisKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { invoke } from './utils/ipc.ts'
import { mapHaError } from './utils/ha-client.ts'
import {
  actionsForDomain,
  buildServiceCall,
  climateTemperatureStep,
  nextClimateTemperature,
  primaryAction,
} from './utils/domains.ts'
import {
  buildClimateControlRows,
  climateControlAt,
  moveClimateFocus,
  type ClimateControl,
} from './utils/climate-controls.ts'
import type { HaActionId, HaConnectionState, HaEntity } from './types.ts'

const EXT_ID = 'com.nuxy.home-assistant'

/** Instant UI feedback for simple on/off-style actions before HA confirms. */
export function optimisticEntityState(
  entity: HaEntity,
  action: HaActionId
): Partial<HaEntity> | null {
  switch (action) {
    case 'toggle': {
      if (entity.domain === 'lock') {
        return { state: entity.state === 'locked' ? 'unlocked' : 'locked' }
      }
      if (entity.domain === 'cover') return null
      if (entity.domain === 'climate') return null
      return { state: entity.state === 'on' ? 'off' : 'on' }
    }
    case 'turnOn':
    case 'open':
    case 'unlock':
      if (entity.domain === 'climate') {
        const modes = entity.attributes.hvac_modes
        const preferred =
          Array.isArray(modes) && modes.includes('heat')
            ? 'heat'
            : Array.isArray(modes) && modes.includes('cool')
              ? 'cool'
              : 'heat'
        return { state: preferred }
      }
      return {
        state: action === 'unlock' ? 'unlocked' : action === 'open' ? 'open' : 'on',
      }
    case 'turnOff':
    case 'close':
    case 'lock':
      return {
        state: action === 'lock' ? 'locked' : action === 'close' ? 'closed' : 'off',
      }
    case 'warmer':
    case 'cooler': {
      if (entity.domain !== 'climate') return null
      const step = climateTemperatureStep(entity.attributes)
      const temperature = nextClimateTemperature(
        entity.attributes,
        action === 'warmer' ? step : -step
      )
      return {
        attributes: { ...entity.attributes, temperature },
      }
    }
    default:
      return null
  }
}

export interface HomeAssistantState {
  entities: HaEntity[]
  query: string
  selectedIndex: number
  /** Column count for 2D arrow navigation (synced from the CSS grid). */
  gridCols: number
  /** When set, keyboard focus is inside this climate card. */
  detailEntityId: string | null
  /** Focused control row/col inside the climate card. */
  climateFocusRow: number
  climateFocusCol: number
  /** Full related-sensor grid on climate cards (Ctrl+K toggle). */
  showClimateSensors: boolean
  loading: boolean
  error: string | null
  connectionState: HaConnectionState | null
  actionError: string | null
  pendingEntityId: string | null
}

export class HomeAssistantController extends BaseExtensionController<HomeAssistantState> {
  private pollTimer: ReturnType<typeof setInterval> | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        entities: [],
        query: '',
        selectedIndex: -1,
        gridCols: 3,
        detailEntityId: null,
        climateFocusRow: 0,
        climateFocusCol: 0,
        showClimateSensors: false,
        loading: false,
        error: null,
        connectionState: null,
        actionError: null,
        pendingEntityId: null,
      },
      onUpdate
    )
  }

  setGridCols(cols: number): void {
    const next = Math.max(1, Math.floor(cols) || 1)
    if (next === this.state.gridCols) return
    this.store.setState({ gridCols: next })
  }

  get detailEntity(): HaEntity | null {
    const id = this.state.detailEntityId
    if (!id) return null
    return this.state.entities.find((e) => e.entityId === id) ?? null
  }

  climateControlRows(entity?: HaEntity | null): ReturnType<typeof buildClimateControlRows> {
    const target = entity ?? this.detailEntity
    if (!target) return []
    return buildClimateControlRows(target)
  }

  enterDetail(entityId: string, focusId?: string): void {
    const items = this.filteredEntities
    const idx = items.findIndex((e) => e.entityId === entityId)
    const entity = items[idx] ?? this.state.entities.find((e) => e.entityId === entityId)
    let climateFocusRow = 0
    let climateFocusCol = 0
    if (entity && focusId) {
      const rows = buildClimateControlRows(entity)
      outer: for (let r = 0; r < rows.length; r++) {
        const c = rows[r]!.findIndex((ctrl) => ctrl.id === focusId)
        if (c >= 0) {
          climateFocusRow = r
          climateFocusCol = c
          break outer
        }
      }
    }
    this.store.setState({
      detailEntityId: entityId,
      selectedIndex: idx >= 0 ? idx : this.state.selectedIndex,
      climateFocusRow,
      climateFocusCol,
      actionError: null,
    })
    window.core?.shell?.controlOmniBar('hide')
    window.core?.shell?.refreshShellActions()
  }

  exitDetail(): void {
    if (!this.state.detailEntityId) return
    this.store.setState({
      detailEntityId: null,
      climateFocusRow: 0,
      climateFocusCol: 0,
      actionError: null,
    })
    window.core?.shell?.refreshShellActions()
  }

  moveClimateFocus(dir: 'up' | 'down' | 'left' | 'right'): void {
    const entity = this.detailEntity
    if (!entity) return
    const next = moveClimateFocus(
      buildClimateControlRows(entity),
      this.state.climateFocusRow,
      this.state.climateFocusCol,
      dir
    )
    if (next.row === this.state.climateFocusRow && next.col === this.state.climateFocusCol) return
    this.store.setState({ climateFocusRow: next.row, climateFocusCol: next.col })
    window.core?.shell?.refreshShellActions()
  }

  toggleClimateSensors(): void {
    this.store.setState({ showClimateSensors: !this.state.showClimateSensors })
    window.core?.shell?.refreshShellActions()
  }

  climateHasSensors(entity?: HaEntity | null): boolean {
    const target = entity ?? this.detailEntity
    return (target?.related?.length ?? 0) > 0
  }

  activateFocusedClimateControl(): void {
    const entity = this.detailEntity
    if (!entity) return
    const control = climateControlAt(
      buildClimateControlRows(entity),
      this.state.climateFocusRow,
      this.state.climateFocusCol
    )
    if (control) void this.runClimateControl(entity, control)
  }

  async runClimateControl(entity: HaEntity, control: ClimateControl): Promise<void> {
    switch (control.kind) {
      case 'cooler':
        await this.runAction(entity, 'cooler')
        return
      case 'warmer':
        await this.runAction(entity, 'warmer')
        return
      case 'power': {
        const off = entity.state.toLowerCase() === 'off'
        await this.runAction(entity, off ? 'turnOn' : 'turnOff')
        return
      }
      case 'hvac':
        await this.setClimateHvacMode(entity, control.mode)
        return
      case 'fan':
        await this.setClimateFanMode(entity, control.mode)
        return
      case 'preset':
        await this.setClimatePresetMode(entity, control.mode)
        return
    }
  }

  get filteredEntities(): HaEntity[] {
    const q = this.state.query.trim().toLowerCase()
    if (!q) return this.state.entities
    return this.state.entities.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.entityId.toLowerCase().includes(q) ||
        e.domain.toLowerCase().includes(q)
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    this.store.setState({ loading: true })
    void this.refresh().then(() => void this.startPolling())
    this.bindActions()
  }

  disconnect(): void {
    this.stopPolling()
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    window.core?.shell?.registerShellActions(null)
    this.t.destroy()
  }

  private async startPolling(): Promise<void> {
    this.stopPolling()
    let seconds = 0
    try {
      seconds = await invoke<number>('getRefreshSeconds')
    } catch {
      seconds = 0
    }
    if (seconds <= 0) return
    this.pollTimer = setInterval(() => void this.refresh(), seconds * 1000)
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query, selectedIndex: -1, detailEntityId: null, actionError: null })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    if (this.state.detailEntityId) return
    const prev = this.state.selectedIndex
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  async refresh(): Promise<void> {
    try {
      const entities = await invoke<HaEntity[]>('list')
      const detailStillThere =
        this.state.detailEntityId != null &&
        entities.some((e) => e.entityId === this.state.detailEntityId)
      this.store.setState({
        entities,
        loading: false,
        error: null,
        connectionState: null,
        actionError: null,
        pendingEntityId: null,
        detailEntityId: detailStillThere ? this.state.detailEntityId : null,
      })
    } catch (err) {
      if (err instanceof Error) {
        const mapped = mapHaError(err)
        this.store.setState({
          loading: false,
          error: mapped.message,
          connectionState: mapped.state,
        })
      } else {
        this.store.setState({
          loading: false,
          error: 'Failed to load entities',
          connectionState: 'error',
        })
      }
    }
    window.core?.shell?.refreshShellActions()
  }

  async openUi(): Promise<void> {
    try {
      await invoke('openUi')
    } catch (err) {
      this.store.setState({
        actionError: err instanceof Error ? err.message : 'Failed to open Home Assistant',
      })
    }
  }

  async runAction(entity: HaEntity, action: HaActionId): Promise<void> {
    this.store.setState({ actionError: null })
    const optimistic = optimisticEntityState(entity, action)
    if (optimistic) {
      this.store.setState({
        entities: this.state.entities.map((e) =>
          e.entityId === entity.entityId
            ? {
                ...e,
                ...optimistic,
                attributes: optimistic.attributes
                  ? { ...e.attributes, ...optimistic.attributes }
                  : e.attributes,
              }
            : e
        ),
      })
    } else {
      this.store.setState({ pendingEntityId: entity.entityId })
    }
    window.core?.shell?.refreshShellActions()
    try {
      const call = buildServiceCall(entity, action)
      await invoke('callService', {
        entityId: entity.entityId,
        domain: call.domain,
        service: call.service,
        data: call.data,
      })
      await this.refresh()
    } catch (err) {
      this.store.setState({
        pendingEntityId: null,
        actionError: err instanceof Error ? err.message : 'Action failed',
      })
      // Re-sync from HA so a failed optimistic flip does not stick.
      await this.refresh()
    }
  }

  async setClimateHvacMode(entity: HaEntity, hvacMode: string): Promise<void> {
    await this.runClimateService(
      entity,
      'set_hvac_mode',
      { hvac_mode: hvacMode },
      {
        state: hvacMode,
      }
    )
  }

  async setClimateFanMode(entity: HaEntity, fanMode: string): Promise<void> {
    await this.runClimateService(
      entity,
      'set_fan_mode',
      { fan_mode: fanMode },
      {
        attributes: { ...entity.attributes, fan_mode: fanMode },
      }
    )
  }

  async setClimatePresetMode(entity: HaEntity, presetMode: string): Promise<void> {
    await this.runClimateService(
      entity,
      'set_preset_mode',
      { preset_mode: presetMode },
      {
        attributes: { ...entity.attributes, preset_mode: presetMode },
      }
    )
  }

  private async runClimateService(
    entity: HaEntity,
    service: string,
    data: Record<string, unknown>,
    optimistic: Partial<HaEntity>
  ): Promise<void> {
    this.store.setState({
      actionError: null,
      entities: this.state.entities.map((e) =>
        e.entityId === entity.entityId
          ? {
              ...e,
              ...optimistic,
              attributes: optimistic.attributes
                ? { ...e.attributes, ...optimistic.attributes }
                : e.attributes,
            }
          : e
      ),
    })
    window.core?.shell?.refreshShellActions()
    try {
      await invoke('callService', {
        entityId: entity.entityId,
        domain: 'climate',
        service,
        data: { entity_id: entity.entityId, ...data },
      })
      await this.refresh()
    } catch (err) {
      this.store.setState({
        actionError: err instanceof Error ? err.message : 'Action failed',
      })
      await this.refresh()
    }
  }

  getKeyActions(): ShellAction[] {
    return this.buildActions()
  }

  private bindActions(): void {
    window.core?.shell?.registerShellActions(() => this.buildActions())
    this.cleanups.push(() => {
      window.core?.shell?.registerShellActions(null)
    })
  }

  private buildActions(): ShellAction[] {
    const t = this.t.t
    const items = this.filteredEntities
    const { selectedIndex, pendingEntityId, detailEntityId } = this.state
    const inDetail = !!detailEntityId
    const detailEntity = this.detailEntity
    const selected = selectedIndex >= 0 ? items[selectedIndex] : null
    const busy =
      (!!selected && pendingEntityId === selected.entityId) ||
      (!!detailEntity && pendingEntityId === detailEntity.entityId)
    const available = selected ? new Set(actionsForDomain(selected.domain)) : new Set<HaActionId>()
    const climateSelected = selected?.domain === 'climate'
    const climateTarget = inDetail ? detailEntity : null

    const cols = Math.max(1, this.state.gridCols)
    const actions: ShellAction[] = [
      {
        id: 'ha-back',
        key: 'Escape',
        label: t('actions.back'),
        breadcrumb: [detailEntity?.name ?? detailEntityId ?? ''],
        hint: 'Esc',
        activeOn: () => inDetail,
        handler: () => this.exitDetail(),
      },
      {
        id: 'ha-back-backspace',
        key: 'Backspace',
        label: t('actions.back'),
        activeOn: () => inDetail && this.state.query === '',
        handler: () => this.exitDetail(),
      },
      dualAxisKeyAction({
        id: 'ha-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => !inDetail && items.length > 0,
        up: () => {
          this.setSelectedIndex((prev) => {
            if (prev < 0) return prev
            const next = prev - cols
            if (next < 0) {
              window.core?.shell?.controlOmniBar('show')
              return -1
            }
            return next
          })
        },
        down: () => {
          this.setSelectedIndex((prev) => {
            if (prev === -1) {
              window.core?.shell?.controlOmniBar('hide')
              return items.length > 0 ? 0 : -1
            }
            const next = prev + cols
            return next < items.length ? next : prev
          })
        },
        left: () => this.setSelectedIndex((prev) => (prev > 0 ? prev - 1 : prev)),
        right: () =>
          this.setSelectedIndex((prev) => (prev >= 0 && prev + 1 < items.length ? prev + 1 : prev)),
      }),
      dualAxisKeyAction({
        id: 'ha-climate-nav',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => inDetail && !!climateTarget,
        up: () => this.moveClimateFocus('up'),
        down: () => this.moveClimateFocus('down'),
        left: () => this.moveClimateFocus('left'),
        right: () => this.moveClimateFocus('right'),
      }),
      {
        id: 'ha-primary',
        key: 'Enter',
        label: (() => {
          if (climateSelected && !inDetail) return t('actions.control')
          if (inDetail) return t('actions.apply')
          const action = selected ? primaryAction(selected) : null
          return action ? t(`actions.${action}`) : t('actions.toggle')
        })(),
        hint: '↵',
        activeOn: () => {
          if (!selected || busy) return false
          if (climateSelected) return true
          if (inDetail) return false
          return primaryAction(selected) !== null
        },
        handler: () => {
          if (!selected) return
          if (selected.domain === 'climate') {
            if (!inDetail) {
              this.enterDetail(selected.entityId)
              return
            }
            this.activateFocusedClimateControl()
            return
          }
          const action = primaryAction(selected)
          if (!action) return
          void this.runAction(selected, action)
        },
      },
      {
        id: 'ha-on',
        key: 'o',
        label:
          selected?.domain === 'lock'
            ? t('actions.unlock')
            : selected?.domain === 'cover'
              ? t('actions.open')
              : t('actions.turnOn'),
        section: 'actions',
        showInMenu:
          !inDetail &&
          !climateSelected &&
          !!selected &&
          (available.has('turnOn') || available.has('unlock') || available.has('open')),
        activeOn: () =>
          !inDetail &&
          !climateSelected &&
          !!selected &&
          !busy &&
          (available.has('turnOn') || available.has('unlock') || available.has('open')),
        handler: () => {
          if (!selected) return
          const action: HaActionId = available.has('unlock')
            ? 'unlock'
            : available.has('open')
              ? 'open'
              : 'turnOn'
          void this.runAction(selected, action)
        },
      },
      {
        id: 'ha-off',
        key: 'f',
        label:
          selected?.domain === 'lock'
            ? t('actions.lock')
            : selected?.domain === 'cover'
              ? t('actions.close')
              : t('actions.turnOff'),
        section: 'actions',
        showInMenu:
          !inDetail &&
          !climateSelected &&
          !!selected &&
          (available.has('turnOff') || available.has('lock') || available.has('close')),
        activeOn: () =>
          !inDetail &&
          !climateSelected &&
          !!selected &&
          !busy &&
          (available.has('turnOff') || available.has('lock') || available.has('close')),
        handler: () => {
          if (!selected) return
          const action: HaActionId = available.has('lock')
            ? 'lock'
            : available.has('close')
              ? 'close'
              : 'turnOff'
          void this.runAction(selected, action)
        },
      },
      {
        id: 'ha-warmer',
        key: '+',
        label: t('actions.warmer'),
        section: 'actions',
        showInMenu: false,
        activeOn: () => !!climateTarget && !busy,
        handler: () => climateTarget && void this.runAction(climateTarget, 'warmer'),
      },
      {
        id: 'ha-cooler',
        key: '-',
        label: t('actions.cooler'),
        section: 'actions',
        showInMenu: false,
        activeOn: () => !!climateTarget && !busy,
        handler: () => climateTarget && void this.runAction(climateTarget, 'cooler'),
      },
      {
        id: 'ha-stop',
        key: 's',
        label: t('actions.stop'),
        section: 'actions',
        showInMenu: !inDetail && !!selected && available.has('stop'),
        activeOn: () => !inDetail && !!selected && !busy && available.has('stop'),
        handler: () => selected && void this.runAction(selected, 'stop'),
      },
      {
        id: 'ha-toggle-sensors',
        key: 'm',
        label: this.state.showClimateSensors ? t('actions.hideSensors') : t('actions.showSensors'),
        section: 'actions',
        showInMenu: inDetail && !!climateTarget && (climateTarget.related?.length ?? 0) > 0,
        activeOn: () => inDetail && !!climateTarget && (climateTarget.related?.length ?? 0) > 0,
        handler: () => this.toggleClimateSensors(),
      },
      {
        id: 'ha-refresh',
        key: 'r',
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => !this.state.loading,
        handler: () => void this.refresh(),
      },
      {
        id: 'ha-open-ui',
        key: 'u',
        modifiers: ['ctrl'],
        label: t('actions.openUi'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => true,
        handler: () => void this.openUi(),
      },
    ]

    return actions
  }
}
