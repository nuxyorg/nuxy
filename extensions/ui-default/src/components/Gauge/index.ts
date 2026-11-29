export interface GaugeProps {
  value?: number
  min?: number
  max?: number
  secondary?: number | null
  size?: number
  strokeWidth?: number
  color?: string
  label?: string
  children?: unknown
}

export {
  GAUGE_START_DEG,
  GAUGE_SWEEP_DEG,
  GAUGE_SVG_ROTATE_DEG,
  gaugeProgress,
  gaugeAngleDeg,
  gaugePoint,
  gaugeArcLength,
  gaugeTrackDash,
  gaugeFillDash,
  gaugeFillPath,
} from './gauge-geometry'
