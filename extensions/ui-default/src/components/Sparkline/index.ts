export interface SparklineProps {
  /** Numbers, oldest first; only the last `points` are drawn. `null` breaks the line. */
  values?: (number | null)[]
  min?: number
  max?: number
  /** History length, default 60. */
  points?: number
  /** Theme token name, e.g. `--syntax-green`. */
  color?: string
  fill?: boolean
  label?: string
}
