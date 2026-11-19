// DEPRECATED: <nuxy-modal>, <nuxy-alert-dialog> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface ModalProps {
  isOpen: boolean
  onClose: () => void
  title?: unknown
  children: unknown
  footer?: unknown
  size?: 'sm' | 'md' | 'lg'
  className?: string
}
