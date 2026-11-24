import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { flattenTranslations } from '@nuxyorg/core'
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'
import { CANDIDATES } from '../utils/candidates/index.ts'
import type { GuardReason } from '../types.ts'

const GUARD_REASONS: GuardReason[] = [
  'invalid',
  'root',
  'system',
  'home',
  'outside-home',
  'mount',
  'contains-mount',
  'home-protected',
  'trash-dir',
  'symlink',
]

const flat = (o: object) => flattenTranslations(o as any) as Record<string, string>

describe('disk-usage locales', () => {
  const keys = (o: object) => Object.keys(flat(o)).sort()

  it('tr and ja have every English key', () => {
    expect(keys(tr)).toEqual(keys(en))
    expect(keys(ja)).toEqual(keys(en))
  })

  it('keeps the placeholders of each English string', () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    for (const other of [tr, ja]) {
      const f = flat(other)
      for (const [k, v] of Object.entries(flat(en))) expect(vars(f[k]), k).toEqual(vars(v))
    }
  })

  it('every candidate and every guard reason has its text', () => {
    const f = flat(en)
    for (const c of CANDIDATES) {
      for (const part of ['title', 'what', 'cost'])
        expect(f, c.id).toHaveProperty([`candidate.${c.id}.${part}`])
    }
    for (const r of GUARD_REASONS) expect(f).toHaveProperty([`blocked.${r}`])
  })

  it('every literal key the code translates exists', () => {
    const f = flat(en)
    const src = ['controller.ts', 'nuxy-tool-disk-usage.ts', 'backend.ts']
      .map((name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'))
      .join('\n')
    const used = [...src.matchAll(/\bt\('([\w.-]+)'/g)].map((m) => m[1])
    expect(used.length).toBeGreaterThan(20)
    expect(used.filter((k) => !(k in f))).toEqual([])
  })
})
