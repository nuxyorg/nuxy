import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { createSettingsActions, type SettingsActions } from './actions.ts'
import { createDefaultSettingsData, loadSettingsData, type SettingsDataState } from './data.ts'
import {
  computeSettingsMeta,
  filterSettingsByQuery,
  reconcileSelectedRowAfterMetaChange,
  resolveDeeplinkSectionId,
  type SettingsMeta,
} from './meta.ts'
import type {
  AnyRow,
  ExtMemberToggleRow,
  LanguageRemoveRow,
  NuxySettings,
  SelectOption,
  StateSnapshot,
} from './types.ts'
import { parseListFieldValue } from './utils/list-field.ts'
import { getRowCurrentValue, getRowOptions, isBooleanRow } from './utils/settings-options.ts'

const EXT_ID = 'com.nuxy.settings'

export interface SettingsUIState {
  selectedRow: number
  activeSelect: string | null
  activePriorityList: string | null
  selectFocused: number
  priorityFocused: number
  selectedSectionId: string | null
  focusedPanel: 'left' | 'right'
  /**
   * Way the detail panel should slide on the last section change:
   * `1` = down the list (new page from below), `-1` = up, `null` = no slide.
   */
  slideDir: 1 | -1 | null
}

export interface SettingsControllerState extends SettingsDataState, SettingsUIState {}

export class SettingsController extends BaseExtensionController<SettingsControllerState> {
  readonly inputRefs: Record<string, HTMLInputElement | null> = {}

  private actions: SettingsActions | null = null
  private meta: SettingsMeta | null = null
  private filterQuery = ''
  private dataCleanup: (() => void) | null = null
  private pendingExtToggles = new Map<string, boolean>()

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        ...createDefaultSettingsData(),
        selectedRow: -1,
        activeSelect: null,
        activePriorityList: null,
        selectFocused: 0,
        priorityFocused: 0,
        selectedSectionId: null,
        focusedPanel: 'right',
        slideDir: null,
      },
      onUpdate
    )
  }

  protected onStoreChange(): void {
    this.recomputeMeta()
    this.onUpdate()
    window.core?.shell?.refreshShellActions()
  }

  get state(): SettingsControllerState {
    return this.store.getState()
  }

  get computedMeta(): SettingsMeta | null {
    return this.meta
  }

  connect(): void {
    this.actions = createSettingsActions({
      getSettings: () => this.state.settings,
      getExtValues: () => this.state.extValues,
      getFontFamilyMap: () => this.meta?.fontFamilyMap ?? {},
      setSettings: (next) => this.store.setState({ settings: next }),
      patchExtValues: (extId, values) => {
        this.store.setState((prev) => ({
          extValues: { ...prev.extValues, [extId]: values },
        }))
      },
      patchPriorityReorder: (extId, values, focusIndex) => {
        this.store.setState((prev) => ({
          priorityFocused: focusIndex,
          extValues: { ...prev.extValues, [extId]: values },
        }))
      },
      setActiveSelect: (key) =>
        this.store.setState({
          activeSelect: key,
          ...(key !== null ? { activePriorityList: null } : {}),
        }),
    })

    this.dataCleanup = loadSettingsData((patch) => {
      this.store.setState((prev) => {
        const next = { ...prev, ...patch }
        if (patch.extValues) {
          next.extValues = { ...prev.extValues, ...patch.extValues }
        }
        return next
      })
    })

    this.recomputeMeta()
    this.syncSearchPlaceholder()
    this.bindKeyActions()
  }

  disconnect(): void {
    for (const [extId, enabled] of this.pendingExtToggles) {
      window.core?.ipc
        ?.invoke('kernel', 'setExtensionEnabled', { extId, enabled })
        .catch((err) => logCaughtError('com.nuxy.settings', err, 'setExtensionEnabled'))
    }
    this.pendingExtToggles.clear()
    this.dataCleanup?.()
    this.dataCleanup = null
    this.filterQuery = ''
    this.t.destroy()
    window.core?.shell?.registerShellActions(null)
  }

  toggleExtPending(extId: string, enabled: boolean): void {
    this.pendingExtToggles.set(extId, enabled)
    this.store.setState((prev) => ({
      installedExtensions: prev.installedExtensions.map((ext) =>
        ext.id === extId ? { ...ext, disabled: !enabled } : ext
      ),
    }))
  }

  setFilterQuery(query: string): void {
    const next = query ?? ''
    if (this.filterQuery === next) return
    this.filterQuery = next
    this.store.setState({
      selectedRow: -1,
      activeSelect: null,
      activePriorityList: null,
      focusedPanel: 'right',
    })
    this.recomputeMeta()
  }

  syncSearchPlaceholder(): void {
    this.recomputeMeta()
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  setSelectedRow(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedRow
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({ selectedRow: next })
  }

  setActiveSelect(key: string | null): void {
    this.store.setState({
      activeSelect: key,
      activePriorityList: key === null ? this.state.activePriorityList : null,
    })
  }

  setActivePriorityList(key: string | null): void {
    this.store.setState({
      activePriorityList: key,
      activeSelect: key === null ? this.state.activeSelect : null,
      priorityFocused: key === null ? 0 : 0,
    })
  }

  setPriorityFocused(index: number | ((prev: number) => number)): void {
    const prev = this.state.priorityFocused
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({ priorityFocused: next })
  }

  get effectiveSectionId(): string | null {
    const id = this.state.selectedSectionId
    const sections = this.meta?.sectionsToRender ?? []
    if (!sections.length) return null
    if (id && sections.some((s) => s.id === id)) return id
    return sections[0].id
  }

  setSelectedSection(id: string, opts?: { focusRight?: boolean }): void {
    const sections = this.meta?.sectionsToRender ?? []
    const prev = sections.findIndex((s) => s.id === this.effectiveSectionId)
    const next = sections.findIndex((s) => s.id === id)
    const slideDir: 1 | -1 | null =
      prev >= 0 && next >= 0 && next !== prev ? (next > prev ? 1 : -1) : null
    this.store.setState({
      selectedSectionId: id,
      selectedRow: -1,
      activeSelect: null,
      activePriorityList: null,
      slideDir,
      ...(opts?.focusRight === false ? {} : { focusedPanel: 'right' as const }),
    })
  }

  /** Clears the slide flag after the detail panel animation finishes. */
  clearSlideDir(): void {
    if (this.state.slideDir !== null) this.store.setState({ slideDir: null })
  }

  /**
   * Selects an extension's settings panel by id, e.g. when activated via the
   * `nuxy://settings/extension/:extId` deeplink. `path` is the deeplink path
   * segment after the extension id host (e.g. "extension/nyaa"). No-op for
   * any other path shape, or when the extId has no matching section.
   *
   * Returns whether a matching section was found and selected. The target
   * extension's section only exists once its settings schema has loaded
   * (`extSchemas`, fetched async in `connect()`), which can resolve after
   * this is first called — callers should keep retrying on subsequent
   * updates until this returns true.
   */
  selectPanelFromDeeplinkPath(path: string): boolean {
    const sectionId = resolveDeeplinkSectionId(path, this.meta?.sectionsToRender ?? [])
    if (sectionId) {
      const start = this.meta?.sectionStartIndex[sectionId] ?? 0
      this.store.setState({
        selectedSectionId: sectionId,
        selectedRow: start,
        activeSelect: null,
        activePriorityList: null,
        focusedPanel: 'right',
        slideDir: null,
      })
    }
    return sectionId !== null
  }

  setSelectFocused(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectFocused
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({ selectFocused: next })
  }

  getStateSnapshot(): StateSnapshot {
    const meta = this.meta
    return {
      settings: this.state.settings,
      selectedRow: this.state.selectedRow,
      activeSelect: this.state.activeSelect,
      activePriorityList: this.state.activePriorityList,
      selectFocused: this.state.selectFocused,
      priorityFocused: this.state.priorityFocused,
      allRows: meta?.allRows ?? [],
      extValues: this.state.extValues,
      sectionsToRender: meta?.sectionsToRender ?? [],
    }
  }

  private recomputeMeta(): void {
    const prevMeta = this.meta
    const s = this.state
    const base = computeSettingsMeta({
      themes: s.themes,
      iconPacks: s.iconPacks,
      systemFonts: s.systemFonts,
      extSchemas: s.extSchemas,
      installedExtensions: s.installedExtensions,
      ollamaModelOptions: s.ollamaModelOptions,
      preferredLanguages: s.settings.preferredLanguages ?? [],
      extValues: s.extValues,
      t: this.t.t,
    })
    this.meta = filterSettingsByQuery(base, this.filterQuery)

    const nextRow = reconcileSelectedRowAfterMetaChange(
      s.selectedSectionId,
      s.selectedRow,
      prevMeta,
      this.meta
    )
    if (nextRow !== s.selectedRow) {
      this.store.setState({ selectedRow: nextRow })
    }
  }

  private bindKeyActions(): void {
    window.core?.shell?.registerShellActions(() => this.buildKeyActions())
  }

  private buildKeyActions(): ShellAction[] {
    const t = this.t.t
    const { focusedPanel } = this.state
    const actions =
      focusedPanel === 'left' ? this.buildLeftPanelKeyActions(t) : this.buildRightPanelKeyActions(t)
    return actions
  }

  private buildLeftPanelKeyActions(t: (key: string) => string): ShellAction[] {
    const sections = this.meta?.sectionsToRender ?? []
    const currentIdx = sections.findIndex((s) => s.id === this.effectiveSectionId)

    const enterRight = () => {
      const sectionId = this.effectiveSectionId
      if (!sectionId) return
      const start = this.meta?.sectionStartIndex[sectionId] ?? 0
      this.store.setState({ focusedPanel: 'right', selectedRow: start })
    }

    return [
      pairedKeyAction({
        label: t('actions.navigate'),
        allowRepeat: true,
        negative: () => {
          if (currentIdx > 0) {
            this.setSelectedSection(sections[currentIdx - 1].id, { focusRight: false })
          }
        },
        positive: () => {
          if (currentIdx < sections.length - 1) {
            this.setSelectedSection(sections[currentIdx + 1].id, { focusRight: false })
          }
        },
      }),
      {
        key: 'ArrowRight',
        label: '',
        handler: enterRight,
      },
      {
        key: 'Enter',
        label: t('actions.openSetting'),
        hint: '↵',
        handler: enterRight,
      },
    ]
  }

  private getActivePriorityRow(): AnyRow | null {
    const key = this.state.activePriorityList
    if (!key) return null
    return this.meta?.allRows.find((row) => row.key === key) ?? null
  }

  private getPriorityListLength(row: AnyRow): number {
    return parseListFieldValue(this.getRowValue(row)).length
  }

  private buildRightPanelKeyActions(t: (key: string) => string): ShellAction[] {
    const inSubMode = this.state.activeSelect !== null || this.state.activePriorityList !== null
    const list: ShellAction[] = [
      {
        key: 'ArrowLeft',
        label: '',
        handler: () => {
          if (this.state.activeSelect !== null || this.state.activePriorityList !== null) return
          this.store.setState({ focusedPanel: 'left', selectedRow: -1 })
        },
      },
      pairedKeyAction({
        label: t('actions.navigate'),
        allowRepeat: true,
        negative: () => {
          const { activeSelect, activePriorityList } = this.state
          if (activePriorityList !== null) {
            this.setPriorityFocused((i) => Math.max(i - 1, 0))
            return
          }
          if (activeSelect !== null) {
            this.setSelectFocused((i) => Math.max(i - 1, 0))
            return
          }
          const sectionId = this.effectiveSectionId
          if (!sectionId) return
          const start = this.meta?.sectionStartIndex[sectionId] ?? 0
          this.setSelectedRow((prev) => {
            if (prev < start) return prev
            if (prev === start) return -1
            return prev - 1
          })
        },
        positive: () => {
          const snap = this.getStateSnapshot()
          if (snap.activePriorityList !== null) {
            const row = this.getActivePriorityRow()
            if (!row) return
            const lastIdx = Math.max(0, this.getPriorityListLength(row) - 1)
            this.setPriorityFocused((i) => Math.min(i + 1, lastIdx))
            return
          }
          if (snap.activeSelect !== null) {
            const row = snap.allRows.find((r) => r.key === snap.activeSelect)
            if (row) this.setSelectFocused((i) => Math.min(i + 1, row.options.length - 1))
            return
          }
          const sectionId = this.effectiveSectionId
          if (!sectionId) return
          const section = snap.sectionsToRender.find((s) => s.id === sectionId)
          if (!section) return
          const start = this.meta?.sectionStartIndex[sectionId] ?? 0
          const lastIdx = start + section.resolvedRows.length - 1
          this.setSelectedRow((prev) => {
            if (prev < start) return start
            return Math.min(prev + 1, lastIdx)
          })
        },
      }),
      {
        key: 'Enter',
        label: inSubMode ? t('actions.closeSetting') : t('actions.openSetting'),
        hint: '↵',
        handler: () => {
          const snap = this.getStateSnapshot()
          if (snap.activeSelect !== null) {
            const row = snap.allRows.find((r) => r.key === snap.activeSelect)
            if (row) {
              const opt = row.options[snap.selectFocused]
              if (opt) this.actions?.handleRowSelect(row, opt.value)
              this.setActiveSelect(null)
            }
            return
          }
          if (snap.activePriorityList !== null) {
            this.setActivePriorityList(null)
            return
          }
          const row = snap.allRows[snap.selectedRow]
          if (!row) return
          const isLangRemove = 'isLanguageRemove' in row && row.isLanguageRemove
          if (isLangRemove) {
            this.actions?.removeLanguage((row as { langCode: string }).langCode)
            return
          }
          const isListRemove = 'isExtListRemove' in row && row.isExtListRemove
          if (isListRemove) {
            this.actions?.removeListItem(row.extId, row.fieldKey, row.itemValue)
            return
          }
          const isListAdd = 'isExtListAdd' in row && row.isExtListAdd
          if (isListAdd) {
            const focusInput = () => {
              this.inputRefs[row.key]?.focus()
            }
            focusInput()
            queueMicrotask(focusInput)
            setTimeout(focusInput, 0)
            return
          }
          const isExtToggle = 'isExtToggle' in row && row.isExtToggle
          if (isExtToggle) {
            const currentEnabled = !(
              this.state.installedExtensions.find((e) => e.id === row.extId)?.disabled ?? false
            )
            this.toggleExtPending(row.extId, !currentEnabled)
            return
          }
          const isLang = 'isLanguage' in row && row.isLanguage
          if (!isLang && isBooleanRow(row)) {
            this.handleRowSelect(row, !this.getRowValue(row))
            return
          }
          if (row.isExtension && row.type === 'priority-list') {
            this.setActivePriorityList(row.key)
            return
          }
          if (
            !isLang &&
            row.isExtension &&
            row.type !== 'select' &&
            row.type !== 'toggle' &&
            row.type !== 'priority-list'
          ) {
            const focusInput = () => {
              this.inputRefs[row.key]?.focus()
              this.inputRefs[row.key]?.select()
            }
            focusInput()
            queueMicrotask(focusInput)
            setTimeout(focusInput, 0)
          } else if (row.options && row.options.length > 0) {
            const currentValue = isLang
              ? ''
              : row.isExtension
                ? (snap.extValues[(row as { extId: string }).extId]?.[
                    (row as { fieldKey: string }).fieldKey
                  ] ??
                  (row as { default?: unknown }).default ??
                  '')
                : snap.settings[row.key as keyof NuxySettings]
            const currentIdx = row.options.findIndex(
              (o: SelectOption) => String(o.value) === String(currentValue)
            )
            this.setSelectFocused(Math.max(0, currentIdx))
            this.setActiveSelect(row.key)
          }
        },
      },
    ]

    if (this.isReorderableRow() && !inSubMode) {
      list.push(
        pairedKeyAction({
          label: t('actions.reorderPriority'),
          hint: ['⇧', '↑↓'],
          modifiers: ['shift'],
          allowRepeat: true,
          negative: () => this.moveSelectedRow(-1),
          positive: () => this.moveSelectedRow(1),
        })
      )
    }

    if (this.state.activePriorityList !== null) {
      const row = this.getActivePriorityRow()
      list.push(
        pairedKeyAction({
          label: t('actions.reorderPriority'),
          hint: ['⇧', '↑↓'],
          modifiers: ['shift'],
          allowRepeat: true,
          negative: () => {
            if (!row || !row.isExtension || !('fieldKey' in row)) return
            const idx = this.state.priorityFocused
            if (idx <= 0) return
            this.actions?.reorderPriorityList(
              row.extId,
              row.fieldKey,
              idx,
              idx - 1,
              row.default,
              idx - 1
            )
          },
          positive: () => {
            if (!row || !row.isExtension || !('fieldKey' in row)) return
            const idx = this.state.priorityFocused
            const last = this.getPriorityListLength(row) - 1
            if (idx >= last) return
            this.actions?.reorderPriorityList(
              row.extId,
              row.fieldKey,
              idx,
              idx + 1,
              row.default,
              idx + 1
            )
          },
        }),
        {
          key: 'Escape',
          label: t('actions.closeSetting'),
          breadcrumb: [row?.label ?? ''],
          handler: () => this.setActivePriorityList(null),
        }
      )
    }

    return list
  }

  /** Selected `extension-toggles` member row of a reorderable field, or null. */
  private reorderableMemberRow(): ExtMemberToggleRow | null {
    const row = this.meta?.allRows[this.state.selectedRow]
    if (!row || !('isExtMemberToggle' in row) || !row.isExtMemberToggle || !row.orderKey)
      return null
    return row
  }

  /** Selected preferred-language row, or null. */
  private languageRow(): LanguageRemoveRow | null {
    const row = this.meta?.allRows[this.state.selectedRow]
    if (!row || !('isLanguageRemove' in row) || !row.isLanguageRemove) return null
    return row
  }

  /** Whether the selected row belongs to an ordered list that Shift+↑↓ can reorder. */
  private isReorderableRow(): boolean {
    return this.reorderableMemberRow() !== null || this.languageRow() !== null
  }

  /** Shift+↑↓: move the selected row within its list, keeping it selected. */
  private moveSelectedRow(delta: -1 | 1): void {
    const moved = this.moveLanguageRow(delta) || this.moveMemberRow(delta)
    if (moved) this.store.setState({ selectedRow: this.state.selectedRow + delta })
  }

  private moveLanguageRow(delta: -1 | 1): boolean {
    const row = this.languageRow()
    return !!row && !!this.actions?.moveLanguage(row.langCode, delta)
  }

  private moveMemberRow(delta: -1 | 1): boolean {
    const row = this.reorderableMemberRow()
    if (!row?.orderKey || !this.meta) return false
    const memberIds = this.meta.allRows
      .filter(
        (r): r is ExtMemberToggleRow =>
          'isExtMemberToggle' in r &&
          r.isExtMemberToggle &&
          r.extId === row.extId &&
          r.fieldKey === row.fieldKey
      )
      .map((r) => r.memberId)
    return !!this.actions?.moveExtMember(row.extId, row.orderKey, memberIds, row.memberId, delta)
  }

  handleRowSelect(row: AnyRow, value: unknown): void {
    if ('isExtToggle' in row && row.isExtToggle) {
      this.toggleExtPending(row.extId, value as boolean)
      return
    }
    this.actions?.handleRowSelect(row, value)
  }

  handleListAdd(row: { extId: string; fieldKey: string }, value: string): void {
    this.actions?.addListItem(row.extId, row.fieldKey, value)
  }

  handleListRemove(row: { extId: string; fieldKey: string; itemValue: string }): void {
    this.actions?.removeListItem(row.extId, row.fieldKey, row.itemValue)
  }

  handleExtInputChange(row: AnyRow, value: string): void {
    this.actions?.handleExtInputChange(row, value)
  }

  handleExtInputBlur(row: AnyRow, value: string): void {
    this.actions?.handleExtInputBlur(row, value)
  }

  onSelectOpen(rowKey: string, globalIdx: number, focusedIdx: number): void {
    this.store.setState({ selectedRow: globalIdx, selectFocused: focusedIdx, activeSelect: rowKey })
  }

  onItemClick(globalIdx: number): void {
    this.store.setState({ selectedRow: globalIdx, activeSelect: null, activePriorityList: null })
  }

  getRowValue(row: AnyRow): unknown {
    return getRowCurrentValue(
      row,
      this.state.settings,
      this.state.extValues,
      this.state.installedExtensions
    )
  }

  getRowOpts(row: AnyRow): SelectOption[] {
    return getRowOptions(row, this.getStateSnapshot())
  }
}
