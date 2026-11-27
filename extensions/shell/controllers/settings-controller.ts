import { logCaughtError } from '@nuxyorg/core'
import { applyUiFontSettings } from '@nuxyorg/extension-sdk'
import type { ReactiveController, ReactiveControllerHost } from '@nuxyorg/core'
import type { ShellConfig } from '../types.ts'
import { applyThemeVars } from '../utils/theme-vars.ts'
import { applyAnimationsMode, applyExitAnimations } from '../../shared/motion.ts'

export class SettingsController implements ReactiveController {
  private _settings: ShellConfig = {}
  private _reducedMotionMql: MediaQueryList | null = null
  private _onReducedMotionChange: (() => void) | null = null

  get settings(): ShellConfig {
    return this._settings
  }

  constructor(private readonly host: ReactiveControllerHost) {
    host.addController(this)
  }

  hostConnected(): void {
    this._bindReducedMotionListener()
  }

  hostDisconnected(): void {
    this._unbindReducedMotionListener()
  }

  applySettings(s: ShellConfig): void {
    this._settings = { ...this._settings, ...s }
    this.applySettingsToDOM(s)
    this.host.requestUpdate()
  }

  applySettingsToDOM(s: ShellConfig): void {
    if (s.zoom) document.documentElement.style.zoom = s.zoom
    applyUiFontSettings({ font: s.font, fontWeight: s.fontWeight })
    if (s.theme) this.applyThemeByName(s.theme)

    if (s.kbdScheme) {
      let scheme = s.kbdScheme
      if (scheme === 'auto') {
        const isMac =
          typeof navigator !== 'undefined' &&
          (/Mac|iPad|iPhone|iPod/.test(navigator.platform) ||
            /Mac|iPad|iPhone|iPod/.test(navigator.userAgent))
        scheme = isMac ? 'mac' : 'windows'
      }
      const attrValue = scheme === 'mac' ? 'mac' : 'pc'
      document.documentElement.setAttribute('data-kbd-scheme', attrValue)
      document.dispatchEvent(new CustomEvent('nuxy-kbd-scheme-updated'))
    }

    this._applyAnimationsAttr()
  }

  applyThemeByName(name: string): void {
    window.core?.ipc
      ?.invoke('kernel', 'getThemeByName', { name })
      .then((themeRes: unknown) => {
        const tr = themeRes as {
          success: boolean
          data: { colors?: Record<string, string>; tokens?: Record<string, string> }
        } | null
        if (!tr?.success || !tr.data) return
        const { colors, tokens } = tr.data
        applyThemeVars(document.documentElement, colors, tokens)
      })
      .catch((err) => logCaughtError('com.nuxy.shell', err, 'getThemeByName'))
  }

  private _applyAnimationsAttr(): void {
    applyAnimationsMode(this._settings.animations)
    applyExitAnimations(this._settings.exitAnimations)
  }

  private _bindReducedMotionListener(): void {
    if (typeof window === 'undefined' || !window.matchMedia) return
    this._unbindReducedMotionListener()
    this._reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)')
    this._onReducedMotionChange = () => this._applyAnimationsAttr()
    this._reducedMotionMql.addEventListener('change', this._onReducedMotionChange)
  }

  private _unbindReducedMotionListener(): void {
    if (this._reducedMotionMql && this._onReducedMotionChange) {
      this._reducedMotionMql.removeEventListener('change', this._onReducedMotionChange)
    }
    this._reducedMotionMql = null
    this._onReducedMotionChange = null
  }
}
