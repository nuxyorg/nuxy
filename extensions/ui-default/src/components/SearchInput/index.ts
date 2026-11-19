// DEPRECATED: <nuxy-search-input> is unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface SearchInputProps extends Record<string, unknown> {
  value?: string
  onChange?: (value: string) => void
  onClear?: () => void
  className?: string
  placeholder?: string
  disabled?: boolean
  autoFocus?: boolean
}
