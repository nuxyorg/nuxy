import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import { resolveSocketPath, restrictSocketPermissions } from './socket-path.js'

describe('resolveSocketPath', () => {
  it('uses NUXY_SOCKET_PATH when set', () => {
    expect(
      resolveSocketPath(
        { NUXY_SOCKET_PATH: '/x/test.sock', XDG_RUNTIME_DIR: '/run/user/1000' },
        '/tmp'
      )
    ).toBe('/x/test.sock')
  })

  it('uses $XDG_RUNTIME_DIR/nuxy.sock when the runtime dir is set', () => {
    expect(resolveSocketPath({ XDG_RUNTIME_DIR: '/run/user/1000' }, '/tmp')).toBe(
      '/run/user/1000/nuxy.sock'
    )
  })

  it('falls back to the temp dir without a runtime dir', () => {
    expect(resolveSocketPath({}, '/tmp')).toBe('/tmp/nuxy.sock')
  })

  it('ignores empty and relative values', () => {
    expect(resolveSocketPath({ NUXY_SOCKET_PATH: '', XDG_RUNTIME_DIR: '' }, '/tmp')).toBe(
      '/tmp/nuxy.sock'
    )
    expect(resolveSocketPath({ XDG_RUNTIME_DIR: 'run/user/1000' }, '/tmp')).toBe('/tmp/nuxy.sock')
  })
})

describe('restrictSocketPermissions', () => {
  afterEach(() => vi.restoreAllMocks())

  it('makes the socket readable and writable by its owner only', () => {
    const chmod = vi.spyOn(fs, 'chmodSync').mockImplementation(() => {})
    expect(restrictSocketPermissions('/run/user/1000/nuxy.sock')).toBe(true)
    expect(chmod).toHaveBeenCalledWith('/run/user/1000/nuxy.sock', 0o600)
  })

  it('reports failure instead of throwing', () => {
    vi.spyOn(fs, 'chmodSync').mockImplementation(() => {
      throw new Error('EPERM')
    })
    expect(restrictSocketPermissions('/x.sock')).toBe(false)
  })
})

describe('restrictSocketPermissions on a real socket', () => {
  it.skipIf(process.platform === 'win32')('leaves mode 0600 on a listening socket', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuxy-sock-test-'))
    const socketPath = path.join(dir, 'nuxy.sock')
    const server = net.createServer()
    await new Promise<void>((resolve) => server.listen(socketPath, resolve))
    try {
      expect(restrictSocketPermissions(socketPath)).toBe(true)
      expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
