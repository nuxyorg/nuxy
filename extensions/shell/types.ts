import type { ExtensionCategory } from '@nuxyorg/core'
import type { ExtensionManifest } from '@nuxyorg/extension-sdk'
import type { HoldMsPreset } from './hold-ms.ts'

export interface Tool {
  id: string
  manifest: ExtensionManifest & {
    name: string
    icon?: string
  }
}

export interface Provider {
  id: string
  manifest: ExtensionManifest & {
    name: string
    providerType?: 'list' | 'result' | 'compare'
    providerGroup?: string
    providerGroupLabel?: string
  }
}

export interface Orchestrator {
  id: string
  manifest: ExtensionManifest & {
    name: string
  }
}

export interface ShellConfig {
  windowWidth?: number
  windowMaxHeight?: number
  windowPosition?: string
  opacity?: number
  theme?: string
  zoom?: string
  font?: string
  fontWeight?: string
  kbdScheme?: string
  holdMs?: HoldMsPreset
}

export interface ListItem {
  id: string
  title: string
  subtitle?: string
  icon?: string
  isTool?: boolean
  /** Result/compare provider card shown in the top results zone. */
  isProviderCard?: boolean
  value?: string
  execute?: {
    channel: string
    payload?: unknown
  }
  /**
   * How sure the provider is that this item is what the user wants for the query (0–1).
   * Items within a section are ordered by it, highest first. Missing → 0.5 (neutral).
   */
  confidence?: number
  /**
   * Row kind. Plain tool rows and provider items leave it unset or `'tool'`;
   * `'attach'` is the "Use as attachment" row offered for a typed image path.
   */
  kind?: 'tool' | 'category' | 'glance' | 'attach'
  /** Home section a tool row belongs to (pinned rows can be reordered). */
  homeSection?: 'pinned' | 'recent' | 'category'
  /** Category of a category header or of a tool row inside an expanded category. */
  category?: ExtensionCategory
  /** Category header: whether the accordion is open. */
  expanded?: boolean
  /** Category header: number of tools in the category. */
  count?: number
  /** Tool row rendered indented under an expanded category header. */
  indent?: boolean
  /** Tool is hidden from home (only listed when "Show hidden tools" is on). */
  hiddenFromHome?: boolean
  /** Glance row: one segment per glance provider. */
  segments?: ListItem[]
  /**
   * Id of the provider that produced this item. Stamped by the shell on every
   * provider eval item; `execute` is routed to it (falls back to `id`).
   */
  providerId?: string
  /**
   * Presentation override for a provider item: `'card'` renders it as a result
   * card in the top zone, `'row'` as a list row — regardless of the provider's
   * manifest `providerType`. Lets one provider mix a card with action rows.
   */
  display?: 'card' | 'row'
  /** Shift+Enter target tool id (defaults to `providerId`). */
  openTool?: string
  /** Omnibar query for the Shift+Enter "open in tool" action. */
  toolQuery?: string
}

export interface ProviderState {
  loading: boolean
  items: ListItem[]
  type: 'list' | 'result' | 'compare'
  name: string
}

export interface HoldProgress {
  ms: number
  hint: string | string[]
}

export type { ShellAction } from '@nuxyorg/core'

export interface Position {
  x: number
  y: number
}

export interface Size {
  width: number | null
  height: number | null
}

export interface UsageEntry {
  count: number
  queries: string[]
}

export type UsageStats = Record<string, UsageEntry>
