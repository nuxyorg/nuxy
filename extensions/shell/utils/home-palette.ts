/* cspell:ignore prefs unhides */
import type { ShellAction } from '@nuxyorg/core'
import type { ListItem } from '../types.ts'
import { movePinned, toggleHidden, togglePinned, type HomePrefs } from './home-prefs.ts'

export interface HomePaletteContext {
  /** Currently selected home/list row. */
  item: ListItem | null
  prefs: HomePrefs
  /** The selected tool declares `entry.settings`. */
  hasSettings: boolean
  t: (key: string) => string
  /** Apply + persist new prefs, keeping the selection on `focusId`. */
  onChange: (prefs: HomePrefs, focusId: string) => void
  openSettings: (toolId: string) => void
}

/**
 * Ctrl+K entries for the selected tool row when no tool is open: Pin/Unpin,
 * Move up/down (pinned section only), Open settings, Hide from home / Show on home.
 */
export function buildHomePaletteActions(ctx: HomePaletteContext): ShellAction[] {
  const { item, prefs, t } = ctx
  if (!item?.isTool || (item.kind && item.kind !== 'tool')) return []
  const id = item.id
  const isPinned = prefs.pinned.includes(id)
  const isHidden = prefs.hidden.includes(id)
  const actions: ShellAction[] = []
  const push = (actionId: string, label: string, handler: () => void, section = 'home') =>
    actions.push({ id: actionId, label, section, showInMenu: true, handler })

  push(
    isPinned ? 'home:unpin' : 'home:pin',
    t(isPinned ? 'home.actions.unpin' : 'home.actions.pin'),
    () => ctx.onChange(togglePinned(prefs, id), id)
  )

  if (isPinned && item.homeSection === 'pinned') {
    const index = prefs.pinned.indexOf(id)
    if (index > 0) {
      push('home:move-up', t('home.actions.moveUp'), () =>
        ctx.onChange(movePinned(prefs, id, -1), id)
      )
    }
    if (index < prefs.pinned.length - 1) {
      push('home:move-down', t('home.actions.moveDown'), () =>
        ctx.onChange(movePinned(prefs, id, 1), id)
      )
    }
  }

  if (ctx.hasSettings) {
    push('home:settings', t('commandPalette.openSettings'), () => ctx.openSettings(id), 'settings')
  }

  push(
    isHidden ? 'home:unhide' : 'home:hide',
    t(isHidden ? 'home.actions.unhide' : 'home.actions.hide'),
    () => ctx.onChange(toggleHidden(prefs, id), id),
    'visibility'
  )

  return actions
}
