import { describe, it, expect } from 'vitest'
import { scoreResults } from '../utils/score.ts'
import { diagnose } from '../utils/diagnose.ts'
import type { CheckResult } from '../types.ts'
import { CHECK_IDS } from '../types.ts'

function allPass(): CheckResult[] {
  return CHECK_IDS.map((id) => ({ id, status: 'pass' as const, details: {} }))
}

describe('scoreResults', () => {
  it('scores all-pass as great', () => {
    const s = scoreResults(allPass())
    expect(s.overall).toBe(100)
    expect(s.grade).toBe('great')
  })

  it('pulls down hard on drive fail', () => {
    const results = allPass()
    const drives = results.find((r) => r.id === 'drives')!
    drives.status = 'fail'
    drives.details = { worstUsed: 99, warnings: 1 }
    const s = scoreResults(results)
    expect(s.overall).toBeLessThan(60)
    expect(['poor', 'average']).toContain(s.grade)
  })

  it('ignores skipped checks', () => {
    const results = allPass()
    for (const id of ['battery', 'fans', 'raid', 'ecc'] as const) {
      const row = results.find((r) => r.id === id)!
      row.status = 'skipped'
      row.reason = 'noHardware'
    }
    expect(scoreResults(results).overall).toBe(100)
  })
})

describe('diagnose', () => {
  it('picks driveFailing before capacity', () => {
    const results = allPass()
    results.find((r) => r.id === 'drives')!.status = 'fail'
    results.find((r) => r.id === 'capacity')!.status = 'warn'
    expect(diagnose(results).rule).toBe('driveFailing')
  })

  it('returns healthy when all pass', () => {
    expect(diagnose(allPass()).rule).toBe('healthy')
  })

  it('suggests Disk Usage for capacityTight', () => {
    const results = allPass()
    const cap = results.find((r) => r.id === 'capacity')!
    cap.status = 'warn'
    cap.details = { worstPct: 92, worstTarget: '/' }
    const v = diagnose(results)
    expect(v.rule).toBe('capacityTight')
    expect(v.nextStep).toEqual({
      kind: 'openTool',
      toolId: 'com.nuxy.disk-usage',
      query: '',
    })
  })
})
