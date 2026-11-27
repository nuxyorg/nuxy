import { describe, it, expect } from 'vitest'
import { diskSummary } from '../utils/summary.ts'
import type { Partition } from '../types.ts'

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key

const part = (target: string, used: number, size = 100e9): Partition => ({
  source: `/dev/${target.replace(/\//g, '') || 'root'}`,
  fstype: 'ext4',
  size,
  used,
  avail: size - used,
  target,
  sharedWith: [],
})

describe('diskSummary', () => {
  it('names the fullest partition, its free space and what can be reclaimed', () => {
    const s = diskSummary({
      partitions: [part('/', 50e9), part('/home', 91e9)],
      reclaimBytes: 14e9,
      at: 300,
      running: false,
      t,
    })
    expect(s).toEqual({
      toolId: 'com.nuxy.disk-usage',
      title: 'hub.title',
      headline: 'hub.headlineReclaim {"mount":"/home","pct":91,"free":"9 GB","reclaim":"14 GB"}',
      score: null,
      grade: 'average',
      running: false,
      finishedAt: 300,
    })
  })

  it('leaves out the reclaimable part when nothing is known to be reclaimable', () => {
    const s = diskSummary({
      partitions: [part('/', 10e9)],
      reclaimBytes: 0,
      at: 1,
      running: true,
      t,
    })
    expect(s.headline).toBe('hub.headline {"mount":"/","pct":10,"free":"90 GB"}')
    expect(s).toMatchObject({ grade: 'great', running: true })
  })

  it('grades by how full the fullest partition is', () => {
    const grade = (used: number) =>
      diskSummary({ partitions: [part('/', used)], reclaimBytes: 0, at: 1, running: false, t })
        .grade
    expect(grade(79e9)).toBe('great')
    expect(grade(80e9)).toBe('good')
    expect(grade(90e9)).toBe('average')
    expect(grade(95e9)).toBe('poor')
  })

  it('ignores removable and runtime mounts, and has no headline without partitions', () => {
    const removable = { ...part('/media/usb', 99e9), fstype: 'vfat' }
    const s = diskSummary({
      partitions: [removable, part('/run/user/1000/doc', 99e9)],
      reclaimBytes: 0,
      at: 1,
      running: false,
      t,
    })
    expect(s).toMatchObject({ headline: null, grade: null, finishedAt: null })
  })
})
