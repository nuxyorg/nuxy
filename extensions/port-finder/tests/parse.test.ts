// cspell:words coolercontrold dnscrypt immich kdeconnectd ollama qbittorrent supabase
import { describe, it, expect } from 'vitest'
import { parseSs, exposureOf, countEstablished } from '../utils/parse-ss.ts'
import { parsePs, parseCmdline, parsePasswd } from '../utils/parse-ps.ts'
import { parseCgroup } from '../utils/parse-cgroup.ts'
import { parseDockerPs, parseDockerPorts, parsePodmanPs } from '../utils/containers.ts'
import {
  CMDLINES,
  DOCKER_PS,
  PASSWD,
  PODMAN_PS,
  PS_OUTPUT,
  SS_ESTABLISHED,
  SS_OUTPUT,
  SS_PLAIN,
} from './fixtures.ts'

describe('parseSs', () => {
  const sockets = parseSs(SS_OUTPUT)
  const at = (proto: string, port: number, address?: string) =>
    sockets.filter(
      (s) => s.proto === proto && s.port === port && (!address || s.address === address)
    )

  it('reads every line', () => {
    expect(sockets).toHaveLength(SS_OUTPUT.split('\n').length)
  })

  it('reads IPv4 with owner, uid, inode and cgroup', () => {
    expect(at('tcp', 11434)[0]).toEqual({
      proto: 'tcp',
      address: '127.0.0.1',
      iface: null,
      port: 11434,
      owners: [{ name: 'ollama', pid: 5600, fd: 4 }],
      uid: 969,
      inode: 46040,
      cgroup: '/system.slice/ollama.service',
    })
  })

  it('reads a socket without users:(…) as root-owned when -e printed no uid', () => {
    expect(at('tcp', 11987)[0]).toMatchObject({ owners: [], uid: 0, inode: 53913 })
  })

  it('leaves uid unknown when ss had no -e details', () => {
    const plain = parseSs(SS_PLAIN)
    expect(plain[1]).toMatchObject({ port: 11987, owners: [], uid: null, inode: null })
  })

  it('reads interface-bound addresses, IPv6 in brackets and wildcards', () => {
    expect(at('tcp', 47783).map((s) => [s.address, s.iface])).toEqual([
      ['198.51.100.1', 'wg0'],
      ['127.0.0.1', 'lo'],
      ['::1', 'lo'],
      ['fe80::1:2ff:fe03:405', 'veth3b9a0e8'],
    ])
    expect(at('tcp', 54322).map((s) => s.address)).toEqual(['0.0.0.0', '::'])
    expect(at('udp', 1716)[0]).toMatchObject({ address: '*', iface: null })
  })

  it('reads several processes on one socket', () => {
    expect(at('tcp', 80)[0].owners.map((o) => o.pid)).toEqual([902, 901, 900])
  })

  it('reads names with spaces and quotes', () => {
    expect(at('tcp', 9229)[0].owners[0].name).toBe('Web Content')
    expect(at('tcp', 9230)[0].owners[0]).toEqual({ name: 'my "odd" app', pid: 4401, fd: 7 })
  })

  it('drops unreachable cgroups and ignores junk lines', () => {
    expect(at('udp', 51820)[0].cgroup).toBeNull()
    expect(parseSs('\nState Recv-Q\ngarbage\n')).toEqual([])
  })

  it('reads output without the Netid column (TCP only)', () => {
    const s = parseSs('LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=9,fd=21))')
    expect(s[0]).toMatchObject({ proto: 'tcp', port: 5173, owners: [{ pid: 9 }] })
  })
})

describe('exposureOf', () => {
  it('loopback is local; wildcards and LAN addresses are network', () => {
    expect(exposureOf('127.0.0.1', null)).toBe('local')
    expect(exposureOf('127.0.0.53', 'lo')).toBe('local')
    expect(exposureOf('::1', null)).toBe('local')
    expect(exposureOf('::ffff:127.0.0.1', null)).toBe('local')
    expect(exposureOf('192.0.2.10', 'lo')).toBe('local')
    expect(exposureOf('0.0.0.0', null)).toBe('network')
    expect(exposureOf('::', null)).toBe('network')
    expect(exposureOf('*', null)).toBe('network')
    expect(exposureOf('192.0.2.10', null)).toBe('network')
  })
})

describe('countEstablished', () => {
  it('counts established connections by local port', () => {
    expect(countEstablished(SS_ESTABLISHED, [5173])).toBe(3)
    expect(countEstablished(SS_ESTABLISHED, [3005])).toBe(0)
    expect(countEstablished('', [80])).toBe(0)
  })
})

describe('parsePs', () => {
  const rows = parsePs(PS_OUTPUT)
  it('reads every column, names with spaces included', () => {
    expect(rows).toHaveLength(PS_OUTPUT.split('\n').length)
    expect(rows.find((r) => r.pid === 9120)).toEqual({
      pid: 9120,
      ppid: 9110,
      pgid: 9100,
      sid: 343520,
      uid: 1000,
      etimes: 10799,
      pcpu: 1.5,
      rssKb: 150000,
      name: 'node',
    })
    expect(rows.find((r) => r.pid === 4400)?.name).toBe('Web Content')
    expect(rows.find((r) => r.pid === 4401)?.name).toBe('my "odd" app')
    expect(rows.find((r) => r.pid === 1224)?.name).toBe('qbittorrent-nox')
  })

  it('skips malformed lines', () => {
    expect(parsePs('  12 x\n\n')).toEqual([])
  })
})

describe('parseCmdline', () => {
  it('splits on NUL and drops the trailing empty argument', () => {
    expect(parseCmdline(CMDLINES[9200])).toEqual(['python3', '-m', 'http.server', '8000'])
    expect(parseCmdline('')).toBeNull()
    expect(parseCmdline('nginx: master process /usr/bin/nginx')).toEqual([
      'nginx: master process /usr/bin/nginx',
    ])
  })
})

describe('parsePasswd', () => {
  it('maps UIDs to user names', () => {
    const users = parsePasswd(PASSWD)
    expect(users.get(0)).toBe('root')
    expect(users.get(969)).toBe('ollama')
    expect(users.get(1000)).toBe('user')
    expect(users.size).toBe(4)
  })
})

describe('parseCgroup', () => {
  it('finds a system unit', () => {
    expect(parseCgroup('/system.slice/ollama.service')).toEqual({
      unit: { name: 'ollama.service', user: false },
      containerId: null,
      scope: null,
    })
    expect(parseCgroup('0::/system.slice/docker.service\n').unit?.name).toBe('docker.service')
  })

  it('finds a user unit under user@<uid>.service', () => {
    expect(
      parseCgroup('/user.slice/user-1000.slice/user@1000.service/app.slice/sunshine.service')
    ).toMatchObject({ unit: { name: 'sunshine.service', user: true } })
    expect(
      parseCgroup('/user.slice/user-1000.slice/user@1000.service/session.slice/gvfs-daemon.service')
        .unit
    ).toEqual({ name: 'gvfs-daemon.service', user: true })
  })

  it('a process in an app scope or a login session belongs to no unit', () => {
    expect(
      parseCgroup(
        '/user.slice/user-1000.slice/user@1000.service/app.slice/app-ghostty-surface-transient-1634617.scope'
      )
    ).toEqual({
      unit: null,
      containerId: null,
      scope: 'app-ghostty-surface-transient-1634617.scope',
    })
    expect(parseCgroup('/user.slice/user-1000.slice/session-2.scope').unit).toBeNull()
    expect(parseCgroup('/user.slice/user-1000.slice/user@1000.service/init.scope').unit).toBeNull()
  })

  it('finds a container id', () => {
    const id = 'd8d0db11e824'.padEnd(64, '0')
    expect(parseCgroup(`0::/system.slice/docker-${id}.scope`).containerId).toBe(id)
    expect(
      parseCgroup(
        `/user.slice/user-1000.slice/user@1000.service/user.slice/libpod-${id}.scope/container`
      ).containerId
    ).toBe(id)
  })

  it('reads cgroup v1 files through the systemd hierarchy', () => {
    const v1 = '12:cpu,cpuacct:/\n1:name=systemd:/system.slice/nginx.service\n0::/'
    expect(parseCgroup(v1).unit?.name).toBe('nginx.service')
  })

  it('handles empty and unreachable input', () => {
    expect(parseCgroup('')).toEqual({ unit: null, containerId: null, scope: null })
    expect(parseCgroup('unreachable:4852').unit).toBeNull()
  })
})

describe('containers', () => {
  it('parses docker port mappings, ranges, IPv6 and unpublished ports', () => {
    expect(parseDockerPorts('127.0.0.1:2283->2283/tcp')).toEqual([{ port: 2283, proto: 'tcp' }])
    expect(parseDockerPorts('5432/tcp')).toEqual([])
    expect(parseDockerPorts('0.0.0.0:54322->5432/tcp, [::]:54322->5432/tcp')).toEqual([
      { port: 54322, proto: 'tcp' },
    ])
    expect(
      parseDockerPorts(
        '0.0.0.0:7000-7002->7000-7002/tcp, :::7000-7002->7000-7002/tcp, 0.0.0.0:5353->5353/udp'
      )
    ).toEqual([
      { port: 7000, proto: 'tcp' },
      { port: 7001, proto: 'tcp' },
      { port: 7002, proto: 'tcp' },
      { port: 5353, proto: 'udp' },
    ])
  })

  it('parses docker ps JSON lines', () => {
    const list = parseDockerPs(DOCKER_PS)
    expect(list).toHaveLength(5)
    expect(list[0]).toEqual({
      runtime: 'docker',
      id: 'd8d0db11e824',
      name: 'immich_server',
      image: 'ghcr.io/immich-app/immich-server:v3',
      status: 'Up 12 hours (healthy)',
      ports: [{ port: 2283, proto: 'tcp' }],
    })
    expect(parseDockerPs('not json\n{"ID":1}')).toEqual([])
  })

  it('parses podman ps JSON', () => {
    const list = parsePodmanPs(PODMAN_PS)
    expect(list[0]).toEqual({
      runtime: 'podman',
      id: 'f00dbabe1234567890',
      name: 'web',
      image: 'docker.io/library/nginx:latest',
      status: 'Up 5 minutes',
      ports: [{ port: 8080, proto: 'tcp' }],
    })
    expect(list[1].ports).toEqual([])
    expect(parsePodmanPs('oops')).toEqual([])
  })
})
