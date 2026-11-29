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
      setOmniBarLoading: vi.fn(),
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

  it('list focus rule: no row is selected until ↓; ↑ on the first row or typing gives focus back', () => {
    const omni = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    expect(c.selected).toBeNull()
    expect(active(c, 'du-open')).toBe(false)
    c.move(1)
    expect(c.selectedIndex).toBe(0)
    expect(omni).toHaveBeenLastCalledWith('hide')
    c.move(-1)
    expect(c.selected).toBeNull()
    expect(omni).toHaveBeenLastCalledWith('show')
    c.move(1)
    c.setQuery('h')
    expect(c.selected).toBeNull()
    expect(omni).toHaveBeenLastCalledWith('show')
  })

  it('Enter on the home row scans it and opens folders; Backspace walks back up and out', async () => {
    c.move(1)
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

    action(c, 'du-back-backspace').handler!()
    await settle()
    expect(c.state.path).toBe(HOME)
    action(c, 'du-back-backspace').handler!()
    expect(c.state.view).toBe('home')
  })

  it('← / → no longer walk the tree: → focuses a scrolling right panel, ← / Esc return', () => {
    const tree = all(c).filter(
      (a) => (a.key === 'ArrowRight' || a.key === 'ArrowLeft') && /open|back/.test(a.id ?? '')
    )
    expect(tree).toEqual([])
    const el = { scrollHeight: 100, clientHeight: 200, scrollTop: 0 } as unknown as HTMLElement
    c.setDetailEl(el)
    const right = () => action(c, 'du-focus-detail-arrow')
    expect(right().key).toBe('ArrowRight')
    expect(right().activeOn?.()).toBe(false)
    ;(el as unknown as { scrollHeight: number }).scrollHeight = 900
    c.detailPanel.sync()
    expect(right().activeOn?.()).toBe(true)
    right().handler!()
    expect(c.state.detailFocused).toBe(true)
    expect(action(c, 'du-nav-pos').activeOn?.()).toBe(false)
    expect(action(c, 'du-scroll-pos').activeOn?.()).toBe(true)
    // Enter keeps opening rows: it never focuses the panel here.
    expect(all(c).some((a) => a.id === 'du-focus-detail')).toBe(false)
    action(c, 'du-escape').handler!()
    expect(c.state.detailFocused).toBe(false)
    expect(action(c, 'du-nav-pos').activeOn?.()).toBe(true)
  })

  it('polls a running scan until it is done; Esc cancels it', async () => {
    c.move(1)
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

  it('a running scan shows the omnibar spinner, not a breadcrumb; done clears it', async () => {
    const setLoading = window.core!.shell!.setOmniBarLoading as ReturnType<typeof vi.fn>
    setLoading.mockClear()
    c.move(1)
    c.move(1)
    scanReplies.push(status(HOME, [], 'running'))
    action(c, 'du-open').handler!()
    await settle()
    expect(setLoading).toHaveBeenLastCalledWith(true)
    expect(action(c, 'du-cancel').breadcrumb).toEqual([])
    statusReplies.push(status(HOME, [entry('big', 9e9)], 'done'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(setLoading).toHaveBeenLastCalledWith(false)
  })

  it('Esc breadcrumb names the sub-view: Largest files', async () => {
    c.move(1)
    action(c, 'du-open').handler!()
    await settle()
    c.showLargest()
    await settle()
    expect(action(c, 'du-escape-back').breadcrumb).toEqual(['Largest files'])
  })

  it('Del (hold) trashes the selected entry; blocked entries cannot be trashed', async () => {
    c.move(1)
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

  it('no Tab key: Ctrl+K offers "Show largest files" and "Show reclaimable" in a folder', async () => {
    expect(all(c).some((a) => a.key === 'Tab')).toBe(false)
    // Partitions: the top row already opens Reclaimable, nothing in the menu.
    expect(action(c, 'du-show-largest').showInMenu).toBe(false)
    expect(action(c, 'du-show-reclaimable').showInMenu).toBe(false)
    c.move(1)
    c.move(1)
    scanReplies.push(status(HOME, [entry('proj', 5e8)]))
    action(c, 'du-open').handler!()
    await settle()
    const largest = action(c, 'du-show-largest')
    expect(largest.key).toBeUndefined()
    expect(largest.showInMenu).toBe(true)
    expect(largest.label).toBe(c.t.t('actions.showLargest'))
    largest.handler!()
    await settle()
    expect(c.state.view).toBe('largest')
    expect(calls.find((x) => x.channel === 'largest')?.payload).toEqual({ path: HOME })
    expect(action(c, 'du-show-largest').showInMenu).toBe(false)
    action(c, 'du-back-backspace').handler!()
    expect(c.state.view).toBe('folder')
    action(c, 'du-show-reclaimable').handler!()
    await settle()
    expect(c.state.view).toBe('reclaimable')
    expect(action(c, 'du-show-reclaimable').showInMenu).toBe(false)
  })

  it('Esc in Reclaimable / Items / Largest goes back one view; not on partitions or a folder', async () => {
    const escBack = () => action(c, 'du-escape-back')
    expect(escBack().key).toBe('Escape')
    expect(escBack().activeOn?.()).toBe(false)
    c.move(1)
    action(c, 'du-open').handler!()
    await settle()
    expect(c.state.view).toBe('reclaimable')
    expect(escBack().activeOn?.()).toBe(true)
    c.move(1)
    action(c, 'du-open').handler!()
    expect(c.state.view).toBe('items')
    escBack().handler!()
    expect(c.state.view).toBe('reclaimable')
    escBack().handler!()
    expect(c.state.view).toBe('home')
    expect(escBack().activeOn?.()).toBe(false)
    c.move(1)
    scanReplies.push(status(HOME, [entry('proj', 5e8)]))
    action(c, 'du-open').handler!()
    await settle()
    expect(c.state.view).toBe('folder')
    expect(escBack().activeOn?.()).toBe(false)
    action(c, 'du-show-largest').handler!()
    await settle()
    expect(escBack().activeOn?.()).toBe(true)
    escBack().handler!()
    expect(c.state.view).toBe('folder')
  })

  it('the right panel never uses PgUp/PgDn', () => {
    expect(all(c).some((a) => a.key === 'PageUp' || a.key === 'PageDown')).toBe(false)
  })

  it('reclaimable: Del runs the clean-up, Shift+Del the stronger one, Enter shows items', async () => {
    c.move(1)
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

  it('partition details: used as df counts it, and the root-reserved space', () => {
    const partition = {
      source: '/dev/nvme0n1p7',
      fstype: 'ext4',
      size: 853412118528,
      used: 772737372160,
      avail: 37248548864,
      target: '/home',
      sharedWith: [],
    }
    const rows = c.detailRows({ kind: 'partition', key: 'part:/home', partition } as never)
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]))
    expect(byLabel.Used).toBe('773 GB (96 %)')
    expect(byLabel['Reserved for root']).toBe('43.4 GB · only root can write here')
  })

  it('scan age and partial note sit in the right panel, not the header or alerts', async () => {
    const now = Date.now()
    vi.setSystemTime(now)
    c.move(1)
    c.move(1)
    const scanned = status(HOME, [entry('proj', 5e8)])
    scanned.cachedAt = now - 2 * 60 * 1000
    scanned.partial = true
    scanReplies.push(scanned)
    action(c, 'du-open').handler!()
    await settle()

    expect(c.headerText).toBe('')
    expect(c.listFooterLines()).toEqual(['~ · 500 MB'])
    expect(c.notices.map((n) => n.text)).not.toContain(c.t.t('scan.partial'))
    expect(c.scanDetailNotes()).toEqual([
      c.t.t('header.scanned', { age: c.t.t('age.min', { n: 2 }) }),
      c.t.t('scan.partial'),
    ])
  })

  it('path/size and live reading sit together in the left-panel footer', async () => {
    c.move(1)
    c.move(1)
    const running = status(HOME, [], 'running')
    running.current = `${HOME}/.swiftpm/toolset`
    scanReplies.push(running)
    action(c, 'du-open').handler!()
    await settle()

    expect(c.headerText).toBe('')
    expect(c.listFooterLines()).toEqual([
      '~ · 0 B',
      c.t.t('header.reading', { path: '~/.swiftpm/toolset' }),
    ])
  })
})
