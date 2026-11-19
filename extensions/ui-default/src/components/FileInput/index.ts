// DEPRECATED: <nuxy-file-input> is unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface FileInputProps {
  onChange?: (files: File[]) => void
  onRemove?: (index: number) => void
  value?: File[]
  multiple?: boolean
  accept?: string
  disabled?: boolean
  label?: string
  hint?: string
  className?: string
  id?: string
}
