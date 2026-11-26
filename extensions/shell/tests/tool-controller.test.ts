import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Tool, Orchestrator } from '../types.ts'
import { makeHost } from './helpers.ts'

function makeTool(
  id: string,
  name: string,
  placeholder?: string,
  omniBarPosition?: 'top' | 'bottom'
): Tool {
  return {
    id,
    manifest: {
      id,
      name,
      version: '1',
      type: 'tool',
      placeholder,
      behavior: omniBarPosition ? { omniBarPosition } : undefined,
    } as Tool['manifest'],
  } as Tool
}

function makeOrchestrator(id: string): Orchestrator {
  return { id, manifest: { id, name: id, version: '1', type: 'orchestrator' } } as Orchestrator
}

describe('ToolController', () => {
  let ToolController: typeof import('../controllers/tool-controller.ts').ToolController

  beforeEach(async () => {
    vi.resetModules()
    ;({ ToolController } = await import('../controllers/tool-controller.ts'))
  })

  it('registers itself with the host', () => {
    const host = makeHost()
    new ToolController(host)
    expect(host.addController).toHaveBeenCalledWith(expect.any(Object))
  })

  it('initializes with empty tools and no active tool', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    expect(ctrl.activeTool).toBeNull()
    expect(ctrl.tools).toEqual([])
    expect(ctrl.orchestrators).toEqual([])
    expect(ctrl.recentToolIds).toEqual([])
  })

  it('setTools updates tools and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    const tools = [makeTool('calc', 'Calculator')]
    ctrl.setTools(tools)
    expect(ctrl.tools).toEqual(tools)
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('setOrchestrators updates orchestrators and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    const orch = [makeOrchestrator('router')]
    ctrl.setOrchestrators(orch)
    expect(ctrl.orchestrators).toEqual(orch)
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('setRecentToolIds updates recentToolIds and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setRecentToolIds(['calc', 'search'])
    expect(ctrl.recentToolIds).toEqual(['calc', 'search'])
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('setActiveTool sets activeTool and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setActiveTool('calc')
    expect(ctrl.activeTool).toBe('calc')
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('setActiveTool is a no-op if the same tool is already active', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setActiveTool('calc')
    host.requestUpdate.mockClear()
    ctrl.setActiveTool('calc')
    expect(host.requestUpdate).not.toHaveBeenCalled()
  })

  it('setActiveTool fires onToolChange callback', () => {
    const host = makeHost()
    const onToolChange = vi.fn()
    const ctrl = new ToolController(host, { onToolChange })
    ctrl.setActiveTool('calc')
    expect(onToolChange).toHaveBeenCalledWith('calc')
  })

  it('setActiveTool to null fires onToolChange with null', () => {
    const host = makeHost()
    const onToolChange = vi.fn()
    const ctrl = new ToolController(host, { onToolChange })
    ctrl.setActiveTool('calc')
    onToolChange.mockClear()
    ctrl.setActiveTool(null)
    expect(onToolChange).toHaveBeenCalledWith(null)
  })

  it('activeToolName returns null when no active tool', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    expect(ctrl.activeToolName).toBeNull()
  })

  it('activeToolName returns the manifest name of the active tool', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setTools([makeTool('calc', 'Calculator')])
    ctrl.setActiveTool('calc')
    expect(ctrl.activeToolName).toBe('Calculator')
  })

  it('activeToolName falls back to the tool id when not in tools list', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setActiveTool('unknown-tool')
    expect(ctrl.activeToolName).toBe('unknown-tool')
  })

  it('activeToolPlaceholder returns null when no active tool', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    expect(ctrl.activeToolPlaceholder).toBeNull()
  })

  it('activeToolPlaceholder returns placeholder from manifest', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setTools([makeTool('calc', 'Calculator', 'Type an expression…')])
    ctrl.setActiveTool('calc')
    expect(ctrl.activeToolPlaceholder).toBe('Type an expression…')
  })

  it('activeToolPlaceholder returns null when manifest has no placeholder', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setTools([makeTool('calc', 'Calculator')])
    ctrl.setActiveTool('calc')
    expect(ctrl.activeToolPlaceholder).toBeNull()
  })

  it('activeToolOmniBarPosition returns "top" when no active tool', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    expect(ctrl.activeToolOmniBarPosition).toBe('top')
  })

  it('activeToolOmniBarPosition returns "top" when manifest declares no behavior', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setTools([makeTool('calc', 'Calculator')])
    ctrl.setActiveTool('calc')
    expect(ctrl.activeToolOmniBarPosition).toBe('top')
  })

  it('activeToolOmniBarPosition returns "bottom" when manifest declares it', () => {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setTools([makeTool('ollama', 'Ollama', undefined, 'bottom')])
    ctrl.setActiveTool('ollama')
    expect(ctrl.activeToolOmniBarPosition).toBe('bottom')
  })
})

describe('ToolController activeToolWindowSize', () => {
  it('returns the manifest windowSize of the active tool, or null', async () => {
    const { ToolController } = await import('../controllers/tool-controller.ts')
    const host = { addController: () => {}, requestUpdate: () => {} } as any
    const ctrl = new ToolController(host)
    ctrl.setTools([
      {
        id: 'a',
        manifest: {
          id: 'a',
          name: 'A',
          version: '1',
          type: 'tool',
          behavior: { windowSize: { width: 'auto', height: 'auto' } },
        },
      },
      { id: 'b', manifest: { id: 'b', name: 'B', version: '1', type: 'tool' } },
    ] as any)
    expect(ctrl.activeToolWindowSize).toBeNull()
    ctrl.setActiveTool('a')
    expect(ctrl.activeToolWindowSize).toEqual({ width: 'auto', height: 'auto' })
    ctrl.setActiveTool('b')
    expect(ctrl.activeToolWindowSize).toBeNull()
  })
})

describe('ToolController nested tools (a tool opening another tool)', () => {
  let ToolController: typeof import('../controllers/tool-controller.ts').ToolController

  beforeEach(async () => {
    vi.resetModules()
    ;({ ToolController } = await import('../controllers/tool-controller.ts'))
  })

  function setup() {
    const host = makeHost()
    const ctrl = new ToolController(host)
    ctrl.setTools([
      makeTool('beaver', 'Beaver'),
      makeTool('dm', 'Download Manager'),
      makeTool('calc', 'Calculator'),
    ])
    return ctrl
  }

  it('toolPath is empty with no active tool and the name alone for a top-level tool', () => {
    const ctrl = setup()
    expect(ctrl.toolPath).toEqual([])
    ctrl.setActiveTool('beaver')
    expect(ctrl.toolPath).toEqual([{ name: 'Beaver' }])
    expect(ctrl.parentTool).toBeNull()
  })

  it('pushTool keeps the opener as the parent', () => {
    const ctrl = setup()
    ctrl.setActiveTool('beaver')
    ctrl.pushTool('dm', 'downloads')
    expect(ctrl.activeTool).toBe('dm')
    expect(ctrl.toolPath).toEqual([{ name: 'Beaver' }, { name: 'Download Manager' }])
    expect(ctrl.parentTool).toEqual({ id: 'beaver', query: 'downloads' })
  })

  it('pushTool without an active tool behaves like setActiveTool', () => {
    const ctrl = setup()
    ctrl.pushTool('dm', 'x')
    expect(ctrl.toolPath).toEqual([{ name: 'Download Manager' }])
    expect(ctrl.parentTool).toBeNull()
  })

  it('pushTool of a tool already on the path goes back to it instead of looping', () => {
    const ctrl = setup()
    ctrl.setActiveTool('beaver')
    ctrl.pushTool('dm', '')
    ctrl.pushTool('beaver', '')
    expect(ctrl.activeTool).toBe('beaver')
    expect(ctrl.toolPath).toEqual([{ name: 'Beaver' }])
  })

  it('pushTool of the active tool is a no-op', () => {
    const ctrl = setup()
    ctrl.setActiveTool('beaver')
    ctrl.pushTool('beaver', 'q')
    expect(ctrl.toolPath).toEqual([{ name: 'Beaver' }])
    expect(ctrl.parentTool).toBeNull()
  })

  it('popTool returns to the parent and keeps the rest of the path', () => {
    const ctrl = setup()
    ctrl.setActiveTool('beaver')
    ctrl.pushTool('dm', 'a')
    ctrl.pushTool('calc', 'b')
    expect(ctrl.popTool()).toEqual({ id: 'dm', query: 'b' })
    expect(ctrl.activeTool).toBe('dm')
    expect(ctrl.toolPath).toEqual([{ name: 'Beaver' }, { name: 'Download Manager' }])
    expect(ctrl.popTool()).toEqual({ id: 'beaver', query: 'a' })
    expect(ctrl.toolPath).toEqual([{ name: 'Beaver' }])
    expect(ctrl.popTool()).toBeNull()
    expect(ctrl.activeTool).toBe('beaver')
  })

  it('toolPath carries each tool manifest icon', () => {
    const ctrl = new ToolController(makeHost())
    ctrl.setTools([
      {
        ...makeTool('nyaa', 'Nyaa'),
        manifest: { ...makeTool('nyaa', 'Nyaa').manifest, icon: 'archive' },
      },
      makeTool('qbt', 'qBittorrent'),
    ] as Tool[])
    ctrl.setActiveTool('nyaa')
    ctrl.pushTool('qbt', '')
    expect(ctrl.toolPath).toEqual([{ name: 'Nyaa', icon: 'archive' }, { name: 'qBittorrent' }])
  })

  it('setActiveTool drops the parents', () => {
    const ctrl = setup()
    ctrl.setActiveTool('beaver')
    ctrl.pushTool('dm', '')
    ctrl.setActiveTool('calc')
    expect(ctrl.toolPath).toEqual([{ name: 'Calculator' }])
    ctrl.pushTool('dm', '')
    ctrl.setActiveTool(null)
    expect(ctrl.toolPath).toEqual([])
    expect(ctrl.parentTool).toBeNull()
  })
})
