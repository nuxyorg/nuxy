import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'events'

const execFileMock = vi.hoisted(() => vi.fn())
const spawnMock = vi.hoisted(() => vi.fn())

vi.mock('child_process', () => ({
  execFile: execFileMock,
  spawn: spawnMock,
}))

import { buildShellApi } from './proxy-shell.ts'

describe('buildShellApi', () => {
  let checkPermission: ReturnType<typeof vi.fn>
  let api: ReturnType<typeof buildShellApi>

  beforeEach(() => {
    checkPermission = vi.fn()
    execFileMock.mockReset()
    spawnMock.mockReset()
    api = buildShellApi(checkPermission)
  })

  it('open checks permission and execFiles the platform opener', async () => {
    execFileMock.mockImplementation((_cmd, _args, cb) => cb(null))

    await api.open('/tmp/file.txt')
    expect(checkPermission).toHaveBeenCalledWith('shell', 'core.shell.open')
    expect(execFileMock).toHaveBeenCalled()
  })

  it('open rejects when execFile errors', async () => {
    execFileMock.mockImplementation((_cmd, _args, cb) => cb(new Error('boom')))

    await expect(api.open('/tmp/file.txt')).rejects.toThrow('boom')
  })

  it('exec checks permission and resolves stdout/code on success', async () => {
    execFileMock.mockImplementation((_cmd, _args, _opts, cb) => cb(null, 'output\n', ''))

    const result = await api.exec('echo', ['hi'])
    expect(checkPermission).toHaveBeenCalledWith('shell', 'core.shell.exec')
    expect(result).toEqual({ stdout: 'output\n', stderr: '', code: 0 })
  })

  it('exec rejects with ENOENT when the binary is missing', async () => {
    const err = Object.assign(new Error('not found'), { code: 'ENOENT' })
    execFileMock.mockImplementation((_cmd, _args, _opts, cb) => cb(err))

    await expect(api.exec('missing-binary', [])).rejects.toThrow('not found')
  })

  it('exec resolves with a non-zero code for non-ENOENT failures', async () => {
    const err = Object.assign(new Error('failed'), { code: 1 })
    execFileMock.mockImplementation((_cmd, _args, _opts, cb) => cb(err, '', 'ERROR: nope\n'))

    const result = await api.exec('false', [])
    expect(result).toEqual({ stdout: '', stderr: 'ERROR: nope\n', code: 1 })
  })

  it('spawn checks permission and returns a handle that wires onData/onClose/kill', () => {
    const fakeProc = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> }
    ;(fakeProc as unknown as { stdout: EventEmitter }).stdout = new EventEmitter()
    fakeProc.kill = vi.fn()
    spawnMock.mockReturnValue(fakeProc)

    const handle = api.spawn('ls', ['-la'])
    expect(checkPermission).toHaveBeenCalledWith('shell', 'core.shell.spawn')

    const dataHandler = vi.fn()
    handle.onData(dataHandler)
    ;(fakeProc as unknown as { stdout: EventEmitter }).stdout.emit('data', Buffer.from('hi'))
    expect(dataHandler).toHaveBeenCalledWith('hi')

    const closeHandler = vi.fn()
    handle.onClose(closeHandler)
    fakeProc.emit('close', 0)
    expect(closeHandler).toHaveBeenCalledWith(0)

    handle.kill('SIGTERM')
    expect(fakeProc.kill).toHaveBeenCalledWith('SIGTERM')
  })

  it('spawn decodes UTF-8 split across chunks and does not pipe stdin or stderr', () => {
    const fakeProc = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> }
    ;(fakeProc as unknown as { stdout: EventEmitter }).stdout = new EventEmitter()
    fakeProc.kill = vi.fn()
    spawnMock.mockReturnValue(fakeProc)

    const handle = api.spawn('du', ['-0'])
    // An unread stderr pipe fills up and blocks the child: it must not be a pipe.
    expect(spawnMock.mock.calls[0][2]).toMatchObject({ stdio: ['ignore', 'pipe', 'ignore'] })
    const chunks: string[] = []
    handle.onData((c) => chunks.push(c))
    const bytes = Buffer.from('/home/ş/日本', 'utf8')
    const stdout = (fakeProc as unknown as { stdout: EventEmitter }).stdout
    stdout.emit('data', bytes.subarray(0, 8))
    stdout.emit('data', bytes.subarray(8, 13))
    stdout.emit('data', bytes.subarray(13))
    expect(chunks.join('')).toBe('/home/ş/日本')
  })

  it('spawn forwards process errors to onClose instead of crashing the worker', () => {
    const fakeProc = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> }
    ;(fakeProc as unknown as { stdout: EventEmitter }).stdout = new EventEmitter()
    fakeProc.kill = vi.fn()
    spawnMock.mockReturnValue(fakeProc)

    const handle = api.spawn('missing-binary', [])
    const closeHandler = vi.fn()
    handle.onClose(closeHandler)
    fakeProc.emit(
      'error',
      Object.assign(new Error('spawn missing-binary ENOENT'), { code: 'ENOENT' })
    )
    expect(closeHandler).toHaveBeenCalledWith(1)
  })

  describe('spawn with { stdin: true }', () => {
    function fakeWithStdin() {
      const fakeProc = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> }
      ;(fakeProc as unknown as { stdout: EventEmitter }).stdout = new EventEmitter()
      const stdin = Object.assign(new EventEmitter(), {
        write: vi.fn(),
        end: vi.fn(),
        destroyed: false,
      })
      ;(fakeProc as unknown as { stdin: typeof stdin }).stdin = stdin
      fakeProc.kill = vi.fn()
      spawnMock.mockReturnValue(fakeProc)
      return { fakeProc, stdin }
    }

    it('pipes stdin (still not stderr) and exposes write / end', () => {
      const { stdin } = fakeWithStdin()
      const handle = api.spawn('cat', [], { stdin: true })
      expect(checkPermission).toHaveBeenCalledWith('shell', 'core.shell.spawn')
      expect(spawnMock.mock.calls[0][2]).toMatchObject({ stdio: ['pipe', 'pipe', 'ignore'] })
      handle.write?.('hello\n')
      expect(stdin.write).toHaveBeenCalledWith('hello\n')
      handle.end?.()
      expect(stdin.end).toHaveBeenCalled()
    })

    it('ignores write / end once stdin is gone and swallows EPIPE', () => {
      const { stdin } = fakeWithStdin()
      const handle = api.spawn('cat', [], { stdin: true })
      // An EPIPE on a dead child must not crash the worker.
      expect(() => stdin.emit('error', new Error('EPIPE'))).not.toThrow()
      stdin.destroyed = true
      handle.write?.('late\n')
      handle.end?.()
      expect(stdin.write).not.toHaveBeenCalled()
      expect(stdin.end).not.toHaveBeenCalled()
    })

    it('a plain spawn has no write / end', () => {
      fakeWithStdin()
      const handle = api.spawn('ls', [])
      expect(handle.write).toBeUndefined()
      expect(handle.end).toBeUndefined()
    })
  })
})
