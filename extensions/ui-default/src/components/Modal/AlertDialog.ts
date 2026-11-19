// DEPRECATED: <nuxy-modal>, <nuxy-alert-dialog> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface AlertDialogProps {
  isOpen: boolean
  onClose: () => void
  title: unknown
  children: unknown
  confirmLabel?: string
  cancelLabel?: string
  onConfirm?: () => void
  variant?: 'default' | 'destructive'
  className?: string
}
