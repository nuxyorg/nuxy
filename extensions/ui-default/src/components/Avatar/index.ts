// DEPRECATED: <nuxy-avatar>, <nuxy-avatar-group> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
export type AvatarStatus = 'online' | 'busy' | 'away' | 'offline'
export interface AvatarProps {
  src?: string
  name?: string
  size?: AvatarSize
  variant?: 'circle' | 'square'
  status?: AvatarStatus
  className?: string
}
export interface AvatarGroupProps {
  children: unknown
  max?: number
  size?: AvatarSize
  className?: string
}
