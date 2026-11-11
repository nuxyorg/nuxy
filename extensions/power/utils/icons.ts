import type { PowerAction } from './commands.ts'

export const POWER_ICONS: Record<PowerAction, string> = {
  suspend: 'moon',
  logout: 'log-out',
  restart: 'refresh',
  shutdown: 'power',
}
