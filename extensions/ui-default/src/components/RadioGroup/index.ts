// DEPRECATED: <nuxy-radio-group> is unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface RadioOption {
  value: string
  label: string
  disabled?: boolean
}
export interface RadioGroupProps {
  options: RadioOption[]
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  orientation?: 'vertical' | 'horizontal'
  name?: string
  disabled?: boolean
  className?: string
}
