// PARTLY DEPRECATED: <nuxy-banner>, <nuxy-error-state> scheduled for removal (see extensions/ui-default/src/deprecated.ts); <nuxy-circular-progress> is still in use.
export interface CircularProgressProps {
  value?: number
  size?: number
  strokeWidth?: number
  showLabel?: boolean
  className?: string
}
export interface ErrorStateProps {
  title?: string
  message: string
  onRetry?: () => void
  retryLabel?: string
  className?: string
}
export interface BannerProps {
  variant?: 'info' | 'warning' | 'error' | 'success'
  children: unknown
  onClose?: () => void
  className?: string
}
