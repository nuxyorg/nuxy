// DEPRECATED: <nuxy-dropdown-menu>, <nuxy-dropdown-item>, <nuxy-dropdown-header>, <nuxy-dropdown-divider> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface DropdownItemProps {
  onClick?: (e: MouseEvent) => void
  disabled?: boolean
  variant?: 'default' | 'danger'
  children: unknown
  className?: string
}
export interface DropdownHeaderProps {
  children: unknown
}
export interface DropdownMenuProps {
  trigger: HTMLElement
  children: unknown
  align?: 'left' | 'right'
  className?: string
}
