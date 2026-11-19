// DEPRECATED: <nuxy-pin-input> is unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface PinInputProps {
  length?: number
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  onComplete?: (value: string) => void
  disabled?: boolean
  error?: boolean
  mask?: boolean
  className?: string
}
