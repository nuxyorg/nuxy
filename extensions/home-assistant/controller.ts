import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { ShellAction } from '@nuxyorg/core'
import { dualAxisKeyAction, pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { invoke } from './utils/ipc.ts'
import { mapHaError } from './utils/ha-client.ts'
import { actionsForDomain, primaryAction } from './utils/domains.ts'
import {
  confirmDelay,
  planIntent,
  reconcile,
  upsertPending,
  type HaIntent,
  type PendingChange,
} from './utils/pending.ts'
import {
  buildClimateControlRows,
  climateControlAt,
  moveClimateFocus,
  usableWinds,
  type ClimateControl,
} from './utils/climate-controls.ts'
import { entityMatchesQuery, patchEntity } from './utils/grouping.ts'
import { tempAdjustable } from './utils/samsung-ac.ts'
import {
  airflowModel,
  columnInHorizontalSwingRange,
  filterAlert,
  motionWindModel,
  nextSelectOption,
  type AirflowAxis,
} from './utils/ac-extras.ts'

/** Temperature edits are sent once the arrows have been still this long. */
export const TEMP_SEND_DELAY_MS = 600
import { moveGridSelection, type GridDir } from './utils/grid-nav.ts'
import {
  EMPTY_LAYOUT,
  addAllFromGroup,
  addItemAt,
  availableEntities,
  cellOutside,
  cycleItemMode,
  cycleItemSize,
  editGridSlots,
  filterAvailableEntities,
  footprint,
  itemAtCell,
  moveItem,
  normalizeLayout,
  packDefaults,
  pruneLayout,
  removeItem,
  visibleEntities,
  type Footprint,
  type LayoutDir,
} from './utils/layout.ts'
import { isEnergySensor, qualifiesForHistory, type HistoryRange } from './utils/history.ts'
import { moveHistoryCursor } from './utils/history-stats.ts'
import {
  spatialMoveWithMemory,
  type NavMemory,
  type SpatialDir,
  type SpatialItem,
} from './utils/spatial-nav.ts'
import type { HaLayout } from './types.ts'
import {
  applyTransport,
  initialConnectionStatus,
  noteOfflineToast,
  shouldBlockActions,
  statusBarText,
  visibleUi,
  type ConnectionStatusState,
  type LiveConnectionUi,
  type TransportSignal,
} from './utils/connection-status.ts'
import {
  GRID_VIEW,
  breadcrumbLabels,
  currentView,
  isSectionView,
  popToGrid,
  popView,
  pushSection,
  type HaSection,
  type HaView,
  type SectionView,
} from './utils/views.ts'
import {
  ADJUST_SEND_DELAY_MS,
  COLOR_PRESETS,
  brightnessPct,
  coverPosition,
  coverSupportsTilt,
  coverTilt,
  lightCapabilities,
  nextBrightness,
  nextColorTempKelvin,
  nextCoverPosition,
  nextCoverTilt,
  scriptFields,
} from './utils/domain-controls.ts'

/** Debounce before writing layout.json after an edit. */
export const LAYOUT_SAVE_DELAY_MS = 300

/**
 * On-screen boxes supplied by the view so arrows follow real positions. `controls` are
 * the focused climate card's controls (id = control id); `tiles` are the grid cards
 * (id = list index). Without it (tests, first paint) the row/col model is used.
 */
export interface NavLayoutProvider {
  controls(): SpatialItem[]
  tiles(): SpatialItem[]
}
import type { HaActionId, HaConnectionState, HaEntity } from './types.ts'

const EXT_ID = 'com.nuxy.home-assistant'

/**
 * Last entity list seen in this window session: reopening the tool shows it at once
 * (no loading screen) while a fresh list loads behind it.
 */
let entitySnapshot: HaEntity[] | null = null

/** Test hook: forget the snapshot. */
export function resetEntitySnapshot(): void {
  entitySnapshot = null
}

export interface HomeAssistantState {
  entities: HaEntity[]
  query: string
  selectedIndex: number
  /** Column count for 2D arrow navigation (synced from the CSS grid). */
  gridCols: number
  /** Free-grid placement + visibility (persisted). */
  layout: HaLayout
  /** Ctrl+E: reposition / remove / add cards. */
  layoutEdit: boolean
  /** Empty-cell focus while editing (`null` = a card is focused via selectedIndex). */
  editCell: { col: number; row: number } | null
  /** Add-picker open over `editCell`. */
  addPicker: boolean
  addPickerIndex: number
  /** Undo stack for the current edit session (layouts before each mutating action). */
  editUndo: HaLayout[]
  /** Redo stack (cleared on a new mutating action). */
  editRedo: HaLayout[]
  /** When set, keyboard focus is inside this climate card. */
  detailEntityId: string | null
  /** Focused control row/col inside the climate card. */
  climateFocusRow: number
  climateFocusCol: number
  /** Inside the card: arrows adjust the temperature, or move in the open preset list. */
  climateEdit: 'temp' | 'airflow' | 'wind' | 'problems' | 'number' | null
  /** Entity whose problems popover is open (tiles + AC). */
  problemsEntityId: string | null
  /** Highlighted row inside the problems popover. */
  problemsFocusIndex: number
  /** Tile adjust mode for lights / covers (spec 09). */
  tileEdit: 'brightness' | 'cover' | 'color' | null
  /** Color swatch index while tileEdit === 'color'. */
  colorPresetIndex: number
  /** Number entity being edited with the arrows (climateEdit === 'number'). */
  editEntityId: string | null
  /** Inside the air-flow popover: what the arrows / Enter act on. */
  airFocus: 'pad' | 'range'
  /** Highlighted swing-range option while airFocus === 'range'. */
  airRangeIndex: number
  /** Highlighted option in the AI wind popover (index into windOptions()). */
  windIndex: number
  /**
   * Navigation stack: grid root, then drill-in section panels (More / readings / …).
   * Spec 05 — replaces inline `showMore` / `showClimateSensors` expand.
   */
  views: HaView[]
  loading: boolean
  error: string | null
  connectionState: HaConnectionState | null
  /** Live WS/REST link overlay (spec 02) — separate from first-load `connectionState`. */
  link: ConnectionStatusState
  actionError: string | null
  /** Entity whose fire-and-forget call (e.g. cover stop) is in flight. */
  pendingEntityId: string | null
  /** Sent but not yet confirmed by HA; drawn optimistically with a busy indicator. */
  pending: PendingChange[]
  /** Spec 06: downsampled series keyed by entity id (sparkline / detail chart). */
  history: Record<string, Array<number | null>>
  /** Previous-period overlay when compare is on. */
  historyCompare: Record<string, Array<number | null>>
  /** Active detail-chart range. */
  historyRange: HistoryRange
  /** Whether the previous period overlay is shown. */
  historyCompareOn: boolean
  /** Cursor index inside the open history section. */
  historyCursor: number
}

export class HomeAssistantController extends BaseExtensionController<HomeAssistantState> {
  private confirmTimer: ReturnType<typeof setTimeout> | null = null
  private layoutSaveTimer: ReturnType<typeof setTimeout> | null = null
  private linkTickTimer: ReturnType<typeof setInterval> | null = null
  private confirmAttempt = 0
  private disposed = false
  private navLayout: NavLayoutProvider | null = null
  private controlMemory: NavMemory | null = null
  private tileMemory: NavMemory | null = null
  /** Debounced service calls (temperature, air-flow position, numbers), by entity id. */
  private queued = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; send: () => Promise<void> }
  >()

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        entities: [],
        query: '',
        selectedIndex: -1,
        gridCols: 5,
        layout: EMPTY_LAYOUT,
        layoutEdit: false,
        editCell: null,
        addPicker: false,
        addPickerIndex: 0,
        editUndo: [],
        editRedo: [],
        detailEntityId: null,
        climateFocusRow: 0,
        climateFocusCol: 0,
        climateEdit: null,
        problemsEntityId: null,
        problemsFocusIndex: 0,
        tileEdit: null,
        colorPresetIndex: 0,
        editEntityId: null,
        airFocus: 'pad',
        airRangeIndex: 0,
        windIndex: 0,
        views: [GRID_VIEW],
        loading: false,
        error: null,
        connectionState: null,
        link: initialConnectionStatus(),
        actionError: null,
        pendingEntityId: null,
        pending: [],
        history: {},
        historyCompare: {},
        historyRange: '24h',
        historyCompareOn: false,
        historyCursor: 0,
      },
      onUpdate
    )
  }

  /** Tile/chip UI mode after the disconnect grace. */
  get liveUi(): LiveConnectionUi {
    return visibleUi(this.state.link, Date.now())
  }

  get actionsBlocked(): boolean {
    return shouldBlockActions(this.liveUi)
  }

  setLayoutProvider(provider: NavLayoutProvider | null): void {
    this.navLayout = provider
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

  /** Control rows for the card, including the expanded "More" section. */
  private rowsFor(entity: HaEntity): ClimateControl[][] {
    return buildClimateControlRows(entity)
  }

  climateControlRows(entity?: HaEntity | null): ReturnType<typeof buildClimateControlRows> {
    const target = entity ?? this.detailEntity
    if (!target) return []
    return this.rowsFor(target)
  }

  enterDetail(entityId: string, focusId?: string): void {
    const items = this.filteredEntities
    const idx = items.findIndex((e) => e.entityId === entityId)
    const entity = items[idx] ?? this.state.entities.find((e) => e.entityId === entityId)
    let climateFocusRow = 0
    let climateFocusCol = 0
    // Default focus: the temperature (the card's main control), else the first control.
    const target = focusId ?? 'temp'
    if (entity) {
      const rows = this.rowsFor(entity)
      outer: for (let r = 0; r < rows.length; r++) {
        const c = rows[r]!.findIndex((ctrl) => ctrl.id === target)
        if (c >= 0) {
          climateFocusRow = r
          climateFocusCol = c
          break outer
        }
      }
    }
    this.controlMemory = null
    this.endEdit()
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
    this.controlMemory = null
    this.endEdit()
    this.store.setState({
      detailEntityId: null,
      climateFocusRow: 0,
      climateFocusCol: 0,
      actionError: null,
    })
    window.core?.shell?.refreshShellActions()
  }

  moveClimateFocus(dir: SpatialDir): void {
    const entity = this.detailEntity
    if (!entity) return
    const rows = this.rowsFor(entity)
    const spatial = this.spatialClimateFocus(rows, dir)
    const next =
      spatial === undefined
        ? moveClimateFocus(rows, this.state.climateFocusRow, this.state.climateFocusCol, dir)
        : spatial
    if (!next) return
    if (next.row === this.state.climateFocusRow && next.col === this.state.climateFocusCol) return
    this.store.setState({ climateFocusRow: next.row, climateFocusCol: next.col })
    window.core?.shell?.refreshShellActions()
  }

  /** `undefined` = no usable geometry (fall back); `null` = nothing in that direction. */
  private spatialClimateFocus(
    rows: ClimateControl[][],
    dir: SpatialDir
  ): { row: number; col: number } | null | undefined {
    const items = this.navLayout?.controls() ?? []
    const currentId = climateControlAt(
      rows,
      this.state.climateFocusRow,
      this.state.climateFocusCol
    )?.id
    if (!currentId || !items.some((i) => i.id === currentId)) return undefined
    const nextId = spatialMoveWithMemory(items, currentId, dir, this.controlMemory)
    if (!nextId) return null
    for (let r = 0; r < rows.length; r++) {
      const c = rows[r]!.findIndex((ctrl) => ctrl.id === nextId)
      if (c >= 0) {
        this.controlMemory = { from: currentId, to: nextId, dir }
        return { row: r, col: c }
      }
    }
    return null
  }

  climateHasSensors(entity?: HaEntity | null): boolean {
    const target = entity ?? this.detailEntity
    return (target?.related?.length ?? 0) > 0
  }

  get topView(): HaView {
    return currentView(this.state.views)
  }

  get sectionView(): SectionView | null {
    const v = this.topView
    return isSectionView(v) ? v : null
  }

  openSection(
    section: HaSection,
    opts: { entityId?: string; focusReturnId?: string; titleKey?: string } = {}
  ): void {
    const entityId = opts.entityId ?? this.detailEntity?.entityId
    if (!entityId) return
    const titleKey =
      opts.titleKey ??
      ({
        more: 'climate.more',
        readings: 'climate.metrics',
        history: 'climate.metrics',
        detail: 'climate.controls',
        card: 'climate.card',
      }[section] as string)
    let focusReturnId = opts.focusReturnId
    if (!focusReturnId) {
      if (section === 'more') focusReturnId = 'more'
      else if (section === 'readings') focusReturnId = 'temp'
      else {
        const entity = this.state.entities.find((e) => e.entityId === entityId)
        focusReturnId = entity
          ? (climateControlAt(
              this.rowsFor(entity),
              this.state.climateFocusRow,
              this.state.climateFocusCol
            )?.id ?? 'temp')
          : 'temp'
      }
    }
    // Reopening the same section restores session scroll/row when present on a prior entry.
    const prior = [...this.state.views]
      .reverse()
      .find(
        (v): v is SectionView =>
          isSectionView(v) && v.entityId === entityId && v.section === section
      )
    this.endEdit()
    this.store.setState({
      views: pushSection(this.state.views, {
        entityId,
        section,
        titleKey,
        focusReturnId,
        scrollTop: prior?.scrollTop,
        selectedRow: prior?.selectedRow ?? 0,
      }),
    })
    window.core?.shell?.controlOmniBar('hide')
    window.core?.shell?.refreshShellActions()
  }

  /** Persist scroll/row for the open section (call from the view). */
  updateSectionMemory(patch: { scrollTop?: number; selectedRow?: number }): void {
    const views = [...this.state.views]
    const top = views[views.length - 1]
    if (!top || !isSectionView(top)) return
    views[views.length - 1] = { ...top, ...patch }
    this.store.setState({ views })
  }

  /** Pop one section; restore AC detail focus to `focusReturnId` when returning to the grid. */
  backView(): boolean {
    const { stack, popped } = popView(this.state.views)
    if (!popped || !isSectionView(popped)) return false
    this.endEdit()
    this.store.setState({ views: stack })
    if (currentView(stack).kind === 'grid') {
      if (popped.section === 'card') {
        // Compact climate tile: leaving the full-card section returns to the grid.
        if (this.state.detailEntityId === popped.entityId) this.exitDetail()
      } else if (popped.focusReturnId) {
        // Stay in AC detail if we opened from inside the card.
        if (this.state.detailEntityId === popped.entityId || popped.section !== 'detail') {
          if (!this.state.detailEntityId) {
            this.enterDetail(popped.entityId, popped.focusReturnId)
          } else {
            this.focusClimateControl(popped.focusReturnId)
          }
        }
      }
    }
    window.core?.shell?.refreshShellActions()
    return true
  }

  focusClimateControl(focusId: string): void {
    const entity = this.detailEntity
    if (!entity) return
    const rows = this.rowsFor(entity)
    for (let r = 0; r < rows.length; r++) {
      const c = rows[r]!.findIndex((ctrl) => ctrl.id === focusId)
      if (c >= 0) {
        this.store.setState({ climateFocusRow: r, climateFocusCol: c })
        return
      }
    }
  }

  breadcrumb(): string[] {
    return breadcrumbLabels(
      this.state.views,
      (id) => this.state.entities.find((e) => e.entityId === id)?.name ?? id,
      (key) => this.t.t(key)
    )
  }

  activateFocusedClimateControl(): void {
    const entity = this.detailEntity
    if (!entity) return
    const control = climateControlAt(
      this.rowsFor(entity),
      this.state.climateFocusRow,
      this.state.climateFocusCol
    )
    if (control) void this.runClimateControl(entity, control)
  }

  async runClimateControl(entity: HaEntity, control: ClimateControl): Promise<void> {
    switch (control.kind) {
      case 'temp':
        this.startTempEdit()
        return
      case 'air':
        this.startAirflowEdit()
        return
      case 'windMenu':
        this.startWindEdit()
        return
      case 'problemsMenu':
        this.startProblemsEdit()
        return
      case 'moreToggle':
        this.openSection('more', { entityId: entity.entityId, focusReturnId: 'more' })
        return
      case 'extra':
        await this.activateExtra(entity, control.entityId, control.id)
        return
      case 'power': {
        const off = entity.state.toLowerCase() === 'off'
        await this.runAction(entity, off ? 'turnOn' : 'turnOff', 'power')
        return
      }
      case 'hvac':
        await this.setClimateHvacMode(entity, control.mode)
        return
      case 'fan':
        await this.setClimateFanMode(entity, control.mode)
        return
      case 'preset': {
        // Cards: Enter on the active preset turns it off.
        const on = entity.attributes.preset_mode === control.mode
        await this.setClimatePresetMode(entity, on ? 'none' : control.mode)
        return
      }
      case 'linked': {
        const linked = entity.linked?.find((l) => l.entityId === control.entityId)
        if (linked) await this.runAction(linked, 'toggle', control.id)
        return
      }
    }
  }

  // ── In-card editing: temperature / air-flow pad / numbers (arrows), lists ──────

  startTempEdit(): void {
    const entity = this.detailEntity
    if (!entity || !tempAdjustable(entity)) return
    this.store.setState({ climateEdit: 'temp' })
    window.core?.shell?.refreshShellActions()
  }

  /**
   * One step warmer/cooler. The value shows at once; the service call waits until the
   * arrows have been still for TEMP_SEND_DELAY_MS, so holding → sends one command.
   */
  nudgeTemperature(direction: 1 | -1): void {
    if (!this.guardOnline()) return
    const selected = this.filteredEntities[this.state.selectedIndex]
    const entity = this.detailEntity ?? (selected?.domain === 'climate' ? selected : null)
    if (!entity || !tempAdjustable(entity)) return
    const plan = planIntent(
      entity,
      { kind: 'action', action: direction > 0 ? 'warmer' : 'cooler' },
      'temp'
    )
    if (!plan.change) return
    this.applyPlan(entity, plan)
    this.queueSend(entity.entityId)
  }

  /** Compact climate tiles open the full card in a section (Spec 04). */
  openClimateCard(entityId: string): void {
    const entity = this.state.entities.find((e) => e.entityId === entityId)
    if (!entity || entity.domain !== 'climate') return
    const item = this.state.layout.items[entityId]
    const size = footprint(entity, item)
    this.enterDetail(entityId)
    if (size.w < 3 || size.h < 3) {
      this.openSection('card', {
        entityId,
        focusReturnId: String(this.state.selectedIndex),
        titleKey: 'climate.card',
      })
    }
  }

  mediaSkip(direction: 1 | -1): void {
    if (!this.guardOnline()) return
    const selected = this.filteredEntities[this.state.selectedIndex]
    if (!selected || selected.domain !== 'media_player') return
    void this.perform(selected, { kind: 'mediaSkip', direction }, 'tile')
  }

  openLyraForSelected(): void {
    const selected = this.filteredEntities[this.state.selectedIndex]
    if (!selected || selected.domain !== 'media_player') return
    const player = `ha:${selected.entityId}`
    window.core?.events?.emit('open-tool', {
      toolId: 'com.nuxy.lyra',
      query: player,
      context: { player },
    })
  }

  /** Opens the shared problems popover for the detail climate card or a selected tile. */
  startProblemsEdit(entityId?: string): void {
    const id =
      entityId ??
      this.detailEntity?.entityId ??
      this.filteredEntities[this.state.selectedIndex]?.entityId
    if (!id) return
    const entity = this.state.entities.find((e) => e.entityId === id)
    if (!entity?.problems?.length) return
    this.store.setState({
      climateEdit: entity.domain === 'climate' ? 'problems' : this.state.climateEdit,
      problemsEntityId: id,
      problemsFocusIndex: 0,
    })
    window.core?.shell?.refreshShellActions()
  }

  toggleProblems(entityId: string): void {
    if (this.state.problemsEntityId === entityId) {
      this.endEdit()
      return
    }
    this.startProblemsEdit(entityId)
  }

  /** Presses filter Reset when the focused problem carries that action. */
  async resetFilter(): Promise<void> {
    const entity = this.problemsEntity ?? this.detailEntity
    const problem = entity?.problems?.[this.state.problemsFocusIndex]
    const resetId =
      problem?.action?.kind === 'resetFilter'
        ? problem.action.entityId
        : entity
          ? filterAlert(entity)?.resetEntityId
          : null
    this.endEdit()
    if (entity && resetId) await this.activateExtra(entity, resetId, 'filter')
  }

  async acknowledgeFocusedProblem(): Promise<void> {
    const entity = this.problemsEntity
    const problem = entity?.problems?.[this.state.problemsFocusIndex]
    if (!entity || !problem) return
    try {
      const entities = await invoke<HaEntity[]>('acknowledgeProblem', {
        entityId: problem.entityId,
        problemId: problem.id,
        value: problem.value,
      })
      this.store.setState({ entities })
      const next = entities.find((e) => e.entityId === entity.entityId)
      if (!next?.problems?.length) this.endEdit()
      else {
        this.store.setState({
          problemsFocusIndex: Math.min(
            this.state.problemsFocusIndex,
            Math.max(0, (next.problems?.length ?? 1) - 1)
          ),
        })
      }
    } catch (err) {
      this.store.setState({
        actionError: err instanceof Error ? err.message : String(err),
      })
    }
  }

  get problemsEntity(): HaEntity | null {
    const id = this.state.problemsEntityId
    if (!id) return null
    return this.state.entities.find((e) => e.entityId === id) ?? null
  }

  /** AI wind popover options: "off" first, then the modes available right now. */
  windOptions(entity?: HaEntity | null): string[] {
    const target = entity ?? this.detailEntity
    if (!target || !motionWindModel(target)) return []
    const modes = usableWinds(target)
    return modes.length ? ['off', ...modes] : []
  }

  /** Opens the AI wind popover on the current mode. */
  startWindEdit(): void {
    const entity = this.detailEntity
    const options = this.windOptions(entity)
    if (!entity || !options.length) return
    const current = motionWindModel(entity)?.current ?? 'off'
    this.store.setState({ climateEdit: 'wind', windIndex: Math.max(0, options.indexOf(current)) })
    window.core?.shell?.refreshShellActions()
  }

  moveWind(delta: 1 | -1): void {
    const count = this.windOptions().length
    if (!count) return
    const next = Math.max(0, Math.min(count - 1, this.state.windIndex + delta))
    if (next !== this.state.windIndex) this.store.setState({ windIndex: next })
  }

  /** Picks the highlighted AI wind mode and closes the popover. */
  async chooseWind(index = this.state.windIndex): Promise<void> {
    const entity = this.detailEntity
    const option = this.windOptions(entity)[index]
    const model = entity ? motionWindModel(entity) : null
    const target = entity && model ? this.extraEntity(entity, model.entityId) : null
    this.endEdit()
    if (!target || !option || option === model?.current) return
    await this.perform(target, { kind: 'select', option }, 'wind')
  }

  /** Same-device extra (air-flow select, motion wind, …) of the AC, by entity id. */
  private extraEntity(climate: HaEntity, entityId: string): HaEntity | null {
    return climate.extras?.find((e) => e.entityId === entityId) ?? null
  }

  /** Opens the air-flow popover; arrows aim the fixed axes, V/H lock, A cycles the range. */
  startAirflowEdit(): void {
    const entity = this.detailEntity
    const air = entity ? airflowModel(entity) : null
    if (!air) return
    const range = air.swingRange
    this.store.setState({
      climateEdit: 'airflow',
      airFocus: 'pad',
      airRangeIndex: Math.max(0, range ? range.options.indexOf(range.value ?? '') : 0),
    })
    window.core?.shell?.refreshShellActions()
  }

  /** Lock (fixed) ↔ unlock (swing) one axis. */
  async toggleAirflowAxis(axisName: 'vertical' | 'horizontal'): Promise<void> {
    const entity = this.detailEntity
    const axis = entity ? airflowModel(entity)?.[axisName] : null
    const target = entity && axis ? this.extraEntity(entity, axis.modeEntityId) : null
    if (!target || !axis) return
    await this.perform(
      target,
      { kind: 'select', option: axis.fixed ? 'swing' : 'fixed' },
      axisName === 'vertical' ? 'air-lock-v' : 'air-lock-h'
    )
  }

  /** Horizontal swing range: next of all / left / right (only while it swings). */
  async cycleSwingRange(value?: string): Promise<void> {
    const entity = this.detailEntity
    const air = entity ? airflowModel(entity) : null
    const range = air?.swingRange
    const target = entity && range ? this.extraEntity(entity, range.entityId) : null
    if (!air || air.horizontal.fixed || !range || !target || !range.options.length) return
    const index = range.options.indexOf(range.value ?? '')
    const option = value ?? range.options[(index + 1) % range.options.length]!
    if (option === range.value) return
    await this.perform(target, { kind: 'select', option }, 'air-range')
  }

  /**
   * Horizontal swing width, one step wider (+1) or narrower (−1):
   *   one column (fixed) ⇄ 3-wide side (swing, range left/right) ⇄ all five (range all).
   * Widening a fixed column picks the side it sits in. Without a swing-range entity it
   * is just fixed ⇄ swing.
   */
  async resizeHorizontalSwing(step: 1 | -1): Promise<void> {
    const entity = this.detailEntity
    const air = entity ? airflowModel(entity) : null
    if (!entity || !air) return
    const h = air.horizontal
    const range = air.swingRange
    const modeTarget = this.extraEntity(entity, h.modeEntityId)
    const rangeTarget = range ? this.extraEntity(entity, range.entityId) : null
    const hasSides =
      !!rangeTarget && ['all', 'left', 'right'].every((o) => range!.options.includes(o))
    const level = h.fixed ? 0 : hasSides && range!.value !== 'all' ? 1 : 2
    let next = Math.max(0, Math.min(2, level + step))
    if (next === 1 && !hasSides) next = step > 0 ? 2 : 0
    if (next === level || !modeTarget) return
    const index = h.positions.indexOf(h.position ?? '')
    const side = index >= 0 && index >= h.positions.length / 2 ? 'right' : 'left'
    if (next === 0) {
      await this.perform(modeTarget, { kind: 'select', option: 'fixed' }, 'air-lock-h')
      // From a 3-wide side, lock onto its middle column.
      const sideNow = range?.value
      const posTarget = h.positionEntityId ? this.extraEntity(entity, h.positionEntityId) : null
      if (level === 1 && posTarget && (sideNow === 'left' || sideNow === 'right')) {
        const cols = h.positions
          .map((_, i) => i)
          .filter((i) => columnInHorizontalSwingRange(i, h.positions.length, sideNow))
        const middle = h.positions[cols[Math.floor(cols.length / 2)] ?? -1]
        if (middle != null && posTarget.state !== middle) {
          await this.perform(posTarget, { kind: 'select', option: middle }, 'air-pad')
        }
      }
      return
    }
    if (level === 0) {
      await this.perform(modeTarget, { kind: 'select', option: 'swing' }, 'air-lock-h')
    }
    const option = next === 2 ? 'all' : side
    if (hasSides && rangeTarget && rangeTarget.state !== option) {
      await this.perform(rangeTarget, { kind: 'select', option }, 'air-range')
    }
  }

  /**
   * Moves a fixed axis one position (vertical 1 = top, horizontal 1 = left). Shown at
   * once; each axis is sent once the arrows have been still for TEMP_SEND_DELAY_MS.
   */
  nudgeAirflow(axisName: 'vertical' | 'horizontal', direction: 1 | -1): void {
    const entity = this.detailEntity
    const axis = entity ? airflowModel(entity)?.[axisName] : null
    if (!entity || !axis?.fixed || !axis.positionEntityId) return
    const target = this.extraEntity(entity, axis.positionEntityId)
    const index = axis.positions.indexOf(axis.position ?? '')
    const next = axis.positions[Math.max(0, Math.min(axis.positions.length - 1, index + direction))]
    if (!target || next == null || next === axis.position) return
    this.applyPlan(target, planIntent(target, { kind: 'select', option: next }, 'air-pad'))
    this.queueSend(target.entityId)
  }

  /**
   * Arrows inside the air-flow popover. On the pad they aim the fixed axes (←/→ move a
   * 3-wide horizontal swing between its left and right side) and stop at the edges;
   * past the bottom edge (or along a swinging vertical axis) ↓ reaches the swing range,
   * ↑ leads back. Locks are keys only: Shift+↑/↓ / V (vertical), Shift+←/→ / H.
   */
  moveAirflow(dir: SpatialDir): void {
    const entity = this.detailEntity
    const air = entity ? airflowModel(entity) : null
    if (!air) return
    const rangeOptions = !air.horizontal.fixed ? (air.swingRange?.options ?? []) : []
    const focus = (airFocus: HomeAssistantState['airFocus']): void => {
      this.store.setState({ airFocus })
      window.core?.shell?.refreshShellActions()
    }
    const edge = (axis: AirflowAxis, d: 1 | -1): boolean => {
      if (!axis.fixed) return true
      const i = axis.positions.indexOf(axis.position ?? '')
      return d < 0 ? i <= 0 : i >= axis.positions.length - 1
    }
    switch (this.state.airFocus) {
      case 'range': {
        if (dir === 'up') return focus('pad')
        if (dir === 'left' || dir === 'right') {
          const next = this.state.airRangeIndex + (dir === 'right' ? 1 : -1)
          this.store.setState({
            airRangeIndex: Math.max(0, Math.min(rangeOptions.length - 1, next)),
          })
        }
        return
      }
      case 'pad':
        if (dir === 'up') {
          if (!edge(air.vertical, -1)) this.nudgeAirflow('vertical', -1)
        } else if (dir === 'down') {
          if (!edge(air.vertical, 1)) this.nudgeAirflow('vertical', 1)
          else if (rangeOptions.length) focus('range')
        } else if (dir === 'left') {
          // A 3-wide swing on the right moves to the left side.
          if (!air.horizontal.fixed && air.swingRange?.value === 'right') {
            void this.cycleSwingRange('left')
          } else if (!edge(air.horizontal, -1)) this.nudgeAirflow('horizontal', -1)
        } else if (air.horizontal.fixed) {
          this.nudgeAirflow('horizontal', 1)
        } else if (air.swingRange?.value === 'left') {
          void this.cycleSwingRange('right')
        }
    }
  }

  /** Enter inside the air-flow popover: toggle the focused lock, pick the range, or done. */
  private activateAirflow(): void {
    const entity = this.detailEntity
    const range = entity ? airflowModel(entity)?.swingRange : null
    switch (this.state.airFocus) {
      case 'range': {
        const option = range?.options[this.state.airRangeIndex]
        if (option) void this.cycleSwingRange(option)
        return
      }
      default:
        this.endEdit()
    }
  }

  /** Pad click: fixes both positions at once. */
  async setAirflowPosition(vertical: string | null, horizontal: string | null): Promise<void> {
    const entity = this.detailEntity
    const air = entity ? airflowModel(entity) : null
    if (!entity || !air) return
    const sets: Array<[string | null, string | null, boolean]> = [
      [air.vertical.positionEntityId, vertical, air.vertical.fixed],
      [air.horizontal.positionEntityId, horizontal, air.horizontal.fixed],
    ]
    for (const [id, option, fixed] of sets) {
      const target = id ? this.extraEntity(entity, id) : null
      if (target && option && fixed && target.state !== option) {
        await this.perform(target, { kind: 'select', option }, 'air-pad')
      }
    }
  }

  startNumberEdit(entityId: string): void {
    this.store.setState({ climateEdit: 'number', editEntityId: entityId })
    window.core?.shell?.refreshShellActions()
  }

  /** One step of the edited number (its HA min/max/step). Sent after a pause. */
  nudgeNumber(direction: 1 | -1): void {
    const entity = this.detailEntity
    const target =
      entity && this.state.editEntityId ? this.extraEntity(entity, this.state.editEntityId) : null
    if (!target) return
    const step = Number(target.attributes.step) || 1
    const min = Number.isFinite(Number(target.attributes.min))
      ? Number(target.attributes.min)
      : -Infinity
    const max = Number.isFinite(Number(target.attributes.max))
      ? Number(target.attributes.max)
      : Infinity
    const current = Number(target.state)
    if (!Number.isFinite(current)) return
    const decimals = (String(step).split('.')[1] ?? '').length
    const next = Number(Math.min(max, Math.max(min, current + direction * step)).toFixed(decimals))
    if (next === current) return
    this.applyPlan(target, planIntent(target, { kind: 'number', value: next }, 'number'))
    this.queueSend(target.entityId)
  }

  private queueSend(entityId: string, delayMs: number = TEMP_SEND_DELAY_MS): void {
    const existing = this.queued.get(entityId)
    if (existing) clearTimeout(existing.timer)
    const send = () => this.sendPending(entityId)
    const timer = setTimeout(() => {
      this.queued.delete(entityId)
      void send()
    }, delayMs)
    this.queued.set(entityId, { timer, send })
  }

  /** Sends every waiting edit now (Enter/Esc while editing, leaving the card). */
  private flushQueued(): void {
    for (const [id, q] of [...this.queued]) {
      clearTimeout(q.timer)
      this.queued.delete(id)
      void q.send()
    }
  }

  /** Sends the value currently shown for an entity's pending (debounced) change. */
  private async sendPending(entityId: string): Promise<void> {
    const change = this.state.pending.find((p) => p.entityId === entityId)
    if (!change) return
    const data: Record<string, unknown> = { entity_id: entityId }
    const domain = entityId.split('.')[0] ?? ''
    let service: string
    if (domain === 'climate') {
      const temperature = (change.patch.attributes as Record<string, unknown> | undefined)
        ?.temperature
      if (typeof temperature !== 'number') return
      service = 'set_temperature'
      data.temperature = temperature
    } else if (domain === 'select') {
      service = 'select_option'
      data.option = change.patch.state
    } else if (domain === 'number') {
      service = 'set_value'
      data.value = Number(change.patch.state)
    } else if (domain === 'light') {
      const attrs = change.patch.attributes as Record<string, unknown> | undefined
      service = 'turn_on'
      if (typeof attrs?.brightness_pct === 'number') data.brightness_pct = attrs.brightness_pct
      else if (typeof attrs?.color_temp_kelvin === 'number')
        data.color_temp_kelvin = attrs.color_temp_kelvin
      else if (Array.isArray(attrs?.hs_color)) data.hs_color = attrs.hs_color
      else return
    } else if (domain === 'cover') {
      const attrs = change.patch.attributes as Record<string, unknown> | undefined
      if (typeof attrs?.current_position === 'number') {
        service = 'set_cover_position'
        data.position = attrs.current_position
      } else if (typeof attrs?.current_tilt_position === 'number') {
        service = 'set_cover_tilt_position'
        data.tilt_position = attrs.current_tilt_position
      } else return
    } else {
      return
    }
    await this.sendCall(entityId, { domain, service, data }, change)
  }

  /** Leaves editing / closes a list (stays in the card); waiting edits go out now. */
  endEdit(): void {
    this.flushQueued()
    if (
      this.state.climateEdit === null &&
      this.state.problemsEntityId === null &&
      this.state.tileEdit === null
    )
      return
    this.store.setState({
      climateEdit: null,
      editEntityId: null,
      airFocus: 'pad',
      problemsEntityId: null,
      problemsFocusIndex: 0,
      tileEdit: null,
      colorPresetIndex: 0,
    })
    window.core?.shell?.refreshShellActions()
  }

  openHistory(entityId?: string): void {
    const id =
      entityId ??
      this.detailEntity?.entityId ??
      this.filteredEntities[this.state.selectedIndex]?.entityId
    if (!id) return
    const entity = this.state.entities.find((e) => e.entityId === id)
    const sparkId = entity?.domain === 'sensor' ? id : (entity?.related?.[0]?.entityId ?? id)
    const series = this.state.history[sparkId] ?? []
    this.store.setState({ historyCursor: Math.max(0, series.length - 1) })
    this.openSection('history', {
      entityId: id,
      focusReturnId: String(this.state.selectedIndex),
      titleKey: 'history.title',
    })
    void this.reloadHistoryDetail(sparkId)
  }

  private historySparkId(entityId: string): string {
    const entity = this.state.entities.find((e) => e.entityId === entityId)
    return entity?.domain === 'sensor' ? entityId : (entity?.related?.[0]?.entityId ?? entityId)
  }

  nudgeHistoryCursor(delta: number): void {
    if (this.sectionView?.section !== 'history') return
    const sparkId = this.historySparkId(this.sectionView.entityId)
    const len = this.state.history[sparkId]?.length ?? 0
    this.store.setState({
      historyCursor: moveHistoryCursor(len, this.state.historyCursor, delta),
    })
    window.core?.shell?.refreshShellActions()
  }

  /** Spec 06 — jump cursor (hour ≈ 4×15 m buckets on 24 h; Home/End ends). */
  jumpHistoryCursor(kind: 'home' | 'end' | 'hour-left' | 'hour-right'): void {
    if (this.sectionView?.section !== 'history') return
    const sparkId = this.historySparkId(this.sectionView.entityId)
    const len = this.state.history[sparkId]?.length ?? 0
    if (!len) return
    const hourBuckets =
      this.state.historyRange === '24h' ? 4 : this.state.historyRange === '7d' ? 1 : 1
    const delta =
      kind === 'home'
        ? -this.state.historyCursor
        : kind === 'end'
          ? len
          : kind === 'hour-left'
            ? -hourBuckets
            : hourBuckets
    this.store.setState({
      historyCursor: moveHistoryCursor(len, this.state.historyCursor, delta),
    })
    window.core?.shell?.refreshShellActions()
  }

  setHistoryRange(range: HistoryRange): void {
    if (this.state.historyRange === range) return
    this.store.setState({ historyRange: range })
    const id = this.sectionView?.section === 'history' ? this.sectionView.entityId : null
    void this.reloadHistoryDetail(id ? this.historySparkId(id) : undefined)
    window.core?.shell?.refreshShellActions()
  }

  toggleHistoryCompare(): void {
    const next = !this.state.historyCompareOn
    this.store.setState({ historyCompareOn: next })
    const id = this.sectionView?.section === 'history' ? this.sectionView.entityId : null
    void this.reloadHistoryDetail(id ? this.historySparkId(id) : undefined)
    window.core?.shell?.refreshShellActions()
  }

  /** Whether the open history entity should use energy bars (total_increasing). */
  historyIsEnergy(entityId?: string): boolean {
    const id =
      entityId ?? (this.sectionView?.section === 'history' ? this.sectionView.entityId : '')
    if (!id) return false
    const sparkId = this.historySparkId(id)
    const entity =
      this.state.entities.find((e) => e.entityId === sparkId) ??
      this.state.entities.find((e) => e.entityId === id)
    return entity ? isEnergySensor(entity) : false
  }

  private async reloadHistoryDetail(sparkId?: string): Promise<void> {
    const ids = sparkId
      ? [sparkId]
      : this.state.entities.filter((e) => qualifiesForHistory(e)).map((e) => e.entityId)
    if (!ids.length) return
    try {
      const raw = await invoke<{
        series: Record<string, Array<{ t: number; v: number | null }>>
        compare?: Record<string, Array<{ t: number; v: number | null }>>
      }>('getHistory', {
        entityIds: ids,
        range: this.state.historyRange,
        compare: this.state.historyCompareOn,
      })
      if (this.disposed) return
      const history: Record<string, Array<number | null>> = { ...this.state.history }
      for (const [id, points] of Object.entries(raw?.series ?? {})) {
        history[id] = points.map((p) => p.v)
      }
      const historyCompare: Record<string, Array<number | null>> = {}
      for (const [id, points] of Object.entries(raw?.compare ?? {})) {
        historyCompare[id] = points.map((p) => p.v)
      }
      const cursorLen = sparkId ? (history[sparkId]?.length ?? 0) : 0
      this.store.setState({
        history,
        historyCompare,
        ...(sparkId ? { historyCursor: Math.max(0, cursorLen - 1) } : {}),
      })
    } catch {
      /* recorder optional */
    }
  }

  /** @deprecated Spec 05 — use `openSection('more')`. */
  toggleMore(): void {
    if (this.sectionView?.section === 'more') this.backView()
    else this.openSection('more')
  }

  toggleClimateSensors(): void {
    if (this.sectionView?.section === 'readings') this.backView()
    else this.openSection('readings', { focusReturnId: 'temp', titleKey: 'climate.metrics' })
  }

  startTileEdit(mode: 'brightness' | 'cover' | 'color'): void {
    const entity = this.filteredEntities[this.state.selectedIndex]
    if (!entity) return
    if (mode === 'brightness' && !lightCapabilities(entity).brightness) return
    if (mode === 'cover' && entity.domain !== 'cover') return
    if (mode === 'color' && !lightCapabilities(entity).color) return
    this.store.setState({ tileEdit: mode, colorPresetIndex: 0 })
    window.core?.shell?.refreshShellActions()
  }

  nudgeBrightness(delta: number): void {
    if (!this.guardOnline()) return
    const entity = this.filteredEntities[this.state.selectedIndex]
    if (!entity || entity.domain !== 'light') return
    const next = nextBrightness(brightnessPct(entity), delta)
    this.applyPlan(entity, planIntent(entity, { kind: 'brightness', pct: next }, 'brightness'))
    this.queueSend(entity.entityId, ADJUST_SEND_DELAY_MS)
  }

  jumpBrightness(pct: number): void {
    if (!this.guardOnline()) return
    const entity = this.filteredEntities[this.state.selectedIndex]
    if (!entity || entity.domain !== 'light' || this.state.tileEdit !== 'brightness') return
    this.applyPlan(entity, planIntent(entity, { kind: 'brightness', pct }, 'brightness'))
    this.queueSend(entity.entityId, ADJUST_SEND_DELAY_MS)
  }

  nudgeColorTemp(direction: 1 | -1): void {
    if (!this.guardOnline()) return
    const entity = this.filteredEntities[this.state.selectedIndex]
    if (!entity || !lightCapabilities(entity).colorTemp) return
    const kelvin = nextColorTempKelvin(entity, direction)
    this.applyPlan(entity, planIntent(entity, { kind: 'colorTemp', kelvin }, 'colorTemp'))
    this.queueSend(entity.entityId, ADJUST_SEND_DELAY_MS)
  }

  nudgeCover(axis: 'position' | 'tilt', delta: number): void {
    if (!this.guardOnline()) return
    const entity = this.filteredEntities[this.state.selectedIndex]
    if (!entity || entity.domain !== 'cover') return
    if (axis === 'tilt') {
      if (!coverSupportsTilt(entity)) return
      const tilt = nextCoverTilt(coverTilt(entity), delta)
      this.applyPlan(entity, planIntent(entity, { kind: 'coverTilt', tilt }, 'coverTilt'))
    } else {
      const position = nextCoverPosition(coverPosition(entity), delta)
      this.applyPlan(
        entity,
        planIntent(entity, { kind: 'coverPosition', position }, 'coverPosition')
      )
    }
    this.queueSend(entity.entityId, ADJUST_SEND_DELAY_MS)
  }

  moveColorPreset(delta: number): void {
    const n = COLOR_PRESETS.length
    const next = (this.state.colorPresetIndex + delta + n) % n
    this.store.setState({ colorPresetIndex: next })
  }

  applyColorPreset(): void {
    if (!this.guardOnline()) return
    const entity = this.filteredEntities[this.state.selectedIndex]
    const preset = COLOR_PRESETS[this.state.colorPresetIndex]
    if (!entity || !preset) return
    void this.perform(entity, { kind: 'hsColor', hs: preset.hs }, 'color')
    this.endEdit()
  }

  async runSceneOrScript(entity: HaEntity): Promise<void> {
    if (entity.domain === 'script' && scriptFields(entity).length > 0 && entity.state !== 'on') {
      this.openSection('detail', {
        entityId: entity.entityId,
        focusReturnId: String(this.state.selectedIndex),
        titleKey: 'climate.controls',
      })
      return
    }
    await this.perform(entity, { kind: 'sceneOrScript' }, 'tile')
  }

  /** Enter on a "More" item: switch toggles, select cycles, button presses, number edits. */
  async activateExtra(climate: HaEntity, entityId: string, controlId: string): Promise<void> {
    const target = this.extraEntity(climate, entityId)
    if (!target) return
    switch (target.domain) {
      case 'switch':
        await this.runAction(target, 'toggle', controlId)
        return
      case 'select': {
        const option = nextSelectOption(target)
        if (option) await this.perform(target, { kind: 'select', option }, controlId)
        return
      }
      case 'button':
        await this.perform(target, { kind: 'press' }, controlId)
        return
      case 'number':
        this.startNumberEdit(entityId)
        return
    }
  }

  /** True while a change on this entity (optionally: this control) awaits HA. */
  isPending(entityId: string, controlId?: string): boolean {
    if (this.state.pendingEntityId === entityId && !controlId) return true
    return this.state.pending.some(
      (p) => p.entityId === entityId && (controlId == null || p.controlId === controlId)
    )
  }

  get filteredEntities(): HaEntity[] {
    const { layout, layoutEdit, query } = this.state
    // Stable entity order (not layout sort) so Lit reuses the same card DOM when
    // Shift-moving — otherwise switches remount and flash.
    let list = visibleEntities(this.state.entities, layout, { editMode: layoutEdit })
    const q = query.trim()
    if (q && !layoutEdit) list = list.filter((e) => entityMatchesQuery(e, q))
    return list
  }

  /** Arrow-key move in the card grid; AC cards span a full row. */
  private moveSelection(dir: GridDir): void {
    const items = this.filteredEntities
    const prev = this.state.selectedIndex
    const spatial = this.spatialTileMove(prev, dir)
    const next =
      spatial ??
      moveGridSelection(
        items.length,
        this.state.gridCols,
        (i) => items[i]?.domain === 'climate',
        prev,
        dir
      )
    if (next === prev) return
    this.tileMemory = prev >= 0 && next >= 0 ? { from: String(prev), to: String(next), dir } : null
    if (prev === -1 && next >= 0) window.core?.shell?.controlOmniBar('hide')
    if (prev >= 0 && next === -1) window.core?.shell?.controlOmniBar('show')
    this.setSelectedIndex(next)
  }

  /** Grid move by on-screen position; `null` when geometry is unavailable. */
  private spatialTileMove(prev: number, dir: GridDir): number | null {
    if (prev < 0) return null
    const items = this.navLayout?.tiles() ?? []
    if (!items.some((i) => i.id === String(prev))) return null
    const nextId = spatialMoveWithMemory(items, String(prev), dir, this.tileMemory)
    if (nextId != null) return Number(nextId)
    // Nothing above the top row: hand focus back to the omnibar.
    return dir === 'up' ? -1 : prev
  }

  connect(): void {
    this.syncSearchPlaceholder()
    if (entitySnapshot) {
      this.store.setState({ entities: entitySnapshot, loading: false })
    } else {
      this.store.setState({ loading: true })
    }
    void this.loadLayout()
    void invoke('watch').catch(() => {})
    const offEntities = window.core?.ipc.on?.(
      EXT_ID,
      'entities',
      (data: unknown) => {
        const entities = (data as { entities?: HaEntity[] } | null)?.entities
        if (!Array.isArray(entities) || this.disposed) return
        this.applyEntityList(entities)
      },
      { subscriberExtId: EXT_ID }
    )
    if (offEntities) this.cleanups.push(offEntities)
    const offLink = window.core?.ipc.on?.(
      EXT_ID,
      'connection',
      (data: unknown) => {
        if (this.disposed) return
        const msg = data as { state?: string; retryInMs?: number | null } | null
        const transport = msg?.state
        if (typeof transport !== 'string') return
        this.applyLink(transport as TransportSignal, msg?.retryInMs ?? null)
      },
      { subscriberExtId: EXT_ID }
    )
    if (offLink) this.cleanups.push(offLink)
    this.startLinkTicker()
    void this.refresh()
    this.bindActions()
  }

  disconnect(): void {
    this.disposed = true
    for (const q of this.queued.values()) clearTimeout(q.timer)
    this.queued.clear()
    this.stopLinkTicker()
    void invoke('unwatch').catch(() => {})
    this.stopConfirming()
    this.flushLayoutSave()
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    window.core?.shell?.registerShellActions(null)
    this.t.destroy()
  }

  private applyLink(transport: TransportSignal, retryInMs: number | null): void {
    const next = applyTransport(this.state.link, transport, Date.now(), retryInMs)
    this.store.setState({ link: next })
    window.core?.shell?.refreshShellActions()
  }

  private startLinkTicker(): void {
    this.stopLinkTicker()
    // Refresh grace / retry countdown in the status bar about once a second.
    this.linkTickTimer = setInterval(() => {
      if (this.disposed) return
      if (visibleUi(this.state.link, Date.now()) === 'connected' && !this.state.link.retryInMs) {
        return
      }
      this.store.setState({ link: { ...this.state.link } })
      window.core?.shell?.refreshShellActions()
    }, 500)
  }

  private stopLinkTicker(): void {
    if (this.linkTickTimer !== null) {
      clearInterval(this.linkTickTimer)
      this.linkTickTimer = null
    }
  }

  /** Returns false when offline chips are up — toggles must no-op. */
  guardOnline(): boolean {
    if (!this.actionsBlocked) return true
    const noted = noteOfflineToast(this.state.link, Date.now())
    this.store.setState({ link: noted.state })
    if (noted.show) {
      window.UI?.toast?.(this.t.t('connection.offlineToast'), { type: 'error' })
    }
    return false
  }

  private async loadLayout(): Promise<void> {
    try {
      const raw = await invoke<unknown>('getLayout')
      if (this.disposed) return
      this.store.setState({ layout: normalizeLayout(raw) })
      if (this.state.entities.length) this.syncLayoutWithEntities(this.state.entities)
    } catch {
      if (!this.disposed) this.store.setState({ layout: EMPTY_LAYOUT })
    }
  }

  /** Pack new entities and drop gone ones; persist when the map changed. */
  private syncLayoutWithEntities(entities: HaEntity[]): void {
    const cols = this.state.gridCols
    const packed = packDefaults(entities, cols, this.state.layout)
    const next = pruneLayout(
      packed,
      entities.map((e) => e.entityId)
    )
    if (JSON.stringify(next) === JSON.stringify(this.state.layout)) return
    this.store.setState({ layout: next })
    this.scheduleLayoutSave()
  }

  private scheduleLayoutSave(): void {
    if (this.layoutSaveTimer !== null) clearTimeout(this.layoutSaveTimer)
    this.layoutSaveTimer = setTimeout(() => {
      this.layoutSaveTimer = null
      void this.persistLayout()
    }, LAYOUT_SAVE_DELAY_MS)
  }

  private flushLayoutSave(): void {
    if (this.layoutSaveTimer === null) return
    clearTimeout(this.layoutSaveTimer)
    this.layoutSaveTimer = null
    void this.persistLayout()
  }

  private async persistLayout(): Promise<void> {
    try {
      await invoke('setLayout', this.state.layout)
    } catch {
      // Keep the in-memory layout; next edit retries.
    }
  }

  toggleLayoutEdit(): void {
    if (this.state.layoutEdit) this.exitLayoutEdit()
    else this.enterLayoutEdit()
  }

  enterLayoutEdit(): void {
    if (this.state.layoutEdit) return
    if (this.state.detailEntityId) this.exitDetail()
    this.tileMemory = null
    const selectedId = this.filteredEntities[this.state.selectedIndex]?.entityId
    this.syncLayoutWithEntities(this.state.entities)
    this.store.setState({
      layoutEdit: true,
      editCell: null,
      addPicker: false,
      addPickerIndex: 0,
      editUndo: [],
      editRedo: [],
      query: '',
      actionError: null,
    })
    const next = this.filteredEntities
    const idx = selectedId ? next.findIndex((e) => e.entityId === selectedId) : -1
    this.store.setState({
      selectedIndex: idx >= 0 ? idx : next.length ? 0 : -1,
    })
    window.core?.shell?.controlOmniBar('hide')
    window.core?.shell?.refreshShellActions()
  }

  exitLayoutEdit(): void {
    if (!this.state.layoutEdit) return
    this.store.setState({
      layoutEdit: false,
      editCell: null,
      addPicker: false,
      addPickerIndex: 0,
      editUndo: [],
      editRedo: [],
    })
    const items = this.filteredEntities
    if (this.state.selectedIndex >= items.length) {
      this.store.setState({ selectedIndex: items.length ? items.length - 1 : -1 })
    }
    this.flushLayoutSave()
    window.core?.shell?.controlOmniBar('show')
    window.core?.shell?.refreshShellActions()
  }

  private pushEditUndo(): void {
    this.store.setState({
      editUndo: [...this.state.editUndo, this.state.layout],
      editRedo: [],
    })
  }

  private applyEditLayout(next: HaLayout): void {
    this.tileMemory = null
    this.store.setState({ layout: next })
    this.scheduleLayoutSave()
    window.core?.shell?.refreshShellActions()
  }

  moveLayoutItem(dir: LayoutDir): void {
    if (!this.state.layoutEdit || this.state.addPicker) return
    const items = this.filteredEntities
    const selected = items[this.state.selectedIndex]
    if (!selected) return
    const entityId = selected.entityId
    const sizes = new Map(
      items.map((e) => [e.entityId, footprint(e, this.state.layout.items[e.entityId])])
    )
    const next = moveItem(this.state.layout, entityId, dir, this.state.gridCols, sizes)
    if (next === this.state.layout) return
    this.pushEditUndo()
    this.applyEditLayout(next)
    const idx = this.filteredEntities.findIndex((e) => e.entityId === entityId)
    this.store.setState({
      editCell: null,
      ...(idx >= 0 ? { selectedIndex: idx } : {}),
    })
  }

  removeSelectedItem(): void {
    if (!this.state.layoutEdit || this.state.addPicker) return
    const selected = this.filteredEntities[this.state.selectedIndex]
    if (!selected || this.state.editCell) return
    const next = removeItem(this.state.layout, selected.entityId)
    if (next === this.state.layout) return
    this.pushEditUndo()
    const spot = this.state.layout.items[selected.entityId]
    this.applyEditLayout(next)
    if (spot) {
      this.store.setState({
        editCell: { col: spot.col, row: spot.row },
        selectedIndex: -1,
      })
    } else {
      const items = this.filteredEntities
      this.store.setState({
        selectedIndex: items.length ? Math.min(this.state.selectedIndex, items.length - 1) : -1,
      })
    }
  }

  undoLayoutEdit(): void {
    if (!this.state.layoutEdit) return
    const stack = this.state.editUndo
    if (!stack.length) return
    const prev = stack[stack.length - 1]!
    this.store.setState({
      layout: prev,
      editUndo: stack.slice(0, -1),
      editRedo: [...this.state.editRedo, this.state.layout],
      addPicker: false,
      editCell: null,
    })
    this.scheduleLayoutSave()
    window.core?.shell?.refreshShellActions()
  }

  redoLayoutEdit(): void {
    if (!this.state.layoutEdit) return
    const stack = this.state.editRedo
    if (!stack.length) return
    const next = stack[stack.length - 1]!
    this.store.setState({
      layout: next,
      editRedo: stack.slice(0, -1),
      editUndo: [...this.state.editUndo, this.state.layout],
      addPicker: false,
      editCell: null,
    })
    this.scheduleLayoutSave()
    window.core?.shell?.refreshShellActions()
  }

  focusEditCell(col: number, row: number): void {
    if (!this.state.layoutEdit) return
    // Keep selectedIndex so Shift+move still has a card to slide; the view
    // suppresses the card highlight while `editCell` is set (the + owns focus).
    this.store.setState({
      editCell: { col, row },
      addPicker: false,
      addPickerIndex: 0,
    })
    window.core?.shell?.refreshShellActions()
  }

  /** Arrow-move among empty cells while an edit-cell is focused (Spec 07). */
  moveEditCell(dir: LayoutDir): void {
    if (!this.state.layoutEdit || !this.state.editCell || this.state.addPicker) return
    const { col, row } = this.state.editCell
    const d =
      dir === 'left'
        ? { col: -1, row: 0 }
        : dir === 'right'
          ? { col: 1, row: 0 }
          : dir === 'up'
            ? { col: 0, row: -1 }
            : { col: 0, row: 1 }
    const next = { col: col + d.col, row: row + d.row }
    if (next.col < 1 || next.row < 1 || next.col > this.state.gridCols) return
    const sizes = this.editSizes()
    const maxRow = editGridSlots(this.state.layout, sizes, this.state.gridCols, 2).reduce(
      (m, s) => Math.max(m, s.row),
      1
    )
    if (next.row > maxRow) return
    const covered = itemAtCell(this.state.layout, sizes, next.col, next.row)
    if (covered) {
      const idx = this.filteredEntities.findIndex((e) => e.entityId === covered)
      if (idx >= 0) this.setSelectedIndex(idx)
      return
    }
    const empty = editGridSlots(this.state.layout, sizes, this.state.gridCols, 2).some(
      (s) => s.empty && s.col === next.col && s.row === next.row
    )
    if (!empty) return
    this.focusEditCell(next.col, next.row)
  }

  /**
   * Edit-mode arrows: cards and empty cells share one focus ring.
   * Landing on an empty cell shows the `+` affordance (Spec 07).
   */
  moveEditFocus(dir: LayoutDir): void {
    if (!this.state.layoutEdit || this.state.addPicker) return
    if (this.state.editCell) {
      this.moveEditCell(dir)
      return
    }
    const selected = this.filteredEntities[this.state.selectedIndex]
    if (!selected) {
      this.moveSelection(dir)
      return
    }
    const spot = this.state.layout.items[selected.entityId]
    if (!spot) {
      this.moveSelection(dir)
      return
    }
    const sizes = this.editSizes()
    const fp = sizes.get(selected.entityId) ?? footprint(selected, spot)
    const outside = cellOutside(spot, fp, dir)
    if (outside.col >= 1 && outside.row >= 1 && outside.col <= this.state.gridCols) {
      const covered = itemAtCell(this.state.layout, sizes, outside.col, outside.row)
      if (!covered) {
        const inGrid = editGridSlots(this.state.layout, sizes, this.state.gridCols, 2).some(
          (s) => s.empty && s.col === outside.col && s.row === outside.row
        )
        if (inGrid) {
          this.focusEditCell(outside.col, outside.row)
          return
        }
      }
    }
    this.moveSelection(dir)
  }

  private editSizes(): Map<string, Footprint> {
    return new Map(
      this.filteredEntities.map((e) => [
        e.entityId,
        footprint(e, this.state.layout.items[e.entityId]),
      ])
    )
  }

  /** Off-board entities shown in the add picker (honours live query filter). */
  get addPickerEntities(): HaEntity[] {
    return filterAvailableEntities(this.state.entities, this.state.layout, this.state.query)
  }

  openAddPicker(): void {
    if (!this.state.layoutEdit || !this.state.editCell) return
    if (!availableEntities(this.state.entities, this.state.layout).length) return
    this.store.setState({ addPicker: true, addPickerIndex: 0, query: '' })
    window.core?.shell?.controlOmniBar('show')
    window.core?.shell?.refreshShellActions()
  }

  closeAddPicker(): void {
    if (!this.state.addPicker) return
    this.store.setState({ addPicker: false, addPickerIndex: 0, query: '' })
    window.core?.shell?.controlOmniBar('hide')
    window.core?.shell?.refreshShellActions()
  }

  selectAddPickerIndex(index: number): void {
    if (!this.state.addPicker) return
    this.store.setState({ addPickerIndex: Math.max(0, index) })
  }

  confirmAddPicker(): void {
    if (!this.state.layoutEdit || !this.state.addPicker || !this.state.editCell) return
    const list = this.addPickerEntities
    const entity = list[this.state.addPickerIndex]
    if (!entity) return
    const { col, row } = this.state.editCell
    const sizes = new Map(
      this.filteredEntities.map((e) => [
        e.entityId,
        footprint(e, this.state.layout.items[e.entityId]),
      ])
    )
    const next = addItemAt(this.state.layout, entity, col, row, this.state.gridCols, sizes)
    if (next === this.state.layout) {
      window.UI?.toast?.(this.t.t('layout.sizeRefused'), { type: 'error' })
      return
    }
    this.pushEditUndo()
    this.applyEditLayout(next)
    const idx = this.filteredEntities.findIndex((e) => e.entityId === entity.entityId)
    this.store.setState({
      addPicker: false,
      addPickerIndex: 0,
      editCell: null,
      selectedIndex: idx,
      query: '',
    })
    window.core?.shell?.controlOmniBar('hide')
  }

  /** Spec 07 — fill free cells with every off-board entity in a domain or area. */
  addAllFromGroup(group: { kind: 'domain' | 'area'; value: string }): void {
    if (!this.state.layoutEdit || !this.state.addPicker) return
    const sizes = new Map(
      this.state.entities.map((e) => [
        e.entityId,
        footprint(e, this.state.layout.items[e.entityId]),
      ])
    )
    const next = addAllFromGroup(
      this.state.layout,
      this.state.entities,
      group,
      this.state.gridCols,
      sizes
    )
    if (next === this.state.layout) return
    this.pushEditUndo()
    this.applyEditLayout(next)
    this.store.setState({
      addPicker: false,
      addPickerIndex: 0,
      editCell: null,
      selectedIndex: this.filteredEntities.length ? 0 : -1,
      query: '',
    })
    window.core?.shell?.controlOmniBar('hide')
    window.core?.shell?.refreshShellActions()
  }

  cycleSelectedSize(): void {
    if (!this.state.layoutEdit || this.state.editCell || this.state.addPicker) return
    const selected = this.filteredEntities[this.state.selectedIndex]
    if (!selected) return
    const sizes = new Map(
      this.filteredEntities.map((e) => [
        e.entityId,
        footprint(e, this.state.layout.items[e.entityId]),
      ])
    )
    const {
      layout: next,
      skipped,
      size,
    } = cycleItemSize(
      this.state.layout,
      selected.entityId,
      selected.domain,
      this.state.gridCols,
      sizes
    )
    if (size == null || next === this.state.layout) {
      window.UI?.toast?.(this.t.t('layout.sizeRefused'), { type: 'error' })
      return
    }
    this.pushEditUndo()
    this.applyEditLayout(next)
    if (skipped.length) {
      window.UI?.toast?.(
        this.t.t('layout.sizeSkipped', {
          size: skipped.map((s) => s.replace('x', '×')).join(', '),
        }),
        { type: 'warning' }
      )
    }
  }

  cycleSelectedMode(): void {
    if (!this.state.layoutEdit || this.state.editCell || this.state.addPicker) return
    const selected = this.filteredEntities[this.state.selectedIndex]
    if (!selected) return
    const next = cycleItemMode(this.state.layout, selected.entityId, selected.domain)
    if (next === this.state.layout) return
    this.pushEditUndo()
    this.applyEditLayout(next)
  }

  private async loadHistory(entities: HaEntity[]): Promise<void> {
    const ids = new Set<string>()
    for (const e of entities) {
      if (qualifiesForHistory(e)) ids.add(e.entityId)
      for (const r of e.related ?? []) {
        if (r.entityId) ids.add(r.entityId)
      }
    }
    if (!ids.size) return
    try {
      const raw = await invoke<{
        series: Record<string, Array<{ t: number; v: number | null }>>
        compare?: Record<string, Array<{ t: number; v: number | null }>>
      }>('getHistory', {
        entityIds: [...ids],
        range: '24h',
      })
      if (this.disposed) return
      const history: Record<string, Array<number | null>> = { ...this.state.history }
      for (const [id, points] of Object.entries(raw?.series ?? {})) {
        history[id] = points.map((p) => p.v)
      }
      this.store.setState({ history })
    } catch {
      /* recorder optional */
    }
  }

  /** Apply a prepared dashboard list (from `list` or a live `entities` broadcast). */
  private applyEntityList(fresh: HaEntity[]): void {
    const merged = reconcile(fresh, [], this.state.pending, Date.now())
    entitySnapshot = fresh
    const detailStillThere =
      this.state.detailEntityId != null &&
      merged.entities.some((e) => e.entityId === this.state.detailEntityId)
    // A successful list means HA answered. Keep `polling` if REST fallback is active.
    const link =
      this.state.link.transport === 'polling'
        ? { ...this.state.link, everConnected: true }
        : applyTransport(this.state.link, 'connected', Date.now())
    this.store.setState({
      entities: merged.entities,
      pending: merged.pending,
      loading: false,
      error: null,
      connectionState: null,
      link,
      pendingEntityId: null,
      detailEntityId: detailStillThere ? this.state.detailEntityId : null,
    })
    this.syncLayoutWithEntities(merged.entities)
    void this.loadHistory(merged.entities)
    this.reportExpired(merged.expired)
    window.core?.shell?.refreshShellActions()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.tileMemory = null
    if (this.state.addPicker) {
      const filtered = filterAvailableEntities(this.state.entities, this.state.layout, query)
      this.store.setState({
        query,
        addPickerIndex: Math.min(this.state.addPickerIndex, Math.max(0, filtered.length - 1)),
      })
      window.core?.shell?.refreshShellActions()
      return
    }
    // Omnibar typing always wins: leave section panels and return to the grid.
    const { stack } = popToGrid(this.state.views)
    this.store.setState({
      query,
      selectedIndex: -1,
      detailEntityId: null,
      actionError: null,
      views: stack,
    })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    if (this.state.detailEntityId) return
    const prev = this.state.selectedIndex
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({
      selectedIndex: next,
      ...(this.state.layoutEdit && next >= 0
        ? { editCell: null, addPicker: false, addPickerIndex: 0 }
        : {}),
    })
    window.core?.shell?.refreshShellActions()
  }

  async refresh(): Promise<void> {
    try {
      // Prefer a full WS resync when the socket is up; falls back to REST `list`.
      const fresh = await invoke<HaEntity[]>('resync').catch(() => invoke<HaEntity[]>('list'))
      this.applyEntityList(fresh)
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
      window.core?.shell?.refreshShellActions()
    }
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

  async runAction(entity: HaEntity, action: HaActionId, controlId = 'tile'): Promise<void> {
    await this.perform(entity, { kind: 'action', action }, controlId)
  }

  async setClimateHvacMode(entity: HaEntity, hvacMode: string): Promise<void> {
    await this.perform(entity, { kind: 'hvac', mode: hvacMode }, `hvac:${hvacMode}`)
  }

  async setClimateFanMode(entity: HaEntity, fanMode: string): Promise<void> {
    await this.perform(entity, { kind: 'fan', mode: fanMode }, `fan:${fanMode}`)
  }

  async setClimatePresetMode(entity: HaEntity, presetMode: string): Promise<void> {
    await this.perform(entity, { kind: 'preset', mode: presetMode }, `preset:${presetMode}`)
  }

  /**
   * Shows the change immediately (with a busy indicator on `controlId`), sends it,
   * then polls the entity until HA reports it — cloud devices can take seconds.
   */
  private async perform(entity: HaEntity, intent: HaIntent, controlId: string): Promise<void> {
    if (!this.guardOnline()) return
    let plan: ReturnType<typeof planIntent>
    try {
      plan = planIntent(entity, intent, controlId)
    } catch (err) {
      this.store.setState({ actionError: err instanceof Error ? err.message : 'Action failed' })
      return
    }
    this.applyPlan(entity, plan)
    await this.sendCall(entity.entityId, plan.call, plan.change)
  }

  /** Optimistic overlay (or the fire-and-forget busy marker) for a planned change. */
  private applyPlan(entity: HaEntity, plan: ReturnType<typeof planIntent>): void {
    const { change } = plan
    if (change) {
      this.store.setState({
        actionError: null,
        pending: upsertPending(this.state.pending, change, Date.now()),
        entities: patchEntity(this.state.entities, change.entityId, change.patch),
      })
    } else {
      this.store.setState({ actionError: null, pendingEntityId: entity.entityId })
    }
    window.core?.shell?.refreshShellActions()
  }

  private async sendCall(
    entityId: string,
    call: ReturnType<typeof planIntent>['call'],
    change: ReturnType<typeof planIntent>['change']
  ): Promise<void> {
    try {
      const changed = await invoke<HaEntity[] | undefined>('callService', {
        entityId,
        domain: call.domain,
        service: call.service,
        data: call.data,
      })
      if (this.disposed) return
      if (Array.isArray(changed) && changed.length) this.applyStates(changed)
      if (change) {
        this.scheduleConfirm(true)
      } else {
        this.store.setState({ pendingEntityId: null })
        await this.refresh()
      }
    } catch (err) {
      if (this.disposed) return
      this.store.setState({
        pendingEntityId: null,
        pending: change
          ? this.state.pending.filter((p) => p.key !== change.key)
          : this.state.pending,
        actionError: err instanceof Error ? err.message : 'Action failed',
      })
      // Show HA's real state again instead of the failed optimistic one.
      await this.refresh()
    }
  }

  /** Merges fresh states (from a service response or a confirm poll) under pending overlays. */
  private applyStates(fresh: HaEntity[]): void {
    const merged = reconcile(this.state.entities, fresh, this.state.pending, Date.now())
    this.store.setState({ entities: merged.entities, pending: merged.pending })
    this.reportExpired(merged.expired)
    window.core?.shell?.refreshShellActions()
  }

  private reportExpired(expired: PendingChange[]): void {
    if (!expired.length) return
    const names = [...new Set(expired.map((p) => this.entityName(p.entityId)))]
    this.store.setState({
      actionError: this.t.t('errors.noConfirm', { name: names.join(', ') }),
    })
  }

  private entityName(entityId: string): string {
    for (const e of this.state.entities) {
      if (e.entityId === entityId) return e.name
      const l = e.linked?.find((x) => x.entityId === entityId)
      if (l) return `${e.name} ${l.name}`
    }
    return entityId
  }

  private scheduleConfirm(restart = false): void {
    if (restart) {
      this.stopConfirming()
      this.confirmAttempt = 0
    }
    if (this.confirmTimer !== null || this.disposed) return
    if (this.state.pending.length === 0) return
    this.confirmTimer = setTimeout(() => {
      this.confirmTimer = null
      void this.confirmTick()
    }, confirmDelay(this.confirmAttempt++))
  }

  private async confirmTick(): Promise<void> {
    const ids = [...new Set(this.state.pending.map((p) => p.entityId))]
    if (ids.length === 0 || this.disposed) return
    try {
      const fresh = await invoke<HaEntity[]>('states', { entityIds: ids })
      if (this.disposed) return
      this.applyStates(fresh)
    } catch {
      // Transient network error: try again on the next tick (timeout still applies).
      if (this.disposed) return
      this.applyStates([])
    }
    this.scheduleConfirm()
  }

  private stopConfirming(): void {
    if (this.confirmTimer !== null) {
      clearTimeout(this.confirmTimer)
      this.confirmTimer = null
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
    const { selectedIndex, pendingEntityId, detailEntityId, layoutEdit } = this.state
    const inDetail = !!detailEntityId
    const detailEntity = this.detailEntity
    const selected = selectedIndex >= 0 ? items[selectedIndex] : null
    const busy =
      (!!selected && pendingEntityId === selected.entityId) ||
      (!!detailEntity && pendingEntityId === detailEntity.entityId)
    const available = selected ? new Set(actionsForDomain(selected.domain)) : new Set<HaActionId>()
    const climateSelected = selected?.domain === 'climate'
    const climateTarget = inDetail ? detailEntity : null

    const actions: ShellAction[] = [
      {
        id: 'ha-layout-edit',
        key: 'e',
        modifiers: ['ctrl'],
        label: layoutEdit ? t('actions.doneEdit') : t('actions.editLayout'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => !inDetail && this.state.entities.length > 0,
        handler: () => this.toggleLayoutEdit(),
      },
      {
        id: 'ha-layout-exit',
        key: 'Escape',
        label: t('actions.doneEdit'),
        breadcrumb: [t('layout.editing')],
        hint: 'Esc',
        activeOn: () => layoutEdit,
        handler: () => {
          if (this.state.addPicker) this.closeAddPicker()
          else this.exitLayoutEdit()
        },
      },
      {
        id: 'ha-layout-move',
        label: t('actions.move'),
        hint: ['⇧', '↑↓←→'],
        activeOn: () => layoutEdit && !!selected,
        children: (
          [
            ['up', 'ArrowUp'],
            ['down', 'ArrowDown'],
            ['left', 'ArrowLeft'],
            ['right', 'ArrowRight'],
          ] as const
        ).map(([dir, key]) => ({
          id: `ha-layout-move-${dir}`,
          key,
          modifiers: ['shift'] as 'shift'[],
          label: '',
          allowRepeat: true,
          handler: () => this.moveLayoutItem(dir),
        })),
      },
      {
        id: 'ha-layout-remove',
        key: 'Backspace',
        label: t('actions.remove'),
        hint: '⌫',
        activeOn: () => layoutEdit && !!selected && !this.state.editCell && !this.state.addPicker,
        handler: () => this.removeSelectedItem(),
      },
      {
        id: 'ha-layout-remove-del',
        key: 'Delete',
        label: t('actions.remove'),
        hint: 'Del',
        activeOn: () => layoutEdit && !!selected && !this.state.editCell && !this.state.addPicker,
        handler: () => this.removeSelectedItem(),
      },
      {
        id: 'ha-layout-add',
        key: 'Enter',
        label: t('actions.add'),
        hint: '↵',
        activeOn: () => layoutEdit && !!this.state.editCell && !this.state.addPicker,
        handler: () => this.openAddPicker(),
      },
      {
        id: 'ha-layout-add-confirm',
        key: 'Enter',
        label: t('actions.add'),
        hint: '↵',
        activeOn: () => layoutEdit && this.state.addPicker,
        handler: () => this.confirmAddPicker(),
      },
      {
        id: 'ha-layout-add-nav',
        label: t('actions.navigate'),
        hint: ['↑', '↓'],
        activeOn: () => layoutEdit && this.state.addPicker,
        children: [
          {
            id: 'ha-layout-add-up',
            key: 'ArrowUp',
            label: '',
            handler: () => this.selectAddPickerIndex(Math.max(0, this.state.addPickerIndex - 1)),
          },
          {
            id: 'ha-layout-add-down',
            key: 'ArrowDown',
            label: '',
            handler: () => {
              const n = this.addPickerEntities.length
              this.selectAddPickerIndex(Math.min(n - 1, this.state.addPickerIndex + 1))
            },
          },
        ],
      },
      {
        id: 'ha-layout-undo',
        key: 'z',
        modifiers: ['ctrl'] as 'ctrl'[],
        label: t('actions.undo'),
        hint: 'Ctrl+Z',
        activeOn: () => layoutEdit && this.state.editUndo.length > 0,
        handler: () => this.undoLayoutEdit(),
      },
      {
        id: 'ha-layout-redo',
        key: 'z',
        modifiers: ['ctrl', 'shift'] as ('ctrl' | 'shift')[],
        label: t('actions.redo'),
        hint: 'Ctrl+⇧+Z',
        activeOn: () => layoutEdit && this.state.editRedo.length > 0,
        handler: () => this.redoLayoutEdit(),
      },
      {
        id: 'ha-layout-cycle-size',
        key: 's',
        label: t('actions.cycleSize'),
        hint: 'S',
        activeOn: () => layoutEdit && !!selected && !this.state.editCell && !this.state.addPicker,
        handler: () => this.cycleSelectedSize(),
      },
      {
        id: 'ha-layout-cycle-mode',
        key: 'm',
        label: t('actions.cycleMode'),
        hint: 'M',
        activeOn: () =>
          layoutEdit &&
          !!selected &&
          !this.state.editCell &&
          !this.state.addPicker &&
          selected.domain !== 'climate' &&
          selected.domain !== 'sensor' &&
          selected.domain !== 'binary_sensor',
        handler: () => this.cycleSelectedMode(),
      },
      {
        id: 'ha-section-back',
        key: 'Escape',
        label: t('actions.back'),
        breadcrumb: this.breadcrumb(),
        hint: 'Esc',
        activeOn: () => !layoutEdit && this.sectionView != null && this.state.climateEdit === null,
        handler: () => this.backView(),
      },
      {
        id: 'ha-back',
        key: 'Escape',
        label: t('actions.back'),
        breadcrumb: [detailEntity?.name ?? detailEntityId ?? ''],
        hint: 'Esc',
        activeOn: () =>
          !layoutEdit && inDetail && this.state.climateEdit === null && this.sectionView == null,
        handler: () => this.exitDetail(),
      },
      {
        id: 'ha-edit-done',
        key: 'Escape',
        label: t('actions.done'),
        breadcrumb: [
          detailEntity?.name ?? detailEntityId ?? '',
          t(
            {
              temp: 'climate.target',
              airflow: 'climate.airflow',
              wind: 'climate.motionWind',
              problems: 'problems.title',
              number: 'climate.more',
            }[this.state.climateEdit ?? 'temp']
          ),
        ],
        hint: 'Esc',
        activeOn: () =>
          !layoutEdit &&
          ((inDetail && this.state.climateEdit !== null) || this.state.problemsEntityId !== null),
        handler: () => this.endEdit(),
      },
      {
        id: 'ha-open-problems',
        key: 'w',
        label: t('climate.warning'),
        hint: 'W',
        showInMenu: (() => {
          if (layoutEdit || busy || this.state.problemsEntityId !== null) return false
          const target = inDetail ? detailEntity : selected
          return !!target?.problems?.length
        })(),
        activeOn: () => {
          if (layoutEdit || busy || this.state.problemsEntityId !== null) return false
          const target = inDetail ? detailEntity : selected
          return !!target?.problems?.length
        },
        handler: () => {
          const target = inDetail ? detailEntity : selected
          if (!target?.problems?.length) return
          if (target.domain === 'climate' && !inDetail) this.openClimateCard(target.entityId)
          this.startProblemsEdit(target.entityId)
        },
      },
      {
        id: 'ha-ack-problem',
        key: 'a',
        label: t('problems.acknowledge'),
        hint: 'A',
        activeOn: () => this.state.problemsEntityId !== null,
        handler: () => void this.acknowledgeFocusedProblem(),
      },
      {
        id: 'ha-section-backspace',
        key: 'Backspace',
        label: t('actions.back'),
        activeOn: () =>
          !layoutEdit &&
          this.sectionView != null &&
          this.state.query === '' &&
          this.state.climateEdit === null,
        handler: () => this.backView(),
      },
      {
        id: 'ha-back-backspace',
        key: 'Backspace',
        label: t('actions.back'),
        activeOn: () =>
          !layoutEdit &&
          inDetail &&
          this.sectionView == null &&
          this.state.query === '' &&
          this.state.climateEdit === null,
        handler: () => this.exitDetail(),
      },
      dualAxisKeyAction({
        id: 'ha-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () =>
          (!inDetail && items.length > 0) ||
          (layoutEdit && !!this.state.editCell && !this.state.addPicker),
        up: () => (layoutEdit ? this.moveEditFocus('up') : this.moveSelection('up')),
        down: () => (layoutEdit ? this.moveEditFocus('down') : this.moveSelection('down')),
        left: () => {
          if (layoutEdit) return this.moveEditFocus('left')
          if (selected?.domain === 'media_player') return this.mediaSkip(-1)
          this.moveSelection('left')
        },
        right: () => {
          if (layoutEdit) return this.moveEditFocus('right')
          if (selected?.domain === 'media_player') return this.mediaSkip(1)
          this.moveSelection('right')
        },
      }),
      dualAxisKeyAction({
        id: 'ha-climate-nav',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () =>
          !layoutEdit && inDetail && !!climateTarget && this.state.climateEdit === null,
        up: () => this.moveClimateFocus('up'),
        down: () => this.moveClimateFocus('down'),
        left: () => this.moveClimateFocus('left'),
        right: () => this.moveClimateFocus('right'),
      }),
      dualAxisKeyAction({
        id: 'ha-temp-adjust',
        label: t('actions.adjustTemp'),
        allowRepeat: true,
        activeOn: () => inDetail && this.state.climateEdit === 'temp',
        up: () => this.nudgeTemperature(1),
        right: () => this.nudgeTemperature(1),
        down: () => this.nudgeTemperature(-1),
        left: () => this.nudgeTemperature(-1),
      }),
      dualAxisKeyAction({
        id: 'ha-airflow-adjust',
        label: t('actions.aim'),
        allowRepeat: true,
        activeOn: () => inDetail && this.state.climateEdit === 'airflow',
        up: () => this.moveAirflow('up'),
        down: () => this.moveAirflow('down'),
        left: () => this.moveAirflow('left'),
        right: () => this.moveAirflow('right'),
      }),
      dualAxisKeyAction({
        id: 'ha-wind-adjust',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => inDetail && this.state.climateEdit === 'wind',
        up: () => this.moveWind(-1),
        left: () => this.moveWind(-1),
        down: () => this.moveWind(1),
        right: () => this.moveWind(1),
      }),
      dualAxisKeyAction({
        id: 'ha-number-adjust',
        label: t('actions.adjustTemp'),
        allowRepeat: true,
        activeOn: () => inDetail && this.state.climateEdit === 'number',
        up: () => this.nudgeNumber(1),
        right: () => this.nudgeNumber(1),
        down: () => this.nudgeNumber(-1),
        left: () => this.nudgeNumber(-1),
      }),
      pairedKeyAction({
        id: 'ha-air-width',
        label: t('actions.swingWidth'),
        axis: 'horizontal',
        modifiers: ['shift'],
        allowRepeat: false,
        activeOn: () => inDetail && this.state.climateEdit === 'airflow',
        negative: () => void this.resizeHorizontalSwing(-1),
        positive: () => void this.resizeHorizontalSwing(1),
      }),
      // Shift+↑/↓: each press toggles the vertical lock (fixed ⇄ swing).
      pairedKeyAction({
        id: 'ha-air-vlock',
        label: t('actions.lockVertical'),
        axis: 'vertical',
        modifiers: ['shift'],
        allowRepeat: false,
        activeOn: () => inDetail && this.state.climateEdit === 'airflow',
        negative: () => void this.toggleAirflowAxis('vertical'),
        positive: () => void this.toggleAirflowAxis('vertical'),
      }),
      {
        id: 'ha-air-lock-v',
        key: 'v',
        label: t('actions.lockVertical'),
        section: 'actions',
        showInMenu: false,
        activeOn: () => inDetail && this.state.climateEdit === 'airflow',
        handler: () => void this.toggleAirflowAxis('vertical'),
      },
      {
        id: 'ha-air-lock-h',
        key: 'h',
        label: t('actions.lockHorizontal'),
        section: 'actions',
        showInMenu: false,
        activeOn: () => inDetail && this.state.climateEdit === 'airflow',
        handler: () => void this.toggleAirflowAxis('horizontal'),
      },
      {
        id: 'ha-air-range',
        key: 'a',
        label: t('actions.swingRange'),
        section: 'actions',
        showInMenu: false,
        activeOn: () => {
          const air = detailEntity ? airflowModel(detailEntity) : null
          return inDetail && this.state.climateEdit === 'airflow' && !!air && !air.horizontal.fixed
        },
        handler: () => void this.cycleSwingRange(),
      },
      {
        id: 'ha-primary',
        key: 'Enter',
        label: (() => {
          if (this.state.tileEdit === 'color') return t('actions.choose')
          if (this.state.tileEdit) return t('actions.done')
          if (climateSelected && !inDetail) return t('actions.control')
          const edit = this.state.climateEdit
          if (inDetail && edit === 'airflow' && this.state.airFocus === 'range') {
            return t('actions.choose')
          }
          if (inDetail && edit === 'wind') return t('actions.choose')
          if (inDetail && edit === 'problems') {
            const p = this.problemsEntity?.problems?.[this.state.problemsFocusIndex]
            return p?.action?.kind === 'resetFilter' ? t('climate.filterReset') : t('actions.done')
          }
          if (inDetail && (edit === 'temp' || edit === 'airflow' || edit === 'number')) {
            return t('actions.done')
          }
          if (inDetail) return t('actions.apply')
          if (selected?.domain === 'scene') return t('actions.turnOn')
          if (selected?.domain === 'script') {
            return selected.state === 'on' ? t('actions.turnOff') : t('actions.turnOn')
          }
          if (selected?.domain === 'light' && lightCapabilities(selected).brightness) {
            return t('actions.adjustTemp')
          }
          if (selected?.domain === 'cover') return t('actions.adjustTemp')
          const action = selected ? primaryAction(selected) : null
          return action ? t(`actions.${action}`) : t('actions.toggle')
        })(),
        hint: '↵',
        activeOn: () => {
          if (layoutEdit || !selected || busy) return false
          if (this.state.tileEdit) return true
          if (this.state.problemsEntityId) return true
          if (climateSelected) return true
          if (inDetail) return false
          if ((selected.problems?.length ?? 0) > 0) return true
          if (selected.domain === 'scene' || selected.domain === 'script') return true
          if (selected.domain === 'light' && lightCapabilities(selected).brightness) return true
          if (selected.domain === 'cover') return true
          return primaryAction(selected) !== null
        },
        handler: () => {
          if (layoutEdit || !selected) return
          if (this.state.tileEdit === 'color') return this.applyColorPreset()
          if (this.state.tileEdit) return this.endEdit()
          if (this.state.problemsEntityId === selected.entityId) {
            const p = this.problemsEntity?.problems?.[this.state.problemsFocusIndex]
            if (p?.action?.kind === 'resetFilter') return void this.resetFilter()
            return this.endEdit()
          }
          if (selected.domain === 'climate') {
            if (!inDetail) {
              this.openClimateCard(selected.entityId)
              return
            }
            const edit = this.state.climateEdit
            if (edit === 'airflow') return this.activateAirflow()
            if (edit === 'wind') return void this.chooseWind()
            if (edit === 'problems') {
              const p = this.problemsEntity?.problems?.[this.state.problemsFocusIndex]
              if (p?.action?.kind === 'resetFilter') return void this.resetFilter()
              return this.endEdit()
            }
            if (edit === 'temp' || edit === 'number') return this.endEdit()
            this.activateFocusedClimateControl()
            return
          }
          if (selected.domain === 'scene' || selected.domain === 'script') {
            void this.runSceneOrScript(selected)
            return
          }
          if (selected.domain === 'light' && lightCapabilities(selected).brightness) {
            this.startTileEdit('brightness')
            return
          }
          if (selected.domain === 'cover') {
            this.startTileEdit('cover')
            return
          }
          if ((selected.problems?.length ?? 0) > 0 && primaryAction(selected) === null) {
            this.startProblemsEdit(selected.entityId)
            return
          }
          const action = primaryAction(selected)
          if (!action) return
          void this.runAction(selected, action)
        },
      },
      dualAxisKeyAction({
        id: 'ha-brightness-adjust',
        label: t('actions.adjustTemp'),
        allowRepeat: true,
        activeOn: () => this.state.tileEdit === 'brightness',
        left: () => this.nudgeBrightness(-5),
        right: () => this.nudgeBrightness(5),
        up: () => this.nudgeColorTemp(1),
        down: () => this.nudgeColorTemp(-1),
      }),
      dualAxisKeyAction({
        id: 'ha-cover-adjust',
        label: t('actions.adjustTemp'),
        allowRepeat: true,
        activeOn: () => this.state.tileEdit === 'cover',
        up: () => this.nudgeCover('position', 10),
        down: () => this.nudgeCover('position', -10),
        left: () => this.nudgeCover('tilt', -10),
        right: () => this.nudgeCover('tilt', 10),
      }),
      dualAxisKeyAction({
        id: 'ha-color-nav',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => this.state.tileEdit === 'color',
        left: () => this.moveColorPreset(-1),
        right: () => this.moveColorPreset(1),
        up: () => this.moveColorPreset(-1),
        down: () => this.moveColorPreset(1),
      }),
      {
        id: 'ha-color',
        key: 'c',
        label: t('actions.choose'),
        section: 'actions',
        showInMenu: false,
        activeOn: () =>
          !layoutEdit &&
          !inDetail &&
          !!selected &&
          selected.domain === 'light' &&
          lightCapabilities(selected).color &&
          this.state.tileEdit !== 'color',
        handler: () => this.startTileEdit('color'),
      },
      {
        id: 'ha-tile-esc',
        key: 'Escape',
        label: t('actions.done'),
        breadcrumb: [selected?.name ?? ''],
        hint: 'Esc',
        activeOn: () => this.state.tileEdit !== null,
        handler: () => this.endEdit(),
      },
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((digit) => ({
        id: `ha-brightness-${digit}`,
        key: String(digit),
        label: t('actions.adjustTemp'),
        showInMenu: false,
        activeOn: () => this.state.tileEdit === 'brightness',
        handler: () => this.jumpBrightness(digit === 0 ? 100 : digit * 10),
      })),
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
          !layoutEdit &&
          !inDetail &&
          !climateSelected &&
          !!selected &&
          (available.has('turnOn') || available.has('unlock') || available.has('open')),
        activeOn: () =>
          !layoutEdit &&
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
          !layoutEdit &&
          !inDetail &&
          !climateSelected &&
          !!selected &&
          (available.has('turnOff') || available.has('lock') || available.has('close')),
        activeOn: () =>
          !layoutEdit &&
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
        activeOn: () => {
          if (layoutEdit || busy) return false
          if (climateTarget) return true
          if (!selected || selected.domain !== 'climate') return false
          const fp = footprint(selected, this.state.layout.items[selected.entityId])
          return fp.w < 3 || fp.h < 3
        },
        handler: () => this.nudgeTemperature(1),
      },
      {
        id: 'ha-cooler',
        key: '-',
        label: t('actions.cooler'),
        section: 'actions',
        showInMenu: false,
        activeOn: () => {
          if (layoutEdit || busy) return false
          if (climateTarget) return true
          if (!selected || selected.domain !== 'climate') return false
          const fp = footprint(selected, this.state.layout.items[selected.entityId])
          return fp.w < 3 || fp.h < 3
        },
        handler: () => this.nudgeTemperature(-1),
      },
      {
        id: 'ha-open-lyra',
        key: 'l',
        label: t('actions.openLyra'),
        hint: 'L',
        showInMenu: !layoutEdit && !inDetail && !!selected && selected.domain === 'media_player',
        activeOn: () =>
          !layoutEdit && !inDetail && !!selected && selected.domain === 'media_player',
        handler: () => this.openLyraForSelected(),
      },
      {
        id: 'ha-stop',
        key: 's',
        label: t('actions.stop'),
        section: 'actions',
        showInMenu: !layoutEdit && !inDetail && !!selected && available.has('stop'),
        activeOn: () => !layoutEdit && !inDetail && !!selected && !busy && available.has('stop'),
        handler: () => selected && void this.runAction(selected, 'stop'),
      },
      {
        id: 'ha-history',
        key: 'h',
        label: t('history.title'),
        hint: 'H',
        showInMenu: !layoutEdit && !!selected && !busy,
        activeOn: () =>
          !layoutEdit &&
          !!selected &&
          !busy &&
          this.sectionView?.section !== 'history' &&
          ((selected.domain === 'sensor' && !!this.state.history[selected.entityId]?.length) ||
            !!selected.related?.[0]?.entityId),
        handler: () => this.openHistory(selected?.entityId),
      },
      {
        id: 'ha-history-range-24h',
        key: '1',
        label: t('history.range24h'),
        hint: '1',
        activeOn: () => this.sectionView?.section === 'history',
        handler: () => this.setHistoryRange('24h'),
      },
      {
        id: 'ha-history-range-7d',
        key: '7',
        label: t('history.range7d'),
        hint: '7',
        activeOn: () => this.sectionView?.section === 'history',
        handler: () => this.setHistoryRange('7d'),
      },
      {
        id: 'ha-history-range-30d',
        key: '3',
        label: t('history.range30d'),
        hint: '3',
        activeOn: () => this.sectionView?.section === 'history',
        handler: () => this.setHistoryRange('30d'),
      },
      {
        id: 'ha-history-compare',
        key: 'c',
        label: this.state.historyCompareOn ? t('history.compareOff') : t('history.compare'),
        hint: 'C',
        activeOn: () => this.sectionView?.section === 'history',
        handler: () => this.toggleHistoryCompare(),
      },
      {
        id: 'ha-history-cursor',
        label: t('history.cursor'),
        hint: ['←', '→'],
        activeOn: () => this.sectionView?.section === 'history',
        children: [
          {
            id: 'ha-history-left',
            key: 'ArrowLeft',
            label: '',
            allowRepeat: true,
            handler: () => this.nudgeHistoryCursor(-1),
          },
          {
            id: 'ha-history-right',
            key: 'ArrowRight',
            label: '',
            allowRepeat: true,
            handler: () => this.nudgeHistoryCursor(1),
          },
          {
            id: 'ha-history-hour-left',
            key: 'ArrowLeft',
            modifiers: ['shift'] as 'shift'[],
            label: '',
            allowRepeat: true,
            handler: () => this.jumpHistoryCursor('hour-left'),
          },
          {
            id: 'ha-history-hour-right',
            key: 'ArrowRight',
            modifiers: ['shift'] as 'shift'[],
            label: '',
            allowRepeat: true,
            handler: () => this.jumpHistoryCursor('hour-right'),
          },
          {
            id: 'ha-history-home',
            key: 'Home',
            label: '',
            handler: () => this.jumpHistoryCursor('home'),
          },
          {
            id: 'ha-history-end',
            key: 'End',
            label: '',
            handler: () => this.jumpHistoryCursor('end'),
          },
        ],
      },
      {
        id: 'ha-toggle-sensors',
        key: 'm',
        label:
          this.sectionView?.section === 'readings'
            ? t('actions.hideSensors')
            : t('actions.showSensors'),
        section: 'actions',
        showInMenu: inDetail && !!climateTarget && (climateTarget.related?.length ?? 0) > 0,
        activeOn: () => inDetail && !!climateTarget && (climateTarget.related?.length ?? 0) > 0,
        handler: () => this.toggleClimateSensors(),
      },
      {
        id: 'ha-link-status',
        label: statusBarText(this.state.link, Date.now(), t) ?? '',
        hint: '⌁',
        activeOn: () => statusBarText(this.state.link, Date.now(), t) != null,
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
