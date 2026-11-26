/**
 * Discrete 1D spring used by shell window geometry (and mirrored by Electron
 * `WindowSpringController`). Model per frame:
 *
 *   v = (v + (target − x) × stiffness) × damping
 *   x += v
 *
 * Prefer expressing springs as stiffness + dampingRatio via
 * `springFromDampingRatio` so overshoot/settle can be asserted in tests.
 */

export interface SpringParams {
  stiffness: number
  /** Velocity retention after each tick (0–1). Lower → more friction. */
  damping: number
}

export interface Spring1D {
  value: number
  velocity: number
  target: number
}

/**
 * Map stiffness + damping ratio onto the discrete model above.
 * ζ ≈ 1 is near-critical for typical stiffness at ~60 Hz rAF.
 */
export function springFromDampingRatio(stiffness: number, dampingRatio: number): SpringParams {
  const damping = Math.min(0.95, Math.max(0.05, 1 - Math.sqrt(stiffness) * dampingRatio))
  return { stiffness, damping }
}

/** Advance one frame; returns true while still moving. */
export function tickSpring(s: Spring1D, stiffness: number, damping: number): boolean {
  s.velocity = (s.velocity + (s.target - s.value) * stiffness) * damping
  s.value += s.velocity
  return Math.abs(s.target - s.value) >= 0.5 || Math.abs(s.velocity) >= 0.5
}

export interface SpringSimResult {
  settleFrames: number
  maxOvershootRatio: number
}

/** Pure simulation for unit tests (from rest, zero initial velocity). */
export function simulateSpring(
  params: SpringParams,
  from: number,
  to: number,
  maxFrames = 60
): SpringSimResult {
  const s: Spring1D = { value: from, velocity: 0, target: to }
  const travel = Math.abs(to - from) || 1
  let maxOvershoot = 0
  let settleFrames = -1
  for (let i = 0; i < maxFrames; i++) {
    const moving = tickSpring(s, params.stiffness, params.damping)
    const signed = to >= from ? s.value - to : to - s.value
    maxOvershoot = Math.max(maxOvershoot, Math.max(0, signed))
    if (!moving) {
      settleFrames = i + 1
      break
    }
  }
  return {
    settleFrames: settleFrames < 0 ? maxFrames : settleFrames,
    maxOvershootRatio: maxOvershoot / travel,
  }
}

/** Tuned for ≤~2% overshoot and ~200–250 ms settle at 60 fps. */
export const GEOMETRY_STIFFNESS = 0.32
export const GEOMETRY_DAMPING_RATIO = 1
export const GEOMETRY_SPRING: SpringParams = springFromDampingRatio(
  GEOMETRY_STIFFNESS,
  GEOMETRY_DAMPING_RATIO
)
