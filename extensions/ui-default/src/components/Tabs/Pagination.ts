// DEPRECATED: <nuxy-tabs>, <nuxy-pagination>, <nuxy-stepper> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface PaginationProps {
  total: number
  current: number
  pageSize?: number
  onChange: (page: number) => void
  siblings?: number
  className?: string
}
