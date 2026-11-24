export interface ProgressBarProps {
  value?: number
  max?: number
  size?: 'sm' | 'md' | 'lg'
  label?: string
  showValue?: boolean
  /** Skip the width transition (list selection / reused bars). */
  instant?: boolean
  /** JSON `[{ value, max }]`: one section per part (e.g. a merged download's streams). */
  /** JSON `[{ value, max, color? }]`, see nuxy-progress-bar. */
  segments?: string
  className?: string
}
