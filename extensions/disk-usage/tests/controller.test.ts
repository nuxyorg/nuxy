import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { DiskUsageController } from '../controller.ts'
import type { CandidatesReply, Entry, PartitionsReply, ScanStatus } from '../types.ts'
import { parseDf } from '../utils/parse-df.ts'
import enLocale from '../locales/en.json'
import { DF } from './fixtures.ts'

const HOME = '/home/user'
const enTranslations = flattenTranslations(enLocale)

const PARTS: PartitionsReply = { partitions: parseDf(DF), home: HOME }

const entry = (name: string, bytes: number, isDir = true, extra: Partial<Entry> = {}): Entry => ({
  name,
  path: `${HOME}/${name}`,
  bytes,
  mtimeMs: null,
  isDir,
  ...extra,
})

function status(path: string, entries: Entry[], state: ScanStatus['state'] = 'done'): ScanStatus {
  return {
    id: 'folder-1',
    kind: 'folder',
    path,
    state,
    scanner: 'du',
    entries,
    total: entries.reduce((a, e) => a + (e.bytes ?? 0), 0),
    current: null,
    startedAt: 0,
    finishedAt: state === 'running' ? null : 1,
    elapsedMs: 1,
  }
}

const CANDS: CandidatesReply = {
  candidates: [
    {
      id: 'docker',
      bytes: 2e9,
      items: [],
      plan: {
        kind: 'command',
        cmd: 'docker',
        args: ['system', 'prune', '-f'],
        elevated: false,
        limitSecs: 600,
        display: 'docker system prune -f',
      },
      altPlan: {
        kind: 'command',
        cmd: 'docker',
        args: ['system', 'prune', '-a', '-f'],
        elevated: false,
        limitSecs: 600,
        display: 'docker system prune -a -f',
      },
      perItem: false,
      detail: { allBytes: 5e9 },
    },
    {
      id: 'user-caches',
      bytes: 1e9,
      items: [{ id: `${HOME}/.cache/a`, label: 'a', path: `${HOME}/.cache/a`, bytes: 1e9 }],
      plan: {
        kind: 'trash',
        paths: [`${HOME}/.cache/a`],
        display: `gio trash -- ${HOME}/.cache/a`,
      },
      perItem: true,
    },
  ],
  totalBytes: 3e9,
  at: 1,
  running: false,
}

let calls: Array<{ channel: string; payload: any }>
let scanReplies: ScanStatus[]
let statusReplies: ScanStatus[]

const all = (c: DiskUsageController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: DiskUsageController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const active = (c: DiskUsageController, id: string) => action(c, id).activeOn?.() !== false
const settle = () => vi.advanceTimersByTimeAsync(0)
const channels = () => calls.map((c) => c.channel)

describe('DiskUsageController', () => {
  let c: DiskUsageController

  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    scanReplies = []
    statusReplies = []
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'partitions') return { success: true, data: PARTS }
      if (channel === 'candidates') return { success: true, data: CANDS }
      if (channel === 'scan' || channel === 'largest') {
        const s = scanReplies.shift() ?? status(payload.path, [])
        return { success: true, data: { status: s, jobId: s.state === 'running' ? s.id : null } }
      }
      if (channel === 'scanStatus') return { success: true, data: statusReplies.shift() ?? null }
      if (channel === 'trash' || channel === 'cleanup')
        return { success: true, data: { outcome: 'done', display: 'x' } }
      return { success: true, data: { ok: true } }
    })
    c = new DiskUsageController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('opens on the partitions, with the reclaimable total and the home folder first', () => {
    expect(channels()).toEqual(expect.arrayContaining(['partitions', 'candidates']))
    expect(c.state.view).toBe('home')
    const kinds = c.rows.map((r) => r.kind)
    expect(kinds.slice(0, 2)).toEqual(['reclaimable', 'folder-link'])
    expect(c.rows.filter((r) => r.kind === 'partition').length).toBe(PARTS.partitions.length)
  })

  it('Enter on the home row scans it; → opens a folder; ← walks back up and out', async () => {
    c.move(1)
    scanReplies.push(status(HOME, [entry('proj', 5e8), entry('a.txt', 10, false)]))
    action(c, 'du-open').handler!()
    await settle()
    expect(calls.find((x) => x.channel === 'scan')?.payload).toEqual({ path: HOME })
    expect(c.state.view).toBe('folder')
    expect(c.rows.map((r) => r.kind === 'entry' && r.entry.name)).toEqual(['proj', 'a.txt'])

    scanReplies.push(status(`${HOME}/proj`, [entry('proj/src', 1)]))
    action(c, 'du-open').handler!()
    await settle()
    expect(c.state.path).toBe(`${HOME}/proj`)

    action(c, 'du-back').handler!()
    await settle()
    expect(c.state.path).toBe(HOME)
    action(c, 'du-back').handler!()
    expect(c.state.view).toBe('home')
  })

  it('polls a running scan until it is done; Esc cancels it', async () => {
    c.move(1)
    scanReplies.push(status(HOME, [], 'running'))
    action(c, 'du-open').handler!()
    await settle()
    expect(active(c, 'du-cancel')).toBe(true)
    statusReplies.push(status(HOME, [entry('big', 9e9)], 'running'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(channels()).toContain('scanStatus')
    expect(c.rows).toHaveLength(1)
    action(c, 'du-cancel').handler!()
    await settle()
    expect(calls.find((x) => x.channel === 'cancel')?.payload).toEqual({ id: 'folder-1' })
  })

  it('Del (hold) trashes the selected entry; blocked entries cannot be trashed', async () => {
    c.move(1)
    scanReplies.push(
      status(HOME, [entry('proj', 5e8), entry('mnt', 4e8, true, { blocked: 'contains-mount' })])
    )
    action(c, 'du-open').handler!()
    await settle()
    const del = action(c, 'du-delete')
    expect(del.trigger).toBe('hold')
    expect(del.key).toBe('Delete')
    del.handler!()
    await settle()
    expect(calls.find((x) => x.channel === 'trash')?.payload).toEqual({ path: `${HOME}/proj` })
    // The entry is gone from the list right away.
    expect(c.rows.map((r) => r.kind === 'entry' && r.entry.name)).toEqual(['mnt'])
    expect(active(c, 'du-delete')).toBe(false)
  })

  it('Tab cycles folder → largest → reclaimable → folder', async () => {
    c.move(1)
    scanReplies.push(status(HOME, [entry('proj', 5e8)]))
    action(c, 'du-open').handler!()
    await settle()
    action(c, 'du-tab').handler!()
    await settle()
    expect(c.state.view).toBe('largest')
    expect(calls.find((x) => x.channel === 'largest')?.payload).toEqual({ path: HOME })
    action(c, 'du-tab').handler!()
    await settle()
    expect(c.state.view).toBe('reclaimable')
    action(c, 'du-tab').handler!()
    expect(c.state.view).toBe('folder')
  })

  it('reclaimable: Del runs the clean-up, Shift+Del the stronger one, Enter shows items', async () => {
    action(c, 'du-open').handler!()
    await settle()
    expect(c.state.view).toBe('reclaimable')
    expect(c.rows.map((r) => r.kind === 'candidate' && r.view.id)).toEqual([
      'docker',
      'user-caches',
    ])
    action(c, 'du-delete').handler!()
    await settle()
    expect(calls.find((x) => x.channel === 'cleanup')?.payload).toEqual({ id: 'docker' })
    action(c, 'du-delete-alt').handler!()
    await settle()
    expect(calls.filter((x) => x.channel === 'cleanup')[1].payload).toEqual({
      id: 'docker',
      alt: true,
    })

    c.move(1)
    action(c, 'du-open').handler!()
    expect(c.state.view).toBe('items')
    action(c, 'du-delete').handler!()
    await settle()
    expect(calls.filter((x) => x.channel === 'cleanup').at(-1)?.payload).toEqual({
      id: 'user-caches',
      items: [`${HOME}/.cache/a`],
    })
  })

  it('the query filters the list by name', async () => {
    c.move(1)
    scanReplies.push(status(HOME, [entry('proj', 5e8), entry('Videos', 4e8)]))
    action(c, 'du-open').handler!()
    await settle()
    c.setQuery('vid')
    expect(c.rows.map((r) => r.kind === 'entry' && r.entry.name)).toEqual(['Videos'])
  })

  it('Del (hold) detail shows the full command; many paths become a list', () => {
    const single = c.detailRows({
      kind: 'candidate',
      key: 'cand:docker',
      name: 'Docker',
      view: CANDS.candidates[0]!,
    })
    expect(single.find((r) => r.label === 'Del (hold)')?.value).toBe('docker system prune -f')

    const paths = [`${HOME}/.cache/a`, `${HOME}/.cache/b`, `${HOME}/old/node_modules`]
    const multi = c.detailRows({
      kind: 'candidate',
      key: 'cand:user-caches',
      name: 'App caches',
      view: {
        id: 'user-caches',
        bytes: 3e9,
        items: [],
        plan: {
          kind: 'trash',
          paths,
          display: `gio trash -- ${paths.join(' ')}`,
        },
        perItem: true,
      },
    })
    const cmdAt = multi.findIndex((r) => r.label === 'Del (hold)')
    expect(multi.slice(cmdAt, cmdAt + 4)).toEqual([
      { label: 'Del (hold)', value: 'gio trash --' },
      { label: '', value: '~/.cache/a' },
      { label: '', value: '~/.cache/b' },
      { label: '', value: '~/old/node_modules' },
    ])
  })

  it('closing the tool stops every scan', async () => {
    c.disconnect()
    await settle()
    expect(channels()).toContain('stop')
  })
})
