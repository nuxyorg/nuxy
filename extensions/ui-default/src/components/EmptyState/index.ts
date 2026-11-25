export interface EmptyStateProps extends Record<string, unknown> {
  title?: unknown
  message?: unknown
  hint?: unknown
  error?: unknown
  page?: boolean
  /** Top-align instead of vertically centering (list / side-panel empties). */
  start?: boolean
}
