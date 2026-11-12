// Pure "click elsewhere" helpers (no gi:// imports) so they can be unit-tested with vitest.

/** Point inside a half-open `{ x, y, width, height }` rect. */
export function isInsideRect(x, y, r) {
  return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
}

/** True when none of the rects (island windows, the panel dot) contains the point. */
export function isOutsideAll(x, y, rects) {
  return !rects.some((r) => isInsideRect(x, y, r))
}

/**
 * Turns polled pointer modifier masks into presses: returns a function that,
 * given the current mask, is true when a button in `buttonMask` went down since
 * the last call. `initialMods` is the state when watching starts, so a button
 * already held then is not a press.
 */
export function createPressDetector(buttonMask, initialMods) {
  let prev = initialMods & buttonMask
  return (mods) => {
    const now = mods & buttonMask
    const wentDown = (now & ~prev) !== 0
    prev = now
    return wentDown
  }
}
