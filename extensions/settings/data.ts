import { applyUiFontSettings } from '@nuxyorg/extension-sdk'
import { logCaughtError } from '@nuxyorg/core'
import type { NuxySettings, SelectOption, ExtSettingsInfo } from './types.ts'
import { DEFAULT_SETTINGS } from './utils/settings-options.ts'
import { buildIconPackOptions, resolveSingleIconPack } from './utils/icon-pack-defaults.ts'
import { normalizePriorityListFields } from './utils/priority-list.ts'

const EXT_ID = 'com.nuxy.settings'
const OLLAMA_EXT_ID = 'com.nuxy.ollama'

export interface InstalledExtension {
  id: string
  manifest: { name: string; bootstrap?: boolean; type: string; [key: string]: unknown }
  disabled?: boolean
}

export interface SettingsDataState {
  themes: SelectOption[]
  iconPacks: SelectOption[]
  systemFonts: string[]
  settings: NuxySettings
  extSchemas: ExtSettingsInfo[]
  extValues: Record<string, Record<string, unknown>>
  installedExtensions: InstalledExtension[]
  ollamaModelOptions: SelectOption[]
}

export type SettingsDataPatch = Partial<SettingsDataState>

export function loadSettingsData(onPatch: (patch: SettingsDataPatch) => void): () => void {
  const cleanups: Array<() => void> = []

  if (!window.core?.ipc) return () => {}

  window.core.themes
    ?.list()
    .then((res) => {
      const r = res as { success: boolean; data?: unknown[] }
      if (r?.success && Array.isArray(r.data)) {
        onPatch({
          themes: r.data.map((name) => ({ value: name as string, label: name as string })),
        })
      }
    })
    .catch((err) => logCaughtError(EXT_ID, err))

  window.core.icons
    ?.listPacks()
    .then((res) => {
      const r = res as { success: boolean; data?: unknown[] }
      if (r?.success && Array.isArray(r.data)) {
        const packNames = r.data.map((name) => String(name))
        onPatch({ iconPacks: buildIconPackOptions(packNames) })
        window.core.ipc
          .invoke(EXT_ID, 'getSettings', {}, { callerExtId: EXT_ID })
          .then((settingsRes) => {
            const sr = settingsRes as { success: boolean; data?: NuxySettings }
            if (!sr?.success || !sr.data) return
            const resolved = resolveSingleIconPack(sr.data, packNames)
            if (!resolved) return
            onPatch({ settings: resolved })
            window.core?.events?.emit('settings-updated', resolved as Record<string, unknown>)
            window.core.ipc
              .invoke(EXT_ID, 'saveSettings', resolved, { callerExtId: EXT_ID })
              .catch((err) => logCaughtError(EXT_ID, err))
          })
          .catch((err) => logCaughtError(EXT_ID, err))
      }
    })
    .catch((err) => logCaughtError(EXT_ID, err))

  window.core.ipc
    .invoke('kernel', 'listSystemFonts', {})
    .then((res) => {
      const r = res as { success: boolean; data?: unknown[] }
      if (r?.success && Array.isArray(r.data)) onPatch({ systemFonts: r.data as string[] })
    })
    .catch((err) => logCaughtError(EXT_ID, err))

  window.core.ipc
    .invoke(EXT_ID, 'getSettings', {}, { callerExtId: EXT_ID })
    .then((res) => {
      const r = res as { success: boolean; data?: NuxySettings }
      if (r?.success && r.data) {
        onPatch({ settings: r.data })
        if (r.data.zoom) document.documentElement.style.zoom = r.data.zoom
        applyUiFontSettings({ font: r.data.font, fontWeight: r.data.fontWeight })
        window.core?.events?.emit('settings-loaded', r.data as Record<string, unknown>)
      }
    })
    .catch((err) => logCaughtError(EXT_ID, err))

  const fetchExtData = () => {
    window.core.ipc
      .invoke('kernel', 'listInstalledExtensions', {})
      .then((res) => {
        const r = res as { success: boolean; data?: unknown[] }
        if (r?.success && Array.isArray(r.data)) {
          onPatch({ installedExtensions: r.data as InstalledExtension[] })
        }
      })
      .catch((err) => logCaughtError(EXT_ID, err))

    window.core.ipc
      .invoke('kernel', 'getExtensionSettingsSchemas', {})
      .then((res) => {
        const r = res as { success: boolean; data?: ExtSettingsInfo[] }
        if (r?.success && Array.isArray(r.data) && r.data.length > 0) {
          onPatch({ extSchemas: r.data })
          if (r.data.some((info) => info.extId === OLLAMA_EXT_ID)) {
            window.core.ipc
              .invoke(OLLAMA_EXT_ID, 'models', {}, { callerExtId: EXT_ID })
              .then((mRes) => {
                const mr = mRes as { success: boolean; data?: string[] }
                if (mr?.success && Array.isArray(mr.data) && mr.data.length > 0) {
                  onPatch({
                    ollamaModelOptions: mr.data.map((name) => ({ value: name, label: name })),
                  })
                }
              })
              .catch((err) => logCaughtError(EXT_ID, err))
          }
          r.data.forEach((info) => {
            window.core.ipc
              .invoke(EXT_ID, 'getExtensionSettingValues', info.extId, { callerExtId: EXT_ID })
              .then((vRes) => {
                const vr = vRes as { success: boolean; data?: Record<string, unknown> }
                if (vr?.success && vr.data) {
                  onPatch({
                    extValues: {
                      [info.extId]: normalizePriorityListFields(info, vr.data),
                    },
                  })
                }
              })
              .catch((err) => logCaughtError(EXT_ID, err))
          })
        }
      })
      .catch((err) => logCaughtError(EXT_ID, err))
  }

  fetchExtData()
  const offLocale = window.core?.events?.on('locale-changed', fetchExtData)
  if (offLocale) cleanups.push(offLocale)

  return () => cleanups.forEach((fn) => fn())
}

export function createDefaultSettingsData(): SettingsDataState {
  return {
    themes: [],
    iconPacks: [],
    systemFonts: [],
    settings: DEFAULT_SETTINGS,
    extSchemas: [],
    extValues: {},
    installedExtensions: [],
    ollamaModelOptions: [],
  }
}
