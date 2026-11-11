import { describe, it, expect } from 'vitest'
import { MIN_AUTO_WIDTH, MIN_AUTO_HEIGHT, resolveToolWindowSize } from '../utils/auto-size.ts'

const settings = { windowWidth: 800, windowMaxHeight: 600 }

describe('resolveToolWindowSize', () => {
  it('returns null when the tool declares no windowSize', () => {
    expect(resolveToolWindowSize(undefined, { width: 300, height: 200 }, settings)).toBeNull()
  })

  it('uses the measured natural size for auto dimensions', () => {
    expect(
      resolveToolWindowSize(
        { width: 'auto', height: 'auto' },
        { width: 512.4, height: 301.6 },
        settings
      )
    ).toEqual({ width: 513, height: 302 })
  })

  it('clamps auto sizes between the minimum and the configured window size', () => {
    expect(
      resolveToolWindowSize({ width: 'auto', height: 'auto' }, { width: 50, height: 10 }, settings)
    ).toEqual({ width: MIN_AUTO_WIDTH, height: MIN_AUTO_HEIGHT })
    expect(
      resolveToolWindowSize(
        { width: 'auto', height: 'auto' },
        { width: 5000, height: 5000 },
        settings
      )
    ).toEqual({ width: 800, height: 600 })
  })

  it('accepts fixed pixel sizes, still capped by the window settings', () => {
    expect(
      resolveToolWindowSize({ width: 400, height: 900 }, { width: 0, height: 0 }, settings)
    ).toEqual({ width: 400, height: 600 })
  })

  it('leaves an unspecified dimension to the default layout', () => {
    expect(
      resolveToolWindowSize({ height: 'auto' }, { width: 300, height: 250 }, settings)
    ).toEqual({ width: null, height: 250 })
  })
})
