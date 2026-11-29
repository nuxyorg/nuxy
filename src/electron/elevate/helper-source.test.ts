import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { createInterface } from 'readline'
import { afterEach, describe, expect, it } from 'vitest'
import { HELPER_SOURCE } from './helper-source'

/** Runs the helper under plain node (no pkexec) and talks to it over its pipes. */
function startHelper(): {
  proc: ChildProcessWithoutNullStreams
  next: () => Promise<Record<string, unknown>>
  send: (msg: unknown) => void
  exited: Promise<number | null>
} {
  const proc = spawn(process.execPath, ['-e', HELPER_SOURCE], { stdio: 'pipe' })
  const lines: string[] = []
  const waiters: Array<(line: string) => void> = []
  createInterface({ input: proc.stdout }).on('line', (line) => {
    const w = waiters.shift()
    if (w) w(line)
    else lines.push(line)
  })
  const next = () =>
    new Promise<Record<string, unknown>>((resolve) => {
      const line = lines.shift()
      if (line !== undefined) resolve(JSON.parse(line))
      else waiters.push((l) => resolve(JSON.parse(l)))
    })
  const exited = new Promise<number | null>((resolve) => proc.on('exit', (code) => resolve(code)))
  return { proc, next, send: (msg) => proc.stdin.write(JSON.stringify(msg) + '\n'), exited }
}

let running: ChildProcessWithoutNullStreams | null = null

afterEach(() => {
  running?.kill('SIGKILL')
  running = null
})

describe('elevation helper', () => {
  it('reports ready, runs a command and returns code and output', async () => {
    const h = startHelper()
    running = h.proc
    expect(await h.next()).toEqual({ type: 'ready' })
    h.send({ type: 'deadline', at: Date.now() + 60_000 })
    h.send({ type: 'run', id: 7, cmd: 'sh', args: ['-c', 'echo hi; echo err >&2; exit 3'] })
    expect(await h.next()).toEqual({
      type: 'result',
      id: 7,
      code: 3,
      stdout: 'hi\n',
      stderr: 'err\n',
    })
  })

  it('passes arguments without a shell', async () => {
    const h = startHelper()
    running = h.proc
    await h.next()
    h.send({ type: 'deadline', at: Date.now() + 60_000 })
    h.send({ type: 'run', id: 1, cmd: 'printf', args: ['%s', '$(id); rm -rf /'] })
    expect(await h.next()).toMatchObject({ id: 1, code: 0, stdout: '$(id); rm -rf /' })
  })

  it('answers 127 for a missing program', async () => {
    const h = startHelper()
    running = h.proc
    await h.next()
    h.send({ type: 'deadline', at: Date.now() + 60_000 })
    h.send({ type: 'run', id: 2, cmd: '/nonexistent/nuxy-nope', args: [] })
    expect(await h.next()).toMatchObject({ id: 2, code: 127 })
  })

  it('kills a command that outlives its time limit', async () => {
    const h = startHelper()
    running = h.proc
    await h.next()
    h.send({ type: 'deadline', at: Date.now() + 60_000 })
    h.send({ type: 'run', id: 3, cmd: 'sleep', args: ['30'], timeoutMs: 200 })
    const res = await h.next()
    expect(res).toMatchObject({ id: 3, timedOut: true })
  })

  it('refuses to run before a deadline is set', async () => {
    const h = startHelper()
    running = h.proc
    await h.next()
    h.send({ type: 'run', id: 4, cmd: 'true', args: [] })
    expect(await h.next()).toMatchObject({ id: 4, error: 'expired' })
  })

  it('exits on its own when the deadline passes', async () => {
    const h = startHelper()
    running = h.proc
    await h.next()
    h.send({ type: 'deadline', at: Date.now() + 300 })
    expect(await h.exited).toBe(0)
  })

  it('exits when its stdin closes (the app went away)', async () => {
    const h = startHelper()
    running = h.proc
    await h.next()
    h.proc.stdin.end()
    expect(await h.exited).toBe(0)
  })
})
