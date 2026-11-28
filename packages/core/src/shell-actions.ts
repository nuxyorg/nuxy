import type { ShellAction } from './shell.js'

/** Expand grouped display actions into keyboard-routable bindings. */
export function flattenShellActions(actions: ShellAction[]): ShellAction[] {
  const flat: ShellAction[] = []
  for (const action of actions) {
    if (action.children?.length) {
      for (const child of action.children) {
        flat.push({
          ...child,
          activeOn: child.activeOn ?? action.activeOn,
        })
      }
      continue
    }
    flat.push(action)
  }
  return flat
}

/** Footer chip actions: top-level hints, filtered by `activeOn`. */
export function computeKeyHints(actions: ShellAction[]): ShellAction[] {
  return actions.filter(
    (action) => action.hint && (typeof action.activeOn !== 'function' || action.activeOn())
  )
}

/**
 * Ctrl+K palette actions: `showInMenu` actions, filtered by `menuActiveOn` when set,
 * else by `activeOn`.
 */
export function computeMenuActions(actions: ShellAction[]): ShellAction[] {
  return actions.filter((action) => {
    if (!action.showInMenu) return false
    const gate = action.menuActiveOn ?? action.activeOn
    return typeof gate !== 'function' || gate()
  })
}

/** Whether a footer hint chip should invoke `handler` on click. */
export function isShellActionClickable(action: ShellAction): boolean {
  if (action.clickable === false) return false
  if (action.children?.length && typeof action.handler !== 'function') return false
  return typeof action.handler === 'function'
}

const warnedMissingBreadcrumb = new Set<string>()

/**
 * Omnibar breadcrumb past the tool name: the `breadcrumb` of the first active,
 * unmodified Escape action (the one Esc runs). Empty when Esc closes the tool.
 */
export function computeEscapeBreadcrumb(actions: ShellAction[]): string[] {
  const esc = flattenShellActions(actions).find(
    (a) =>
      a.key === 'Escape' &&
      !a.modifiers?.length &&
      (typeof a.activeOn !== 'function' || a.activeOn())
  )
  if (!esc) return []
  if (!esc.breadcrumb) {
    const name = esc.id ?? esc.label
    if (!warnedMissingBreadcrumb.has(name)) {
      warnedMissingBreadcrumb.add(name)
      console.warn(
        `[nuxy] Escape action "${name}" has no breadcrumb: an Esc that does not close the tool must name its screen in the omnibar.`
      )
    }
    return []
  }
  return esc.breadcrumb.filter((label) => label !== '')
}
