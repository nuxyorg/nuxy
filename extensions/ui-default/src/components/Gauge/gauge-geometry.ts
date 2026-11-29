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

/**
 * SVG path for the filled arc (bottom-left → progress). Prefer this over a dashed
 * circle so the stroke cannot vanish when dasharray/transform compositing fails.
 */
export function gaugeFillPath(cx: number, cy: number, radius: number, progress: number): string {
  const p = clamp01(progress)
  if (p <= 0 || radius <= 0) return ''
  const start = gaugePoint(cx, cy, radius, 0)
  if (p >= 1) {
    // Full speedometer sweep as two arcs (SVG large-arc maxes at 180° per flag quirks).
    const mid = gaugePoint(cx, cy, radius, 0.5)
    const end = gaugePoint(cx, cy, radius, 1)
    return `M ${start.x} ${start.y} A ${radius} ${radius} 0 0 1 ${mid.x} ${mid.y} A ${radius} ${radius} 0 0 1 ${end.x} ${end.y}`
  }
  const end = gaugePoint(cx, cy, radius, p)
  const sweep = GAUGE_SWEEP_DEG * p
  const large = sweep > 180 ? 1 : 0
  // sweep-flag 1 = clockwise (matches the speedometer direction in SVG).
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${large} 1 ${end.x} ${end.y}`
}

/** easeOutCubic — matches the feel of `--motion-ease-out`. */
function easeOut(t: number): number {
  const u = 1 - clamp01(t)
  return 1 - u * u * u
}

/**
 * Animates a progress value along the arc. The thumb and the fill are both drawn from
 * the same animated progress each frame, so the thumb stays on the arc (CSS transitions
 * on `cx`/`cy` move it along the chord) and the fill never drifts from it. Retargeting
 * mid-flight starts from the value currently shown, so held arrow keys glide.
 */
export class ProgressTween {
  private from = 0
  private to = 0
  private start = 0
  private duration = 0
  private started = false

  retarget(target: number, now: number, durationMs: number): void {
    const t = clamp01(target)
    if (!this.started || durationMs <= 0) {
      this.started = true
      this.from = t
      this.to = t
      this.start = now
      this.duration = 0
      return
    }
    if (t === this.to) return
    this.from = this.valueAt(now)
    this.to = t
    this.start = now
    this.duration = durationMs
  }

  valueAt(now: number): number {
    if (this.duration <= 0) return this.to
    const k = (now - this.start) / this.duration
    if (k >= 1) return this.to
    return this.from + (this.to - this.from) * easeOut(Math.max(0, k))
  }

  done(now: number): boolean {
    return this.duration <= 0 || now - this.start >= this.duration
  }
}
