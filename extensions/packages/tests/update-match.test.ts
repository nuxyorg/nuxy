// cspell:words günc güncelle GÜNCELLE güncelleme sistem yükselt
import { describe, it, expect } from 'vitest'
import { matchUpdateKinds } from '../utils/update-match.ts'

describe('matchUpdateKinds', () => {
  it.each([
    'update',
    'upgrade',
    'güncelle',
    'GÜNCELLE',
    'yükselt',
    'sistem güncelle',
    'upd',
    'günc',
  ])('"%s" offers all three kinds', (q) => {
    expect(matchUpdateKinds(q)).toEqual(['system', 'firmware', 'flatpak'])
  })

  it('also accepts the full phrase with a trailing word ("update system")', () => {
    expect(matchUpdateKinds('update system')).toEqual(['system', 'firmware', 'flatpak'])
    expect(matchUpdateKinds('güncelleme')).toEqual(['system', 'firmware', 'flatpak'])
  })

  it('narrows to firmware or flatpak for their own keywords', () => {
    expect(matchUpdateKinds('firmware')).toEqual(['firmware'])
    expect(matchUpdateKinds('fwupd')).toEqual(['firmware'])
    expect(matchUpdateKinds('flatpak')).toEqual(['flatpak'])
    expect(matchUpdateKinds('flat')).toEqual(['flatpak'])
  })

  it('ignores short and unrelated text', () => {
    expect(matchUpdateKinds('')).toEqual([])
    expect(matchUpdateKinds('up')).toEqual([])
    expect(matchUpdateKinds('firefox')).toEqual([])
    expect(matchUpdateKinds('sistem')).toEqual([])
    expect(matchUpdateKinds('updater-gui')).toEqual([])
  })
})
