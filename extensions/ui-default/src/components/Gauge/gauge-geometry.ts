/** Speedometer arc: bottom-left → top → bottom-right (gap at the bottom). */
export const GAUGE_START_DEG = 225
export const GAUGE_SWEEP_DEG = 270

/** SVG circle strokes start at 3 o'clock and go clockwise; rotate so the dash begins at bottom-left. */
export const GAUGE_SVG_ROTATE_DEG = 135

export function clamp01(t: number): number {
  if (!Number.isFinite(t)) return 0
  return Math.min(1, Math.max(0, t))
}

/** Maps value into 0…1 across [min, max]. */
export function gaugeProgress(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) return 0
  if (max <= min) return 0
  return clamp01((value - min) / (max - min))
}

/** Math angle (deg, 0=east, CCW) for a progress along the speedometer arc. */
export function gaugeAngleDeg(progress: number): number {
  return GAUGE_START_DEG - clamp01(progress) * GAUGE_SWEEP_DEG
}

/**
 * SVG point on the arc. Uses math angles with y flipped for SVG
 * (`y` grows downward).
 */
export function gaugePoint(
  cx: number,
  cy: number,
  radius: number,
  progress: number
): { x: number; y: number } {
  const rad = (gaugeAngleDeg(progress) * Math.PI) / 180
  return {
    x: cx + radius * Math.cos(rad),
    y: cy - radius * Math.sin(rad),
  }
}

export function gaugeCircumference(radius: number): number {
  return 2 * Math.PI * Math.max(0, radius)
}

/** Visible arc length for the 270° speedometer track. */
export function gaugeArcLength(radius: number): number {
  return gaugeCircumference(radius) * (GAUGE_SWEEP_DEG / 360)
}

/** stroke-dasharray for the full track (arc + bottom gap). */
export function gaugeTrackDash(radius: number): { dash: number; gap: number } {
  const circ = gaugeCircumference(radius)
  const dash = gaugeArcLength(radius)
  return { dash, gap: Math.max(0, circ - dash) }
}

/** stroke-dasharray for a filled portion of the track. */
export function gaugeFillDash(radius: number, progress: number): { dash: number; gap: number } {
  const circ = gaugeCircumference(radius)
  const dash = gaugeArcLength(radius) * clamp01(progress)
  return { dash, gap: Math.max(0, circ - dash) }
}
