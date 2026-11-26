import type {
  QueryAttachmentKind,
  ReactiveController,
  ReactiveControllerHost,
  ToolWindowSize,
} from '@nuxyorg/core'
import type { Tool, Orchestrator, ToolPathSegment, UsageStats } from '../types.ts'

export interface ToolControllerOptions {
  onToolChange?: (toolId: string | null) => void
}

/** A tool that opened the active one (`core.shell.openTool`), with the query it had. */
export interface ParentTool {
  id: string
  query: string
}

export class ToolController implements ReactiveController {
  private _activeTool: string | null = null
  /** Tools that led to the active one, outermost first. Empty for a top-level tool. */
  private _parents: ParentTool[] = []
  private _tools: Tool[] = []
  private _orchestrators: Orchestrator[] = []
  private _recentToolIds: string[] = []
  private _usageStats: UsageStats = {}

  get activeTool(): string | null {
    return this._activeTool
  }
  get tools(): Tool[] {
    return this._tools
  }
  get orchestrators(): Orchestrator[] {
    return this._orchestrators
  }
  get recentToolIds(): string[] {
    return this._recentToolIds
  }
  get usageStats(): UsageStats {
    return this._usageStats
  }

  constructor(
    private readonly host: ReactiveControllerHost,
    private readonly options: ToolControllerOptions = {}
  ) {
    host.addController(this)
  }

  hostConnected(): void {}

  setTools(tools: Tool[]): void {
    this._tools = tools
    this.host.requestUpdate()
  }

  setOrchestrators(orchestrators: Orchestrator[]): void {
    this._orchestrators = orchestrators
    this.host.requestUpdate()
  }

  setRecentToolIds(ids: string[]): void {
    this._recentToolIds = ids
    this.host.requestUpdate()
  }

  setUsageStats(stats: UsageStats): void {
    this._usageStats = stats
    this.host.requestUpdate()
  }

  /** Opens a tool at the top level: any parent tools are dropped. */
  setActiveTool(toolId: string | null): void {
    if (this._parents.length > 0) {
      this._parents = []
      this.host.requestUpdate()
    }
    this._switchTo(toolId)
  }

  /**
   * Opens `toolId` on top of the active tool, which becomes its parent (with
   * `parentQuery`, restored on the way back). A tool already on the path is
   * returned to instead of being opened twice.
   */
  pushTool(toolId: string, parentQuery: string): void {
    if (!this._activeTool) {
      this.setActiveTool(toolId)
      return
    }
    if (this._activeTool === toolId) return
    const onPath = this._parents.findIndex((p) => p.id === toolId)
    if (onPath >= 0) {
      this._parents = this._parents.slice(0, onPath)
    } else {
      this._parents = [...this._parents, { id: this._activeTool, query: parentQuery }]
    }
    this.host.requestUpdate()
    this._switchTo(toolId)
  }

  /** Back to the tool that opened the active one; null (and no change) at the top level. */
  popTool(): ParentTool | null {
    const parent = this._parents.at(-1)
    if (!parent) return null
    this._parents = this._parents.slice(0, -1)
    this.host.requestUpdate()
    this._switchTo(parent.id)
    return parent
  }

  /** The tool that opened the active one, or null at the top level. */
  get parentTool(): ParentTool | null {
    return this._parents.at(-1) ?? null
  }

  private _switchTo(toolId: string | null): void {
    if (this._activeTool === toolId) return
    this._activeTool = toolId
    this.host.requestUpdate()
    this.options.onToolChange?.(toolId)
  }

  private _toolName(id: string): string {
    return this._tools.find((t) => t.id === id)?.manifest.name ?? id
  }

  get activeToolName(): string | null {
    return this._activeTool ? this._toolName(this._activeTool) : null
  }

  private _pathSegment(id: string): ToolPathSegment {
    const icon = this._tools.find((t) => t.id === id)?.manifest.icon
    return icon ? { name: this._toolName(id), icon } : { name: this._toolName(id) }
  }

  /** Outermost parent to the active tool (name + icon), for the omnibar breadcrumb. */
  get toolPath(): ToolPathSegment[] {
    if (!this._activeTool) return []
    return [
      ...this._parents.map((p) => this._pathSegment(p.id)),
      this._pathSegment(this._activeTool),
    ]
  }

  get activeToolPlaceholder(): string | null {
    if (!this._activeTool) return null
    const tool = this._tools.find((t) => t.id === this._activeTool)
    return (tool?.manifest as { placeholder?: string } | undefined)?.placeholder ?? null
  }

  get activeToolOmniBarPosition(): 'top' | 'bottom' {
    if (!this._activeTool) return 'top'
    const tool = this._tools.find((t) => t.id === this._activeTool)
    return tool?.manifest.behavior?.omniBarPosition ?? 'top'
  }

  /** True when the active tool's manifest `providerAccepts` lists `kind` (e.g. Ollama: 'image'). */
  activeToolAccepts(kind: QueryAttachmentKind): boolean {
    if (!this._activeTool) return false
    const tool = this._tools.find((t) => t.id === this._activeTool)
    const accepts = tool?.manifest.providerAccepts
    return Array.isArray(accepts) && accepts.includes(kind)
  }

  /** `behavior.windowSize` of the active tool, or null for the default layout. */
  get activeToolWindowSize(): ToolWindowSize | null {
    if (!this._activeTool) return null
    const tool = this._tools.find((t) => t.id === this._activeTool)
    return tool?.manifest.behavior?.windowSize ?? null
  }
}
