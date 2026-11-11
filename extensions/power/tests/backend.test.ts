import { describe, it, expect, beforeEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import manifest from '../manifest.json'

describe('power backend', () => {
  let core: any
  let handlers: Record<string, (payload?: any, ctx?: any) => Promise<any>>
  let publicChannels: Set<string>

  beforeEach(() => {
    ;({ core, handlers, publicChannels } = createMockCore())
    core.i18n.t = (key: string) => key
    core.shell.exec.mockResolvedValue({ stdout: '', stderr: '', code: 0 })
    register(core)
  })

  it('registers as a tool and as an omnibar provider', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'power' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'power' })
  })

  it('exposes exactly the manifest public channels', () => {
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
  })

  it('eval returns nothing for unrelated text', async () => {
    expect(await handlers.eval({ text: 'firefox' })).toEqual({ items: [] })
  })

  it('eval returns an immediate execute item for suspend', async () => {
    const res = await handlers.eval({ text: 'sleep' })
    expect(res.items).toEqual([
      expect.objectContaining({
        id: 'com.nuxy.power',
        title: 'actions.suspend',
        execute: { channel: 'power:run', payload: { action: 'suspend' } },
      }),
    ])
  })

  it('eval routes destructive actions through the tool for confirmation', async () => {
    const res = await handlers.eval({ text: 'shutdown' })
    expect(res.items[0]).toMatchObject({
      id: 'com.nuxy.power',
      execute: { channel: 'power:confirm', payload: { action: 'shutdown' } },
    })
  })

  it('power:confirm asks the shell to open the tool on that action', async () => {
    expect(await handlers['power:confirm']({ action: 'restart' })).toEqual({
      toolId: 'com.nuxy.power',
      query: 'restart',
    })
  })

  it('power:run executes suspend directly', async () => {
    await handlers['power:run']({ action: 'suspend' })
    expect(core.shell.exec).toHaveBeenCalledWith('systemctl', ['suspend'])
  })

  it('power:run refuses destructive actions from the omnibar path', async () => {
    await expect(handlers['power:run']({ action: 'shutdown' })).rejects.toThrow()
    expect(core.shell.exec).not.toHaveBeenCalled()
  })

  it('power:execute runs confirmed actions', async () => {
    await handlers['power:execute']({ action: 'shutdown' })
    expect(core.shell.exec).toHaveBeenCalledWith('systemctl', ['poweroff'])
  })

  it('power:execute honours the logoutCommand setting', async () => {
    core.settings.read.mockImplementation(async (k: string) =>
      k === 'logoutCommand' ? 'gnome-session-quit --logout --no-prompt' : null
    )
    await handlers['power:execute']({ action: 'logout' })
    expect(core.shell.exec).toHaveBeenCalledWith('sh', [
      '-c',
      'gnome-session-quit --logout --no-prompt',
    ])
  })

  it('power:execute rejects unknown actions', async () => {
    await expect(handlers['power:execute']({ action: 'format-disk' })).rejects.toThrow()
    expect(core.shell.exec).not.toHaveBeenCalled()
  })

  it('power:execute surfaces non-zero exit codes', async () => {
    core.shell.exec.mockResolvedValue({ stdout: '', stderr: 'Access denied', code: 1 })
    await expect(handlers['power:execute']({ action: 'restart' })).rejects.toThrow('Access denied')
  })
})
