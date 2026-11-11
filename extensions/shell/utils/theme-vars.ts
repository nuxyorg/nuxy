const appliedKeys = new WeakMap<HTMLElement, Set<string>>()

/**
 * Applies a theme's colors/tokens as CSS custom properties on `root`, removing any
 * variable the previously applied theme set that the new one doesn't define.
 * Without this, optional keys (e.g. `shell-frame`) leak across live theme switches.
 */
export function applyThemeVars(
  root: HTMLElement,
  colors?: Record<string, string>,
  tokens?: Record<string, string>
): void {
  const next = new Map<string, string>([
    ...Object.entries(colors ?? {}),
    ...Object.entries(tokens ?? {}),
  ])
  for (const key of appliedKeys.get(root) ?? []) {
    if (!next.has(key)) root.style.removeProperty(`--${key}`)
  }
  for (const [key, val] of next) root.style.setProperty(`--${key}`, val)
  appliedKeys.set(root, new Set(next.keys()))
}
