// DEPRECATED: <nuxy-tabs>, <nuxy-pagination>, <nuxy-stepper> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface TabItem {
  id: string
  label: unknown
  content: unknown
  disabled?: boolean
}
export interface TabsProps {
  items: TabItem[]
  activeId?: string
  defaultActiveId?: string
  onChange?: (id: string) => void
  className?: string
}
