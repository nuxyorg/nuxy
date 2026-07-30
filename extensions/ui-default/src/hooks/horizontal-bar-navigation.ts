import type { ShellAction } from '@nuxyorg/core'
import { pairedKeyAction } from './paired-key-action.ts'

export interface HorizontalBarNavigationOptions {
  id?: string
  label?: string
  getActiveIndex: () => number
  setActiveIndex: (index: number | ((prev: number) => number)) => void
  getItemCount: () => number
  activeOn?: () => boolean
  allowRepeat?: boolean
  hint?: string | string[]
  section?: string
  showInMenu?: boolean
}

/** Shell actions for single-row horizontal chip/breadcrumb navigation. */
export function createHorizontalBarKeyActions(
  options: HorizontalBarNavigationOptions
): ShellAction[] {
  const { getActiveIndex, setActiveIndex, getItemCount, activeOn, allowRepeat = true } = options

  return [
    pairedKeyAction({
      id: options.id ?? 'horizontal-bar-navigate',
      label: options.label ?? 'Navigate',
      axis: 'horizontal',
      hint: options.hint,
      allowRepeat,
      activeOn,
      section: options.section,
      showInMenu: options.showInMenu,
      negative: () => {
        const count = getItemCount()
        if (count === 0) return
        setActiveIndex((prev) => {
          if (prev < 0) return count - 1
          return prev <= 0 ? 0 : prev - 1
        })
      },
      positive: () => {
        const count = getItemCount()
        if (count === 0) return
        setActiveIndex((prev) => {
          if (prev < 0) return 0
          return Math.min(prev + 1, count - 1)
        })
      },
    }),
  ]
}
