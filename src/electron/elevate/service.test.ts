import { spawn } from 'child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { createElevationService, MAX_SESSION_MINUTES, type ElevationService } from './service'

// `/usr/bin/env` stands in for pkexec: it runs its arguments as given, without a password.
const FAKE_PKEXEC = '/usr/bin/env'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let svc: ElevationService | null = null

function make(opts: Partial<Parameters<typeof createElevationService>[0]> = {}): ElevationService {
  svc = createElevationService({
    findPkexec: () => FAKE_PKEXEC,
    nodePath: process.execPath,
    minuteMs: 200,
    ...opts,
  })
  return svc
}

afterEach(() => {
  svc?.stop()
  svc = null
})

describe('elevation service', () => {
  it('is inactive at first', () => {
    expect(make().status()).toEqual({ active: false, startedAt: null, expiresAt: null })
  })

  it('runs one-shot through pkexec while no session is open', async () => {
    const res = await make().run({ cmd: 'sh', args: ['-c', 'echo one; exit 2'] })
    expect(res).toEqual({ code: 2, stdout: 'one\n', stderr: '', viaSession: false })
  })

  it('opens a session for the given minutes and runs through it', async () => {
    const s = make({ minuteMs: 60_000 })
    const before = Date.now()
    const st = await s.start(5)
    expect(st.active).toBe(true)
    expect(st.expiresAt! - st.startedAt!).toBe(5 * 60_000)
    expect(st.startedAt!).toBeGreaterThanOrEqual(before)
    const res = await s.run({ cmd: 'sh', args: ['-c', 'echo two'] })
    expect(res).toEqual({ code: 0, stdout: 'two\n', stderr: '', viaSession: true })
  })

  it('runs several commands through one session, concurrently', async () => {
    const s = make({ minuteMs: 60_000 })
    await s.start(1)
    const [a, b] = await Promise.all([
      s.run({ cmd: 'sh', args: ['-c', 'sleep 0.2; echo a'] }),
      s.run({ cmd: 'sh', args: ['-c', 'echo b'] }),
    ])
    expect(a.stdout).toBe('a\n')
    expect(b.stdout).toBe('b\n')
  })

  it('extends an open session without starting a second helper', async () => {
    const spawned: string[][] = []
    const s = make({
      minuteMs: 60_000,
      spawn: (cmd, args) => {
        spawned.push([cmd, ...args])
        return spawn(cmd, args, { stdio: 'pipe' })
      },
    })
    await s.start(1)
    const st = await s.start(10)
    expect(st.expiresAt! - Date.now()).toBeGreaterThan(9 * 60_000)
    expect(spawned).toHaveLength(1)
  })

  it('ends the session at the deadline and notifies listeners', async () => {
    const s = make({ minuteMs: 150 })
    const seen: boolean[] = []
    s.onChange((st) => seen.push(st.active))
    await s.start(1)
    await sleep(600)
    expect(s.status().active).toBe(false)
    expect(seen).toEqual([true, false])
    const res = await s.run({ cmd: 'true', args: [] })
    expect(res.viaSession).toBe(false)
  })

  it('stop() ends the session at once', async () => {
    const s = make({ minuteMs: 60_000 })
    await s.start(3)
    expect(s.stop().active).toBe(false)
    expect(s.status()).toEqual({ active: false, startedAt: null, expiresAt: null })
  })

  it('rejects minutes outside 1…MAX', async () => {
    const s = make()
    await expect(s.start(0)).rejects.toMatchObject({ code: 'invalid' })
    await expect(s.start(MAX_SESSION_MINUTES + 1)).rejects.toMatchObject({ code: 'invalid' })
    await expect(s.start(2.5)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('reports a dismissed password dialog (pkexec 126)', async () => {
    const s = make({ spawn: () => spawn('sh', ['-c', 'exit 126'], { stdio: 'pipe' }) })
    await expect(s.start(1)).rejects.toMatchObject({ code: 'dismissed' })
    expect(s.status().active).toBe(false)
  })

  it('reports a refused authorization (pkexec 127)', async () => {
    const s = make({ spawn: () => spawn('sh', ['-c', 'exit 127'], { stdio: 'pipe' }) })
    await expect(s.start(1)).rejects.toMatchObject({ code: 'denied' })
  })

  it('reports missing pkexec', async () => {
    const s = make({ findPkexec: () => null })
    await expect(s.start(1)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(s.run({ cmd: 'true', args: [] })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('treats a helper that dies as an ended session', async () => {
    const s = make({ minuteMs: 60_000 })
    await s.start(5)
    s.killHelperForTests()
    await sleep(100)
    expect(s.status().active).toBe(false)
  })

  it('kills a one-shot command at its time limit', async () => {
    const res = await make().run({ cmd: 'sleep', args: ['30'], timeoutSecs: 0.2 })
    expect(res.code).not.toBe(0)
  })

  it('rejects malformed requests', async () => {
    const s = make()
    await expect(s.run({ cmd: '', args: [] })).rejects.toMatchObject({ code: 'invalid' })
    await expect(s.run({ cmd: 'ls', args: [1 as unknown as string] })).rejects.toMatchObject({
      code: 'invalid',
    })
    await expect(s.run({ cmd: 'ls\0x', args: [] })).rejects.toMatchObject({ code: 'invalid' })
  })
})
