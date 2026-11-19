import { applyUiFontSettings } from '@nuxyorg/extension-sdk'
import { logCaughtError } from '@nuxyorg/core'
import type { NuxySettings, AnyRow } from './types.ts'
import { parseListFieldValue } from './utils/list-field.ts'
import {
  moveListItem,
  swapPriorityListItems,
  resolvePriorityListOrder,
} from './utils/priority-list.ts'

const EXT_ID = 'com.nuxy.settings'

const NUMERIC_SETTING_KEYS = new Set<keyof NuxySettings>([
  'windowWidth',
  'windowMaxHeight',
  'opacity',
])

function coerceSettingValue(key: keyof NuxySettings, value: unknown): unknown {
  if (!NUMERIC_SETTING_KEYS.has(key) || typeof value !== 'string' || value.trim() === '') {
    return value
  }
  const n = Number(value)
  return Number.isFinite(n) ? n : value
}

export interface SettingsActionsContext {
  getSettings: () => NuxySettings
  getExtValues: () => Record<string, Record<string, unknown>>
  getFontFamilyMap: () => Record<string, string>
  setSettings: (next: NuxySettings) => void
  patchExtValues: (extId: string, values: Record<string, unknown>) => void
  patchPriorityReorder: (extId: string, values: Record<string, unknown>, focusIndex: number) => void
  setActiveSelect: (key: string | null) => void
}

export function createSettingsActions(ctx: SettingsActionsContext) {
  const applyTheme = (name: string): void => {
    if (!name || !window.core?.ipc?.invoke) return
    window.core.ipc
      .invoke('kernel', 'getThemeByName', { name })
      .then((res) => {
        const r = res as {
          success: boolean
          data?: { colors?: Record<string, string>; tokens?: Record<string, string> }
        }
        if (!r?.success || !r.data) return
        const { colors, tokens } = r.data
        const root = document.documentElement
        Array.from({ length: root.style.length }, (_, i) => root.style[i])
          .filter((p) => p.startsWith('--'))
          .forEach((p) => root.style.removeProperty(p))
        if (colors) Object.entries(colors).forEach(([k, v]) => root.style.setProperty(`--${k}`, v))
        if (tokens) Object.entries(tokens).forEach(([k, v]) => root.style.setProperty(`--${k}`, v))
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'getThemeByName'))
  }

  const applySettings = (s: NuxySettings): void => {
    if (s.zoom) document.documentElement.style.zoom = s.zoom
    applyUiFontSettings({
      font: s.font,
      fontWeight: s.fontWeight,
      fontFamilyMap: ctx.getFontFamilyMap(),
    })
    if (s.theme) applyTheme(String(s.theme))
  }

  const updateSetting = (key: keyof NuxySettings, value: unknown): void => {
    const settings = ctx.getSettings()
    const next: NuxySettings = { ...settings, [key]: coerceSettingValue(key, value) }
    ctx.setSettings(next)
    applySettings(next)
    ctx.setActiveSelect(null)
    window.core?.events?.emit('settings-updated', next as Record<string, unknown>)
    if (!window.core?.ipc?.invoke) return
    window.core.ipc
      .invoke(EXT_ID, 'saveSettings', next, { callerExtId: EXT_ID })
      .then(() => {
        if (key === 'preferredLanguages') window.core?.events?.emit('locale-changed')
        window.core.ipc
          .invoke('kernel', 'applyWindowSettings', next)
          .catch((err) => logCaughtError(EXT_ID, err, 'applyWindowSettings'))
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'saveSettings'))
  }

  const addLanguage = (code: string): void => {
    if (!code) return
    const settings = ctx.getSettings()
    const current = (settings.preferredLanguages || []).filter(Boolean)
    if (current.includes(code)) return
    updateSetting('preferredLanguages', [...current, code])
  }

  const removeLanguage = (code: string): void => {
    const settings = ctx.getSettings()
    const current = (settings.preferredLanguages || []).filter(Boolean)
    updateSetting(
      'preferredLanguages',
      current.filter((l) => l !== code)
    )
  }

  /** Moves `code` one step in the language priority order; false at either end. */
  const moveLanguage = (code: string, delta: -1 | 1): boolean => {
    const current = (ctx.getSettings().preferredLanguages || []).filter(Boolean)
    const order = moveListItem(current, code, delta)
    if (!order) return false
    updateSetting('preferredLanguages', order)
    return true
  }

  const persistExtValues = (extId: string, next: Record<string, unknown>): void => {
    ctx.setActiveSelect(null)
    window.core?.events?.emit('extension-settings-updated', { extId, values: next })
    if (!window.core?.ipc?.invoke) return
    window.core.ipc
      .invoke(
        EXT_ID,
        'saveExtensionSettingValues',
        { extId, values: next },
        { callerExtId: EXT_ID }
      )
      .catch((err) => logCaughtError(EXT_ID, err, 'saveExtensionSettingValues'))
  }

  const updateExtSetting = (extId: string, key: string, value: unknown): void => {
    const extValues = ctx.getExtValues()
    const next = { ...(extValues[extId] || {}), [key]: value }
    ctx.patchExtValues(extId, next)
    persistExtValues(extId, next)
  }

  const addListItem = (extId: string, fieldKey: string, rawValue: string): void => {
    const value = rawValue.trim()
    if (!value) return
    const current = parseListFieldValue(ctx.getExtValues()[extId]?.[fieldKey])
    if (current.includes(value)) return
    updateExtSetting(extId, fieldKey, [...current, value])
  }

  /** Saves `memberIds` (current display order) with `memberId` moved by `delta`. */
  const moveExtMember = (
    extId: string,
    orderKey: string,
    memberIds: string[],
    memberId: string,
    delta: -1 | 1
  ): boolean => {
    const order = moveListItem(memberIds, memberId, delta)
    if (!order) return false
    updateExtSetting(extId, orderKey, order)
    return true
  }

  const removeListItem = (extId: string, fieldKey: string, itemValue: string): void => {
    const current = parseListFieldValue(ctx.getExtValues()[extId]?.[fieldKey])
    updateExtSetting(
      extId,
      fieldKey,
      current.filter((v) => v !== itemValue)
    )
  }

  const reorderPriorityList = (
    extId: string,
    fieldKey: string,
    indexA: number,
    indexB: number,
    fallback?: unknown,
    focusIndex?: number
  ): void => {
    const current = resolvePriorityListOrder(ctx.getExtValues()[extId]?.[fieldKey], fallback)
    const next = swapPriorityListItems(current, indexA, indexB)
    const values = { ...(ctx.getExtValues()[extId] || {}), [fieldKey]: next }
    if (focusIndex !== undefined) {
      ctx.patchPriorityReorder(extId, values, focusIndex)
    } else {
      ctx.patchExtValues(extId, values)
    }
    persistExtValues(extId, values)
  }

  const toggleExtension = (extId: string, enabled: boolean): void => {
    ctx.setActiveSelect(null)
    if (!window.core?.ipc?.invoke) return
    window.core.ipc
      .invoke('kernel', 'setExtensionEnabled', { extId, enabled })
      .catch((err) => logCaughtError(EXT_ID, err, 'setExtensionEnabled'))
  }

  const handleRowSelect = (row: AnyRow, value: unknown): void => {
    const isLang = 'isLanguage' in row && row.isLanguage
    const isToggle = 'isExtToggle' in row && row.isExtToggle
    if (isLang) addLanguage(value as string)
    else if (isToggle) toggleExtension(row.extId, value as boolean)
    else if ('isExtMemberToggle' in row && row.isExtMemberToggle) {
      // The stored list holds the members turned off.
      if (value) removeListItem(row.extId, row.fieldKey, row.memberId)
      else addListItem(row.extId, row.fieldKey, row.memberId)
    } else if (row.isExtension) updateExtSetting(row.extId, row.fieldKey, value)
    else updateSetting(row.key as keyof NuxySettings, value)
  }

  const handleExtInputChange = (row: AnyRow, value: string): void => {
    if (!row.isExtension) return
    const extValues = ctx.getExtValues()
    ctx.patchExtValues(row.extId, { ...(extValues[row.extId] || {}), [row.fieldKey]: value })
    if (row.type === 'color') updateExtSetting(row.extId, row.fieldKey, value)
  }

  const handleExtInputBlur = (row: AnyRow, value: string): void => {
    if (row.isExtension) updateExtSetting(row.extId, row.fieldKey, value)
  }

  return {
    applySettings,
    updateSetting,
    addLanguage,
    removeLanguage,
    moveLanguage,
    updateExtSetting,
    addListItem,
    moveExtMember,
    removeListItem,
    reorderPriorityList,
    toggleExtension,
    handleRowSelect,
    handleExtInputChange,
    handleExtInputBlur,
  }
}

export type SettingsActions = ReturnType<typeof createSettingsActions>
