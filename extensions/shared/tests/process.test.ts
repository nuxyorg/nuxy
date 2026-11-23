// cspell:words cret kthreadd kwin kworker pgid pkexec plasmashell uvicorn Xorg Xwayland
import { describe, it, expect } from 'vitest'
import {
  ancestors,
  chooseSignalTarget,
  formatArgv,
  maskArgv,
  maskCommandLine,
  ownerKind,
  packageManagerOf,
  planStop,
  processChain,
  procTable,
  protectedReason,
  unitBlockReason,
  type ProcInfo,
  type StopContext,
  type StopRequest,
} from '../process.ts'

const ME = 1000

const p = (
  pid: number,
  ppid: number,
  pgid: number,
  sid: number,
  name: string,
  argv: string[] | null = null,
  uid = ME
): ProcInfo => ({ pid, ppid, pgid, sid, uid, name, argv })

/**
 * The shape of a real GNOME session (this machine, PIDs kept, user names dropped):
 * systemd --user → gnome-shell → Xwayland; a terminal with a shell running `pnpm dev`.
 */
const BASE: ProcInfo[] = [
  p(1, 0, 1, 1, 'systemd', ['/sbin/init'], 0),
  p(2, 0, 0, 0, 'kthreadd', null, 0),
  p(4, 2, 0, 0, 'kworker/R-rcu_gp', null, 0),
  p(1125, 1, 1125, 1125, 'gdm', ['/usr/bin/gdm'], 0),
  p(1131, 1, 1131, 1131, 'systemd', ['/usr/lib/systemd/systemd', '--user']),
  p(1213, 1204, 1204, 1204, 'dbus-broker', ['/usr/bin/dbus-broker']),
  p(1374, 1131, 1374, 1374, 'gnome-shell', ['/usr/bin/gnome-shell']),
  p(2492, 1374, 1374, 1374, 'Xwayland', ['/usr/bin/Xwayland', ':0']),
  // A terminal, its shell, and a dev server started with `pnpm dev` (job control: own group).
  p(343497, 1131, 1770, 1770, 'ghostty', ['/usr/bin/ghostty']),
  p(343520, 343497, 343520, 343520, 'zsh', ['-zsh']),
  p(9100, 343520, 9100, 343520, 'node', ['node', '/home/user/.local/share/pnpm/pnpm.cjs', 'dev']),
  p(9110, 9100, 9100, 343520, 'sh', ['sh', '-c', 'vite']),
  p(9120, 9110, 9100, 343520, 'node', ['node', '/home/user/app/node_modules/.bin/vite']),
  // A plain `python3 -m http.server` run as its own job: group leader.
  p(9200, 343520, 9200, 343520, 'python3', ['python3', '-m', 'http.server', '8000']),
  // A child of a non-leader with no package manager above it.
  p(9300, 343520, 9300, 343520, 'bash', ['bash', 'run.sh']),
  p(9310, 9300, 9300, 343520, 'node', ['node', 'server.js']),
  // pnpm launched from the GNOME app grid: it shares gnome-shell's process group.
  p(1863638, 1131, 1374, 1374, 'pnpm', ['pnpm', 'dev']),
  p(1863650, 1863638, 1374, 1374, 'node', ['node', 'vite']),
  // Nuxy (Electron) started from the terminal, with a Chromium helper.
  p(5000, 343520, 5000, 343520, 'electron', ['electron', '.']),
  p(5010, 5000, 5000, 343520, 'electron', ['electron', '--type=gpu-process']),
  // Root daemons.
  p(5565, 1, 5565, 5565, 'dockerd', ['/usr/bin/dockerd'], 0),
  p(7138, 5565, 5565, 5565, 'docker-proxy', ['/usr/bin/docker-proxy', '-host-port', '8080'], 0),
  p(5600, 1, 5600, 5600, 'ollama', ['/usr/bin/ollama', 'serve'], 969),
]

const ctx = (over: Partial<StopContext> = {}): StopContext => ({
  table: procTable(BASE),
  selfPid: 5000,
  selfUid: ME,
  pkexec: '/usr/bin/pkexec',
  ...over,
})

const req = (over: Partial<StopRequest>): StopRequest => ({
  pid: null,
  unit: null,
  container: null,
  force: false,
  ...over,
})

describe('ancestors / processChain', () => {
  it('walks up to PID 1, nearest parent first', () => {
    expect(ancestors(9120, procTable(BASE)).map((x) => x.pid)).toEqual([
      9110, 9100, 343520, 343497, 1131, 1,
    ])
  })

  it('gives the chain root first, ending with the process', () => {
    expect(processChain(9120, procTable(BASE)).map((x) => x.name)).toEqual([
      'systemd',
      'systemd',
      'ghostty',
      'zsh',
      'node',
      'sh',
      'node',
    ])
  })

  it('stops on a cycle or a missing parent', () => {
    const t = procTable([p(10, 11, 10, 10, 'a'), p(11, 10, 10, 10, 'b')])
    expect(ancestors(10, t).map((x) => x.pid)).toEqual([11])
    expect(ancestors(99, t)).toEqual([])
  })
})

describe('packageManagerOf', () => {
  it('knows package managers by name', () => {
    for (const name of ['pnpm', 'npm', 'yarn', 'bun', 'cargo', 'deno', 'uv']) {
      expect(packageManagerOf(p(1, 0, 1, 1, name))).toBe(name)
    }
  })

  it('knows npm by its process title and cargo watch by its binary', () => {
    expect(packageManagerOf(p(1, 0, 1, 1, 'npm run dev'))).toBe('npm')
    expect(packageManagerOf(p(1, 0, 1, 1, 'cargo-watch'))).toBe('cargo')
  })

  it('knows node-hosted package managers by their script', () => {
    const node = (script: string) => p(1, 0, 1, 1, 'node', ['node', script, 'dev'])
    expect(packageManagerOf(node('/usr/lib/node_modules/pnpm/bin/pnpm.cjs'))).toBe('pnpm')
    expect(packageManagerOf(node('/usr/lib/node_modules/npm/bin/npm-cli.js'))).toBe('npm')
    expect(packageManagerOf(node('/home/user/.yarn/releases/yarn-4.1.0.cjs'))).toBe('yarn')
    expect(packageManagerOf(node('/usr/bin/yarn'))).toBe('yarn')
  })

  it('does not mistake ordinary programs for package managers', () => {
    expect(packageManagerOf(p(1, 0, 1, 1, 'node', ['node', 'server.js']))).toBeNull()
    expect(packageManagerOf(p(1, 0, 1, 1, 'node', ['node', '/app/npmrc-check.js']))).toBeNull()
    expect(packageManagerOf(p(1, 0, 1, 1, 'python3', ['python3', '-m', 'http.server']))).toBeNull()
    expect(packageManagerOf(p(1, 0, 1, 1, 'uvicorn'))).toBeNull()
  })
})

describe('protectedReason', () => {
  const c = ctx()
  it('protects PID 1 and kernel threads', () => {
    expect(protectedReason(1, c)).toBe('init')
    expect(protectedReason(0, c)).toBe('init')
    expect(protectedReason(2, c)).toBe('kernel')
    expect(protectedReason(4, c)).toBe('kernel')
  })

  it('protects Nuxy, the shell that launched it and its Chromium helpers', () => {
    expect(protectedReason(5000, c)).toBe('self')
    expect(protectedReason(5010, c)).toBe('self')
    expect(protectedReason(343520, c)).toBe('self')
    expect(protectedReason(343497, c)).toBe('self')
  })

  it('protects the compositor, the display server and the session', () => {
    expect(protectedReason(1374, c)).toBe('session')
    expect(protectedReason(2492, c)).toBe('session')
    expect(protectedReason(1131, c)).toBe('session') // systemd --user
    expect(protectedReason(1125, c)).toBe('session') // gdm
    expect(protectedReason(1213, c)).toBe('session') // the session bus
    for (const name of ['kwin_wayland', 'Xorg', 'plasmashell', 'Hyprland', 'sway']) {
      expect(protectedReason(77, ctx({ table: procTable([p(77, 1, 77, 77, name)]) }))).toBe(
        'session'
      )
    }
  })

  it('leaves ordinary processes alone', () => {
    expect(protectedReason(9120, c)).toBeNull()
    expect(protectedReason(9200, c)).toBeNull()
    expect(protectedReason(5600, c)).toBeNull()
  })

  it('does not protect a child of Nuxy that is not a Chromium helper', () => {
    const t = procTable([...BASE, p(5020, 5000, 5020, 343520, 'node', ['node', 'x.js'])])
    expect(protectedReason(5020, ctx({ table: t }))).toBeNull()
  })
})

describe('chooseSignalTarget (stopping a group)', () => {
  it('stops the group of the nearest package-manager ancestor in the same group', () => {
    expect(chooseSignalTarget(9120, ctx())).toEqual({
      scope: 'group',
      pgid: 9100,
      leader: 9100,
      via: 'pnpm',
    })
  })

  it('stops a group leader’s own group when no package manager is above it', () => {
    expect(chooseSignalTarget(9200, ctx())).toEqual({
      scope: 'group',
      pgid: 9200,
      leader: 9200,
      via: null,
    })
  })

  it('stops only the process when it is neither a leader nor under a package manager', () => {
    expect(chooseSignalTarget(9310, ctx())).toEqual({ scope: 'process', pid: 9310 })
  })

  it('never signals a group that holds a protected process (pnpm in gnome-shell’s group)', () => {
    expect(chooseSignalTarget(1863650, ctx())).toEqual({ scope: 'process', pid: 1863650 })
  })

  it('never signals the group Nuxy itself runs in', () => {
    // Nuxy started by `pnpm dev`: pnpm leads a group that holds Nuxy and a server.
    const t = procTable([
      p(6000, 343520, 6000, 343520, 'pnpm', ['pnpm', 'dev']),
      p(6010, 6000, 6000, 343520, 'electron', ['electron', '.']),
      p(6020, 6000, 6000, 343520, 'node', ['node', 'vite']),
    ])
    expect(chooseSignalTarget(6020, ctx({ table: t, selfPid: 6010 }))).toEqual({
      scope: 'process',
      pid: 6020,
    })
  })

  it('ignores a package manager outside the process group', () => {
    const t = procTable([
      p(800, 1, 800, 800, 'pnpm', ['pnpm', 'dev']),
      p(810, 800, 810, 800, 'node', ['node', 'server.js']),
      p(820, 810, 810, 800, 'node', ['node', 'worker.js']),
    ])
    expect(chooseSignalTarget(820, ctx({ table: t }))).toEqual({ scope: 'process', pid: 820 })
    expect(chooseSignalTarget(810, ctx({ table: t }))).toEqual({
      scope: 'group',
      pgid: 810,
      leader: 810,
      via: null,
    })
  })
})

describe('ownerKind', () => {
  const c = ctx()
  it('classifies containers, services, other users and plain processes', () => {
    const container = { runtime: 'docker' as const, id: 'd8d0db11e824', name: 'api-dev' }
    expect(ownerKind(req({ pid: 7138, container }), c)).toBe('container')
    expect(ownerKind(req({ pid: 5600, unit: { name: 'ollama.service', user: false } }), c)).toBe(
      'service'
    )
    expect(ownerKind(req({ pid: 5600 }), c)).toBe('other-user')
    expect(ownerKind(req({ pid: null, uid: 0 }), c)).toBe('other-user')
    expect(ownerKind(req({ pid: 9120 }), c)).toBe('process')
  })
})

describe('unitBlockReason', () => {
  it('blocks the session, the display manager and container runtimes', () => {
    expect(unitBlockReason('dbus-broker.service')).toBe('unit-protected')
    expect(unitBlockReason('gdm.service')).toBe('unit-protected')
    expect(unitBlockReason('user@1000.service')).toBe('unit-protected')
    expect(unitBlockReason('org.gnome.Shell@wayland.service')).toBe('unit-protected')
    expect(unitBlockReason('plasma-kwin_wayland.service')).toBe('unit-protected')
    expect(unitBlockReason('docker.service')).toBe('runtime')
    expect(unitBlockReason('containerd.service')).toBe('runtime')
    expect(unitBlockReason('postgresql.service')).toBeNull()
  })
})

describe('planStop', () => {
  it('plain process under pnpm: SIGTERM to the pnpm group; force: SIGKILL', () => {
    const term = planStop(req({ pid: 9120 }), ctx())
    expect(term).toEqual({
      ok: true,
      plan: {
        kind: 'process',
        target: { type: 'group', pgid: 9100, leader: 9100, via: 'pnpm' },
        signal: 'TERM',
        elevated: false,
        command: { cmd: 'kill', args: ['-TERM', '--', '-9100'] },
        display: 'kill -TERM -- -9100',
      },
    })
    const kill = planStop(req({ pid: 9120, force: true }), ctx())
    expect(kill.ok && kill.plan.command).toEqual({ cmd: 'kill', args: ['-KILL', '--', '-9100'] })
  })

  it('single process: kill <pid>', () => {
    const r = planStop(req({ pid: 9310 }), ctx())
    expect(r.ok && r.plan).toMatchObject({
      target: { type: 'process', pid: 9310 },
      command: { cmd: 'kill', args: ['-TERM', '9310'] },
      display: 'kill -TERM 9310',
    })
  })

  it('protected processes are never stopped, with or without force', () => {
    for (const pid of [1, 2, 4, 1374, 2492, 5000, 343520]) {
      for (const force of [false, true]) {
        const r = planStop(req({ pid, force }), ctx())
        expect(r.ok).toBe(false)
      }
    }
    expect(planStop(req({ pid: 1374 }), ctx())).toEqual({ ok: false, reason: 'session' })
    expect(planStop(req({ pid: 5000 }), ctx())).toEqual({ ok: false, reason: 'self' })
  })

  it('user unit: systemctl --user stop; no force', () => {
    const unit = { name: 'vite-dev.service', user: true }
    const r = planStop(req({ pid: 9200, unit }), ctx())
    expect(r.ok && r.plan).toMatchObject({
      kind: 'service',
      target: { type: 'unit', unit: 'vite-dev.service', user: true },
      signal: null,
      elevated: false,
      command: { cmd: 'systemctl', args: ['--user', 'stop', 'vite-dev.service'] },
      display: 'systemctl --user stop vite-dev.service',
    })
    expect(planStop(req({ pid: 9200, unit, force: true }), ctx())).toEqual({
      ok: false,
      reason: 'no-force',
    })
  })

  it('system unit: pkexec systemctl stop, also for a socket whose process is hidden', () => {
    const unit = { name: 'postgresql.service', user: false }
    const r = planStop(req({ pid: null, uid: 0, unit }), ctx())
    expect(r.ok && r.plan).toMatchObject({
      kind: 'service',
      elevated: true,
      command: { cmd: '/usr/bin/pkexec', args: ['systemctl', 'stop', 'postgresql.service'] },
      display: 'pkexec systemctl stop postgresql.service',
    })
    expect(planStop(req({ unit }), ctx({ pkexec: null }))).toEqual({
      ok: false,
      reason: 'needs-pkexec',
    })
  })

  it('refuses protected units and container runtimes', () => {
    expect(planStop(req({ unit: { name: 'gdm.service', user: false } }), ctx())).toEqual({
      ok: false,
      reason: 'unit-protected',
    })
    expect(
      planStop(req({ pid: 7138, unit: { name: 'docker.service', user: false } }), ctx())
    ).toEqual({ ok: false, reason: 'runtime' })
  })

  it('container: docker stop / docker kill, podman alike', () => {
    const container = { runtime: 'docker' as const, id: 'd8d0db11e824', name: 'api-dev' }
    const unit = { name: 'docker.service', user: false }
    const stop = planStop(req({ pid: 7138, unit, container }), ctx())
    expect(stop.ok && stop.plan).toMatchObject({
      kind: 'container',
      target: { type: 'container', runtime: 'docker', id: 'd8d0db11e824', name: 'api-dev' },
      elevated: false,
      command: { cmd: 'docker', args: ['stop', 'api-dev'] },
      display: 'docker stop api-dev',
    })
    const kill = planStop(req({ pid: 7138, container, force: true }), ctx())
    expect(kill.ok && kill.plan.command).toEqual({ cmd: 'docker', args: ['kill', 'api-dev'] })
    const podman = planStop(
      req({ container: { runtime: 'podman', id: 'abc', name: 'web' } }),
      ctx()
    )
    expect(podman.ok && podman.plan.display).toBe('podman stop web')
  })

  it('another user’s process: pkexec kill, never the group', () => {
    const r = planStop(req({ pid: 5600 }), ctx())
    expect(r.ok && r.plan).toMatchObject({
      kind: 'other-user',
      target: { type: 'process', pid: 5600 },
      elevated: true,
      command: { cmd: '/usr/bin/pkexec', args: ['kill', '-TERM', '5600'] },
      display: 'pkexec kill -TERM 5600',
    })
    const force = planStop(req({ pid: 5600, force: true }), ctx())
    expect(force.ok && force.plan.display).toBe('pkexec kill -KILL 5600')
    expect(planStop(req({ pid: 5600 }), ctx({ pkexec: null }))).toEqual({
      ok: false,
      reason: 'needs-pkexec',
    })
  })

  it('elevate: retries an own process through pkexec after EPERM', () => {
    const r = planStop(req({ pid: 9310, elevate: true }), ctx())
    expect(r.ok && r.plan.display).toBe('pkexec kill -TERM 9310')
  })

  it('a socket with no visible owner and no unit cannot be stopped', () => {
    expect(planStop(req({ pid: null, uid: 0 }), ctx())).toEqual({
      ok: false,
      reason: 'unknown-owner',
    })
    expect(planStop(req({ pid: 424242 }), ctx())).toEqual({ ok: false, reason: 'unknown-owner' })
  })
})

describe('maskArgv', () => {
  it('masks secrets in flags, both --k=v and --k v forms', () => {
    expect(maskArgv(['psql', '--password=hunter2', '--host', 'db'])).toEqual([
      'psql',
      '--password=***',
      '--host',
      'db',
    ])
    expect(maskArgv(['app', '--token', 'abc123', '--port', '3000'])).toEqual([
      'app',
      '--token',
      '***',
      '--port',
      '3000',
    ])
    expect(maskArgv(['app', '--api-key=k', '--client-secret', 's', '--auth-token=t'])).toEqual([
      'app',
      '--api-key=***',
      '--client-secret',
      '***',
      '--auth-token=***',
    ])
  })

  it('masks env-style secrets', () => {
    expect(
      maskArgv(['env', 'AWS_SECRET_ACCESS_KEY=xyz', 'GITHUB_TOKEN=ghp_1', 'DB_PASSWORD=p', 'node'])
    ).toEqual(['env', 'AWS_SECRET_ACCESS_KEY=***', 'GITHUB_TOKEN=***', 'DB_PASSWORD=***', 'node'])
    expect(maskArgv(['env', 'API_KEY=1', 'password=x'])).toEqual([
      'env',
      'API_KEY=***',
      'password=***',
    ])
  })

  it('masks credentials in URLs and authorization headers', () => {
    expect(maskArgv(['app', '--db=postgres://admin:s3cret@db:5432/app'])).toEqual([
      'app',
      '--db=postgres://admin:***@db:5432/app',
    ])
    expect(maskArgv(['curl', '-H', 'Authorization: Bearer eyJhbGciOi', 'https://x'])).toEqual([
      'curl',
      '-H',
      'Authorization: ***',
      'https://x',
    ])
  })

  it('masks a command line a process rewrote into one string', () => {
    expect(maskArgv(['node server.js --password=x --port 3000'])).toEqual([
      'node server.js --password=*** --port 3000',
    ])
  })

  it('leaves ordinary arguments and paths alone', () => {
    const argv = [
      '/usr/bin/node',
      '/home/user/projects/password-manager/server.js',
      '--keyboard=us',
      '--monkey=1',
      '--port',
      '3000',
      'PWD=/home/user',
      'BYPASS=1',
      'https://github.com/org/repo',
      'ssh://git@github.com/org/repo.git',
      '/etc/ssl/private/key.pem',
      '--keyfile',
      '/etc/ssl/k.pem',
    ]
    expect(maskArgv(argv)).toEqual(argv)
  })
})

describe('formatArgv / maskCommandLine', () => {
  it('quotes arguments with spaces or quotes', () => {
    expect(formatArgv(['sh', '-c', 'echo hi', "it's"])).toBe(`sh -c 'echo hi' 'it'\\''s'`)
    expect(formatArgv([])).toBe('')
  })

  it('masks, then formats', () => {
    expect(maskCommandLine(['mysql', '--password', 'p w'])).toBe('mysql --password ***')
  })
})
