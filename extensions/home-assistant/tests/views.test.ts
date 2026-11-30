import { describe, it, expect } from 'vitest'
import {
  GRID_VIEW,
  breadcrumbLabels,
  currentView,
  popView,
  pushSection,
  type HaView,
  type SectionView,
} from '../utils/views.ts'

describe('view stack', () => {
  it('starts on the grid', () => {
    expect(currentView([GRID_VIEW])).toEqual(GRID_VIEW)
    expect(currentView([])).toEqual(GRID_VIEW)
  })

  it('pushSection appends a section and remembers the return focus id', () => {
    const stack = pushSection([GRID_VIEW], {
      entityId: 'climate.ac',
      section: 'more',
      titleKey: 'climate.more',
      focusReturnId: 'more',
    })
    expect(stack).toHaveLength(2)
    expect(currentView(stack)).toMatchObject({
      kind: 'section',
      entityId: 'climate.ac',
      section: 'more',
      focusReturnId: 'more',
    })
  })

  it('popView restores the previous view and returns the popped section', () => {
    const opened = pushSection([GRID_VIEW], {
      entityId: 'climate.ac',
      section: 'readings',
      titleKey: 'climate.metrics',
      focusReturnId: 'temp',
    })
    const { stack, popped } = popView(opened)
    expect(stack).toEqual([GRID_VIEW])
    expect(popped).toMatchObject({ kind: 'section', section: 'readings', focusReturnId: 'temp' })
    expect(popView([GRID_VIEW]).popped).toBeNull()
  })

  it('allows nested sections and pops one level at a time', () => {
    let stack: HaView[] = [GRID_VIEW]
    stack = pushSection(stack, {
      entityId: 'climate.ac',
      section: 'detail',
      titleKey: 'climate.controls',
      focusReturnId: '0',
    })
    stack = pushSection(stack, {
      entityId: 'climate.ac',
      section: 'more',
      titleKey: 'climate.more',
      focusReturnId: 'more',
    })
    expect(
      breadcrumbLabels(
        stack,
        (id) => (id === 'climate.ac' ? 'Salon AC' : id),
        (k) => k
      )
    ).toEqual(['Salon AC', 'climate.controls', 'climate.more'])
    const first = popView(stack)
    expect((first.popped as SectionView).section).toBe('more')
    expect((currentView(first.stack) as SectionView).section).toBe('detail')
    const second = popView(first.stack)
    expect(currentView(second.stack)).toEqual(GRID_VIEW)
  })

  it('stores per-section scroll and row for the session', () => {
    const stack = pushSection([GRID_VIEW], {
      entityId: 'climate.ac',
      section: 'more',
      titleKey: 'climate.more',
      focusReturnId: 'more',
      scrollTop: 120,
      selectedRow: 3,
    })
    const view = currentView(stack) as SectionView
    expect(view.scrollTop).toBe(120)
    expect(view.selectedRow).toBe(3)
  })
})
