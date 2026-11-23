// cspell:words coolercontrold dnscrypt immich ollama qbittorrent supabase
import { describe, it, expect } from 'vitest'
import { buildRows, filterRows, needsContainers, type Snapshot } from '../utils/rows.ts'
import { parseSs } from '../utils/parse-ss.ts'
import { parseCmdline, parsePasswd, parsePs } from '../utils/parse-ps.ts'
import { parseDockerPs } from '../utils/containers.ts'
import type { Row } from '../types.ts'
import { CMDLINES, DOCKER_PS, PASSWD, PS_OUTPUT, SS_OUTPUT } from './fixtures.ts'

const snapshot = (over: Partial<Snapshot> = {}): Snapshot => ({
  sockets: parseSs(SS_OUTPUT),
  ps: parsePs(PS_OUTPUT),
  cmdlines: new Map(Object.entries(CMDLINES).map(([pid, raw]) => [Number(pid), parseCmdline(raw)])),
  users: parsePasswd(PASSWD),
  containers: parseDockerPs(DOCKER_PS),
  cgroups: new Map(),
  ...over,
})

const ctx = { selfPid: 5000, selfUid: 1000, pkexec: '/usr/bin/pkexec', groupByProcess: true }
const rows = buildRows(snapshot(), ctx)
const row = (key: string): Row => {
  const r = rows.find((x) => x.key === key)
  if (!r) throw new Error(`no row ${key}: ${rows.map((x) => x.key).join(', ')}`)
  return r
}

describe('buildRows', () => {
  it('groups sockets by process, sorted by port', () => {
    const qb = row('pid:573799')
    expect(qb.ports).toEqual([1900, 47783])
    expect(qb.sockets).toHaveLength(5)
    const ports = rows.map((r) => r.ports[0])
    expect(ports).toEqual([...ports].sort((a, b) => a - b))
  })

  it('one row per socket when grouping is off', () => {
    const flat = buildRows(snapshot(), { ...ctx, groupByProcess: false })
    expect(flat).toHaveLength(parseSs(SS_OUTPUT).length)
  })

  it('a dev server under pnpm: process kind, the group stop names pnpm', () => {
    const vite = row('pid:9120')
    expect(vite).toMatchObject({
      name: 'node',
      pid: 9120,
      kind: 'process',
      exposure: 'local',
      user: 'user',
      stop: { display: 'kill -TERM -- -9100', elevated: false, signal: 'TERM', via: 'pnpm' },
      forceStop: { display: 'kill -KILL -- -9100', signal: 'KILL' },
      blocked: null,
    })
    expect(vite.process).toMatchObject({
      commandLine: 'node /home/user/app/node_modules/.bin/vite',
      uptimeSec: 10799,
      cpu: 1.5,
      rssKb: 150000,
    })
    expect(vite.process?.chain.map((c) => c.name)).toEqual([
      'systemd',
      'systemd',
      'ghostty',
      'zsh',
      'pnpm',
      'sh',
      'node',
    ])
  })

  it('a network-reachable python server stops its own group', () => {
    expect(row('pid:9200')).toMatchObject({
      exposure: 'network',
      stop: { display: 'kill -TERM -- -9200', via: null },
    })
  })

  it('masks secrets in command lines', () => {
    expect(row('pid:52207').process?.commandLine).toBe('python3 -m app --api-key=***')
  })

  it('user and system services stop through systemctl', () => {
    expect(row('pid:1225')).toMatchObject({
      kind: 'service',
      unit: { name: 'sunshine.service', user: true },
      stop: { display: 'systemctl --user stop sunshine.service', elevated: false },
      forceStop: null,
    })
    expect(row('pid:5600')).toMatchObject({
      kind: 'service',
      user: 'ollama',
      stop: { display: 'pkexec systemctl stop ollama.service', elevated: true },
    })
  })

  it('a hidden root socket still gets its unit and owner from ss -e', () => {
    expect(row('unit:coolercontrold.service')).toMatchObject({
      name: 'coolercontrold.service',
      pid: null,
      uid: 0,
      user: 'root',
      kind: 'service',
      stop: { display: 'pkexec systemctl stop coolercontrold.service' },
    })
    expect(row('unit:dnscrypt-proxy.service')).toMatchObject({ uid: 62582, user: null })
  })

  it('docker-published ports become container rows', () => {
    expect(row('container:d98bd032fff7')).toMatchObject({
      name: 'supabase_db_demo',
      kind: 'container',
      ports: [54322],
      exposure: 'network',
      container: { image: 'public.ecr.aws/supabase/postgres:17.6.1.166' },
      stop: { display: 'docker stop supabase_db_demo', elevated: false },
      forceStop: { display: 'docker kill supabase_db_demo' },
    })
    expect(row('container:d8d0db11e824').exposure).toBe('local')
  })

  it('without the container list, a docker socket is not stopped through docker.service', () => {
    const noDocker = buildRows(snapshot({ containers: [] }), ctx)
    const r = noDocker.find((x) => x.ports.includes(2283))
    expect(r).toMatchObject({ stop: null, blocked: 'runtime' })
  })

  it('pre-forked workers on one socket: the parent owns it, the others are listed', () => {
    expect(row('pid:900')).toMatchObject({
      name: 'nginx',
      morePids: [901, 902],
      unit: { name: 'nginx.service', user: false },
    })
  })

  it('protected processes are listed but cannot be stopped', () => {
    // Firefox content process inside gnome-shell's group is fine; gnome-shell itself is not.
    const sockets = parseSs(
      'tcp LISTEN 0 5 127.0.0.1:7777 0.0.0.0:* users:(("gnome-shell",pid=1374,fd=9)) uid:1000 ino:1 sk:1 <->'
    )
    const [shell] = buildRows(snapshot({ sockets }), ctx)
    expect(shell).toMatchObject({ stop: null, forceStop: null, blocked: 'session' })
  })

  it('a socket without any owner information cannot be stopped', () => {
    expect(rows.find((r) => r.ports.includes(51820))).toMatchObject({
      kind: 'other-user',
      stop: null,
      blocked: 'unknown-owner',
    })
  })

  it('another user’s process needs pkexec, and says so without it', () => {
    const sockets = parseSs(
      'tcp LISTEN 0 5 0.0.0.0:6000 0.0.0.0:* users:(("nginx",pid=901,fd=9)) uid:33 ino:1 sk:1 <->'
    )
    const [r] = buildRows(snapshot({ sockets }), ctx)
    expect(r).toMatchObject({
      kind: 'other-user',
      user: 'http',
      stop: { display: 'pkexec kill -TERM 901' },
    })
    const [n] = buildRows(snapshot({ sockets }), { ...ctx, pkexec: null })
    expect(n).toMatchObject({ stop: null, blocked: 'needs-pkexec' })
  })

  it('falls back to /proc/<pid>/cgroup when ss printed no cgroup', () => {
    const sockets = parseSs(
      'tcp LISTEN 0 5 127.0.0.1:9999 0.0.0.0:* users:(("sunshine",pid=1225,fd=9))'
    )
    const cgroups = new Map([
      [1225, '0::/user.slice/user-1000.slice/user@1000.service/app.slice/sunshine.service'],
    ])
    const [r] = buildRows(snapshot({ sockets, cgroups }), ctx)
    expect(r.unit).toEqual({ name: 'sunshine.service', user: true })
  })
})

describe('needsContainers', () => {
  it('asks docker only when a docker socket exists', () => {
    expect(needsContainers(parseSs(SS_OUTPUT), parsePs(PS_OUTPUT))).toEqual({
      docker: true,
      podman: false,
    })
    const plain = parseSs('tcp LISTEN 0 5 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=9120,fd=1))')
    expect(needsContainers(plain, parsePs(PS_OUTPUT))).toEqual({ docker: false, podman: false })
    const rootless = parseSs(
      'tcp LISTEN 0 5 0.0.0.0:8080 0.0.0.0:* users:(("rootlessport",pid=7,fd=1)) uid:1000 ino:1 sk:1 <->'
    )
    expect(needsContainers(rootless, [])).toEqual({ docker: false, podman: true })
  })
})

describe('filterRows', () => {
  const opts = { showUdp: false }

  it('empty query: TCP only unless UDP is enabled', () => {
    const tcp = filterRows(rows, { type: 'all', proto: null }, opts)
    expect(tcp.every((r) => r.sockets.every((s) => s.proto === 'tcp'))).toBe(true)
    expect(tcp.find((r) => r.key === 'pid:573799')?.ports).toEqual([47783])
    const all = filterRows(rows, { type: 'all', proto: null }, { showUdp: true })
    expect(all.find((r) => r.key === 'pid:573799')?.ports).toEqual([1900, 47783])
  })

  it('a port or range keeps only the matching sockets, UDP included', () => {
    const r = filterRows(rows, { type: 'port', from: 1900, to: 1900, proto: null }, opts)
    expect(r.map((x) => x.key).sort()).toEqual(['pid:1224', 'pid:573799'])
    expect(r.every((x) => x.ports.length === 1 && x.ports[0] === 1900)).toBe(true)
    const range = filterRows(rows, { type: 'port', from: 5000, to: 5999, proto: 'tcp' }, opts)
    expect(range.map((x) => x.ports[0])).toEqual([5173, 5300])
  })

  it('a name matches the process, command line, unit, container and user', () => {
    const keys = (text: string) =>
      filterRows(rows, { type: 'text', text, proto: null }, opts).map((r) => r.key)
    expect(keys('vite')).toEqual(['pid:9120'])
    expect(keys('python')).toContain('pid:9200')
    expect(keys('supabase')).toEqual(['container:d98bd032fff7'])
    expect(keys('ollama')).toEqual(['pid:5600'])
    expect(keys('coolercontrol')).toEqual(['unit:coolercontrold.service'])
  })

  it('a PID matches the owner or a worker', () => {
    expect(
      filterRows(rows, { type: 'pid', pid: 902, proto: null }, opts).map((r) => r.key)
    ).toEqual(['pid:900'])
  })

  it('free and invalid queries list nothing', () => {
    expect(filterRows(rows, { type: 'free', from: 3000 }, opts)).toEqual([])
    expect(filterRows(rows, { type: 'invalid', reason: 'port' }, opts)).toEqual([])
  })
})
