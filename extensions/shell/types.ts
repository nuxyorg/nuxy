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

/**
 * One omnibar breadcrumb step: a tool's name and its manifest icon, if any, or
 * (`screen`) an inner screen of the active tool from its Escape action's `breadcrumb`.
 */
export interface ToolPathSegment {
  name: string
  icon?: string
  screen?: boolean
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
  /** UI motion preference: full | reduced | off. */
  animations?: 'full' | 'reduced' | 'off'
  /** Fade UI out when it closes (default off: it disappears at once). */
  exitAnimations?: boolean
}

export interface ListItem {
  id: string
  title: string
  /** Short form of `title` for the compact status-bar glance (e.g. `21°`). */
  glanceShort?: string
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
   * `'attach'` is the "Use as attachment" row offered for a typed image path;
   * `'category'` is a home drill-in row (Enter/→ opens that category).
   */
  kind?: 'tool' | 'attach' | 'category'
  /** Home section a tool/category row belongs to (pinned rows can be reordered). */
  homeSection?: 'pinned' | 'recent' | 'categories' | 'category'
  /** Category id for `kind: 'category'` rows and tools inside a drilled-in category. */
  category?: ExtensionCategory
  /** Tool count shown on a category row. */
  count?: number
  /** Tool is hidden from home (only listed when "Show hidden tools" is on). */
  hiddenFromHome?: boolean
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
  /** Tool row attention dot (e.g. Home Assistant unacked problems). */
  attention?: boolean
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

/** The omnibar's text field: a one-row textarea so long queries wrap. */
export type OmniInputElement = HTMLTextAreaElement
