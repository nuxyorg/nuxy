// cspell:words Tccd
import { describe, it, expect } from 'vitest'
import { CHECKS } from '../utils/checks.ts'
import type { HealthFs } from '../utils/fs-scan.ts'
import { DEFAULT_SETTINGS } from '../types.ts'
import type { Exec } from '../../shared/shell-exec.ts'
import { SMART_SEPARATOR } from '../utils/checks.ts'
import nvmeFixture from './fixtures/smart-nvme.json'
import sataFixture from './fixtures/smart-sata.json'
import scanFixture from './fixtures/smart-scan.json'

/** A fake /sys/class/hwmon with one CPU chip (two temps) and one fan. */
function hwmonFs(): HealthFs {
  const files: Record<string, string> = {
    '/sys/class/hwmon/hwmon0/name': 'k10temp\n',
    '/sys/class/hwmon/hwmon0/temp1_input': '54000\n',
    '/sys/class/hwmon/hwmon0/temp1_label': 'Tctl\n',
    '/sys/class/hwmon/hwmon0/temp1_crit': '95000\n',
    '/sys/class/hwmon/hwmon0/temp1_max': '70000\n',
    '/sys/class/hwmon/hwmon0/temp2_input': '61500\n',
    '/sys/class/hwmon/hwmon0/temp2_label': 'Tccd1\n',
    '/sys/class/hwmon/hwmon1/name': 'nct6798\n',
    '/sys/class/hwmon/hwmon1/fan1_input': '1180\n',
    '/sys/class/hwmon/hwmon1/fan1_label': 'CPU fan\n',
    '/sys/class/hwmon/hwmon1/fan2_input': '0\n',
  }
  const dirs: Record<string, string[]> = {
    '/sys/class/hwmon': ['hwmon0', 'hwmon1'],
    '/sys/class/hwmon/hwmon0': [
      'name',
      'temp1_input',
      'temp1_label',
      'temp1_crit',
      'temp1_max',
      'temp2_input',
      'temp2_label',
    ],
    '/sys/class/hwmon/hwmon1': ['name', 'fan1_input', 'fan1_label', 'fan2_input'],
  }
  return {
    readDir: async (path) =>
      (dirs[path] ?? []).map((name) => ({ name, isDir: !name.includes('_') && name !== 'name' })),
    readMany: async (paths) =>
      paths.map((path) =>
        path in files ? { path, content: files[path] } : { path, content: null, error: 'ENOENT' }
      ),
  } as HealthFs
}

/** A fake HealthFs from flat file contents; directories are derived from the paths. */
function fakeFs(files: Record<string, string>): HealthFs {
  const dirs = new Map<string, Set<string>>()
  for (const path of Object.keys(files)) {
    const parts = path.split('/')
    for (let i = 2; i <= parts.length; i++) {
      const dir = parts.slice(0, i - 1).join('/')
      if (!dirs.has(dir)) dirs.set(dir, new Set())
      dirs.get(dir)!.add(parts[i - 1]!)
    }
  }
  return {
    readDir: async (path) =>
      [...(dirs.get(path) ?? [])].map((name) => ({ name, isDir: dirs.has(`${path}/${name}`) })),
    readMany: async (paths) =>
      paths.map((path) =>
        path in files ? { path, content: files[path] } : { path, content: null, error: 'ENOENT' }
      ),
  } as HealthFs
}

const run = (id: string, fs: HealthFs = hwmonFs()) => {
  const def = CHECKS.find((c) => c.id === id)!
  return def.run({
    fs,
    exec: (async () => ({ code: 0, stdout: '', stderr: '' })) as never,
    signal: new AbortController().signal,
    settings: DEFAULT_SETTINGS,
    home: '/home/u',
  } as never)
}

describe('sensor readings', () => {
  it('thermals lists every temperature, hottest first, with its critical limit', async () => {
    const out = await run('thermals')
    expect(out.readings).toEqual([
      { label: 'Tccd1 (k10temp)', value: 61.5, unit: 'celsius', crit: null, max: null },
      { label: 'Tctl (k10temp)', value: 54, unit: 'celsius', crit: 95, max: 70 },
    ])
  })

  it('fans lists every fan with its speed; unlabeled fans are named by header number', async () => {
    const out = await run('fans')
    expect(out.readings).toEqual([
      { label: 'CPU fan (nct6798)', value: 1180, unit: 'rpm' },
      { label: 'Fan 2 (nct6798)', value: 0, unit: 'rpm' },
    ])
  })

  it('a stopped fan while the machine is cool passes (zero-RPM fan stop)', async () => {
    const out = await run('fans')
    expect(out.status).toBe('pass')
    expect(out.details).toMatchObject({ count: 2, stopped: 1 })
  })
})

describe('sensor names stay unique', () => {
  it('numbers memory modules (spd5118) as DIMMs, in hwmon order', async () => {
    const out = await run(
      'thermals',
      fakeFs({
        // hwmon10 sorts before hwmon2 as text; the numbering follows the number.
        '/sys/class/hwmon/hwmon10/name': 'spd5118\n',
        '/sys/class/hwmon/hwmon10/temp1_input': '40000\n',
        '/sys/class/hwmon/hwmon2/name': 'spd5118\n',
        '/sys/class/hwmon/hwmon2/temp1_input': '41000\n',
      })
    )
    expect(out.readings?.map((r) => r.label)).toEqual(['DIMM 1 (spd5118)', 'DIMM 2 (spd5118)'])
  })

  it('a single memory module is just "DIMM"', async () => {
    const out = await run(
      'thermals',
      fakeFs({
        '/sys/class/hwmon/hwmon3/name': 'spd5118\n',
        '/sys/class/hwmon/hwmon3/temp1_input': '40000\n',
      })
    )
    expect(out.readings?.map((r) => r.label)).toEqual(['DIMM (spd5118)'])
  })

  it('numbers repeated chips: two NVMe drives, two labeled sensors each', async () => {
    const out = await run(
      'thermals',
      fakeFs({
        '/sys/class/hwmon/hwmon0/name': 'nvme\n',
        '/sys/class/hwmon/hwmon0/temp1_input': '45000\n',
        '/sys/class/hwmon/hwmon0/temp1_label': 'Composite\n',
        '/sys/class/hwmon/hwmon1/name': 'nvme\n',
        '/sys/class/hwmon/hwmon1/temp1_input': '44000\n',
        '/sys/class/hwmon/hwmon1/temp1_label': 'Composite\n',
        '/sys/class/hwmon/hwmon5/name': 'r8169_0_800:00\n',
        '/sys/class/hwmon/hwmon5/temp1_input': '43000\n',
      })
    )
    expect(out.readings?.map((r) => r.label)).toEqual([
      'Composite (nvme 1)',
      'Composite (nvme 2)',
      'r8169_0_800:00',
    ])
  })
})

describe('drives: every disk, CrystalDiskInfo style', () => {
  const ok = (output: string, code = 0) => ({
    code,
    output,
    missing: false,
    timedOut: false,
    ms: 1,
  })
  const denied = JSON.stringify({
    smartctl: { exit_status: 2, messages: [{ string: 'Permission denied', severity: 'error' }] },
  })
  const replies: Record<string, unknown> = {
    '/dev/sdb': sataFixture,
    '/dev/nvme0': nvmeFixture,
  }

  function drives(exec: Exec, elevatedSmart = false) {
    const def = CHECKS.find((c) => c.id === 'drives')!
    const empty: HealthFs = { readDir: async () => [], readMany: async () => [] }
    return def.run({
      fs: empty,
      exec,
      signal: new AbortController().signal,
      settings: DEFAULT_SETTINGS,
      home: '/home/u',
      elevatedSmart,
    })
  }

  it('scans, then reads each disk; the worst drive sets the status', async () => {
    const calls: string[][] = []
    const exec: Exec = async (cmd, args) => {
      calls.push([cmd, ...args])
      if (args.includes('--scan')) return ok(JSON.stringify(scanFixture))
      return ok(JSON.stringify(replies[args.at(-1)!]))
    }
    const out = await drives(exec)
    expect(calls[0]).toEqual(['smartctl', '--scan', '-j'])
    expect(out.status).toBe('warn')
    expect(out.drives?.map((d) => [d.device, d.status])).toEqual([
      ['/dev/sdb', 'warn'],
      ['/dev/nvme0', 'pass'],
    ])
    expect(out.details).toMatchObject({ count: 2, warnings: 1, source: 'smartctl' })
  })

  it('without root the disks are listed but unread, and the check asks for privileges', async () => {
    const exec: Exec = async (_cmd, args) =>
      args.includes('--scan') ? ok(JSON.stringify(scanFixture)) : ok(denied, 2)
    const out = await drives(exec)
    expect(out.status).toBe('skipped')
    expect(out.reason).toBe('needsPrivileges')
    expect(out.drives?.map((d) => [d.device, d.status])).toEqual([
      ['/dev/sdb', null],
      ['/dev/nvme0', null],
    ])
  })

  it('with pkexec, one prompt reads every disk', async () => {
    const calls: string[][] = []
    const exec: Exec = async (cmd, args) => {
      calls.push([cmd, ...args])
      if (args.includes('--scan')) return ok(JSON.stringify(scanFixture))
      const out = [sataFixture, nvmeFixture]
        .map((f) => JSON.stringify(f))
        .join(`\n${SMART_SEPARATOR}\n`)
      return ok(`${out}\n${SMART_SEPARATOR}\n`)
    }
    const out = await drives(exec, true)
    const pk = calls.filter((c) => c[0] === 'pkexec')
    expect(pk).toHaveLength(1)
    // Device names are passed as arguments, never pasted into the script.
    expect(pk[0]!.slice(-2)).toEqual(['/dev/sdb', '/dev/nvme0'])
    expect(out.drives?.map((d) => d.status)).toEqual(['warn', 'pass'])
  })

  it('smartctl missing: skipped with the program named', async () => {
    const exec: Exec = async () => ({
      code: null,
      output: '',
      missing: true,
      timedOut: false,
      ms: 0,
    })
    const out = await drives(exec)
    expect(out).toMatchObject({
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'smartctl' },
    })
  })
})
