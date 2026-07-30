import { describe, it, expect } from 'vitest'
import type { ShellAction } from '@nuxyorg/core'
import { createHorizontalBarKeyActions } from './horizontal-bar-navigation.ts'

function fire(actions: ShellAction[], key: string): void {
  const flat = actions.flatMap((a) => (a.children ? a.children : [a]))
  flat.find((a) => a.key === key)?.handler?.()
}

describe('createHorizontalBarKeyActions', () => {
  it('moves focus left and right within bounds', () => {
    let index = -1
    const actions = createHorizontalBarKeyActions({
      getActiveIndex: () => index,
      setActiveIndex: (v) => {
        index = typeof v === 'function' ? v(index) : v
      },
      getItemCount: () => 3,
    })

    fire(actions, 'ArrowRight')
    expect(index).toBe(0)

    fire(actions, 'ArrowRight')
    expect(index).toBe(1)

    fire(actions, 'ArrowLeft')
    expect(index).toBe(0)
  })
})
