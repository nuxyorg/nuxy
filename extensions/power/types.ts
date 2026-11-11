import type { PowerAction } from './utils/commands.ts'

export type { PowerAction } from './utils/commands.ts'

export interface PowerActionPayload {
  action: PowerAction
}

export interface EvalPayload {
  text?: string
}

export interface PowerEvalItem {
  id: string
  title: string
  subtitle: string
  icon: string
  execute: { channel: 'power:run' | 'power:confirm'; payload: PowerActionPayload }
  confidence: number
}

export interface PowerOpenToolResult {
  toolId: string
  query: string
}
