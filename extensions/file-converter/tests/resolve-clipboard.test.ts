import { describe, it, expect } from 'vitest'
import {
  mergePaths,
  parsePathFromText,
  parsePathsFromText,
  pickExistingPath,
  pickExistingPaths,
} from '../utils/resolve-clipboard.ts'
import { basenameOf, dirnameOf, siblingOutputPath, uniquePath } from '../utils/save.ts'

describe('parsePathFromText', () => {
  const home = '/home/user'

  it('accepts absolute paths', () => {
    expect(parsePathFromText('/tmp/a.png', home)).toBe('/tmp/a.png')
    expect(parsePathFromText('  /tmp/a.png  ', home)).toBe('/tmp/a.png')
  })

  it('expands ~ and file://', () => {
    expect(parsePathFromText('~/Pictures/x.png', home)).toBe('/home/user/Pictures/x.png')
    expect(parsePathFromText('file:///tmp/x%20y.png', home)).toBe('/tmp/x y.png')
  })

  it('rejects multi-line or relative text', () => {
    expect(parsePathFromText('a/b.png', home)).toBeNull()
    expect(parsePathFromText('/a.png\n/b.png', home)).toBeNull()
    expect(parsePathFromText('hello', home)).toBeNull()
  })
})

describe('parsePathsFromText', () => {
  it('accepts one absolute path per line', () => {
    expect(parsePathsFromText('/a.png\n/b.png\n~/c.png', '/home/user')).toEqual([
      '/a.png',
      '/b.png',
      '/home/user/c.png',
    ])
  })

  it('rejects mixed prose', () => {
    expect(parsePathsFromText('/a.png\nhello', '/home/user')).toEqual([])
  })
})

describe('pickExistingPath', () => {
  it('returns the first existing path', async () => {
    const exists = async (p: string) => p === '/ok'
    expect(await pickExistingPath(['/missing', '/ok', '/also'], exists)).toBe('/ok')
    expect(await pickExistingPath(['/missing'], exists)).toBeNull()
  })

  it('returns every existing path and merges uniquely', async () => {
    const exists = async (p: string) => p === '/a' || p === '/c'
    expect(await pickExistingPaths(['/a', '/b', '/c'], exists)).toEqual(['/a', '/c'])
    expect(mergePaths(['/a', '/b'], ['/b', '/c'])).toEqual(['/a', '/b', '/c'])
  })
})

describe('save helpers', () => {
  it('dirname / basename / sibling', () => {
    expect(dirnameOf('/a/b/c.png')).toBe('/a/b')
    expect(basenameOf('/a/b/c.png')).toBe('c.png')
    expect(siblingOutputPath('/a/b/c.png', 'jpg')).toBe('/a/b/c.jpg')
  })

  it('uniquePath increments until free', async () => {
    const taken = new Set(['/a/b.png', '/a/b-2.png'])
    const exists = async (p: string) => taken.has(p)
    expect(await uniquePath('/a/b.png', exists)).toBe('/a/b-3.png')
  })
})
