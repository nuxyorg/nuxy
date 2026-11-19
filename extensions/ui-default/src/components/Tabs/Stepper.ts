// DEPRECATED: <nuxy-tabs>, <nuxy-pagination>, <nuxy-stepper> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export interface StepItem {
  title: string
  description?: string
}
export interface StepperProps {
  steps: StepItem[]
  current: number
  className?: string
}
