// DEPRECATED: <nuxy-tooltip> is unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right'
export interface TooltipProps {
  content: unknown
  children: unknown
  placement?: TooltipPlacement
  className?: string
}
