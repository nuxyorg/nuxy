export interface ChipBarItem {
  id: string
  label: string
}

export interface ChipBarProps {
  items: ChipBarItem[]
  value?: string
  mode?: 'select' | 'action'
  focusIndex?: number
  chromeActive?: boolean
}
