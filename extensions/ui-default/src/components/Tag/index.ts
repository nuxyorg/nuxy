export interface TagProps {
  children: unknown
  onRemove?: () => void
  variant?: 'default' | 'accent' | 'blue' | 'green' | 'orange' | 'red'
  className?: string
}
