/** Root of the HA tool navigation stack. */
export type GridView = { kind: 'grid' }

export type HaSection = 'more' | 'readings' | 'history' | 'detail' | 'card'

export type SectionView = {
  kind: 'section'
  entityId: string
  section: HaSection
  titleKey: string
  /** `data-nav-id` (or tile index) to restore when this view is popped. */
  focusReturnId: string
  /** Session scroll memory for this section. */
  scrollTop?: number
  selectedRow?: number
}

export type HaView = GridView | SectionView

export const GRID_VIEW: GridView = { kind: 'grid' }

export function currentView(stack: readonly HaView[]): HaView {
  return stack[stack.length - 1] ?? GRID_VIEW
}

export function pushSection(
  stack: readonly HaView[],
  section: Omit<SectionView, 'kind'>
): HaView[] {
  const base = stack.length ? [...stack] : [GRID_VIEW]
  return [...base, { kind: 'section', ...section }]
}

export function popView(stack: readonly HaView[]): {
  stack: HaView[]
  popped: HaView | null
} {
  if (stack.length <= 1) return { stack: stack.length ? [...stack] : [GRID_VIEW], popped: null }
  const next = stack.slice(0, -1)
  return { stack: next.length ? next : [GRID_VIEW], popped: stack[stack.length - 1]! }
}

/** Pop until the top is the grid (omnibar search wins). */
export function popToGrid(stack: readonly HaView[]): {
  stack: HaView[]
  popped: HaView[]
} {
  if (stack.length <= 1) return { stack: [GRID_VIEW], popped: [] }
  return { stack: [GRID_VIEW], popped: stack.slice(1) }
}

export function breadcrumbLabels(
  stack: readonly HaView[],
  entityName: (entityId: string) => string,
  t: (key: string) => string
): string[] {
  const labels: string[] = []
  for (const view of stack) {
    if (view.kind === 'grid') continue
    if (labels.length === 0) labels.push(entityName(view.entityId))
    labels.push(t(view.titleKey))
  }
  return labels
}

export function isSectionView(view: HaView): view is SectionView {
  return view.kind === 'section'
}
