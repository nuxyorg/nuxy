// cspell:words drwxr rwsr rwxr rwxrwxrwt
import { describe, it, expect } from 'vitest'
import { chmodKind, applyChmod } from '../utils/kinds/chmod.ts'
import { find, ids, value } from './helpers.ts'

describe('chmod kind', () => {
  it('scores symbolic 0.95, changes 0.8, common octal modes 0.78, other octal 0.55', () => {
    expect(chmodKind.detect('rwxr-xr-x')).toBe(0.95)
    expect(chmodKind.detect('-rw-r--r--')).toBe(0.95)
    expect(chmodKind.detect('drwxr-xr-x')).toBe(0.95)
    expect(chmodKind.detect('u+x')).toBe(0.8)
    expect(chmodKind.detect('go-w,u=rwx')).toBe(0.8)
    expect(chmodKind.detect('755')).toBe(0.78)
    expect(chmodKind.detect('0644')).toBe(0.78)
    expect(chmodKind.detect('404')).toBe(0.55)
    expect(chmodKind.detect('789')).toBe(0)
    expect(chmodKind.detect('rwx')).toBe(0)
  })

  it('converts octal to symbolic and says who can do what', async () => {
    expect(ids(chmodKind, '755')).toEqual(['symbolic', 'owner', 'group', 'others', 'command'])
    expect(await value(chmodKind, '755', 'symbolic')).toBe('rwxr-xr-x')
    expect(await value(chmodKind, '755', 'owner')).toBe('read, write, execute')
    expect(await value(chmodKind, '755', 'group')).toBe('read, execute')
    expect(await value(chmodKind, '600', 'others')).toBe('nothing')
    expect(await value(chmodKind, '755', 'command')).toBe('chmod 755 <file>')
  })

  it('handles special bits', async () => {
    expect(await value(chmodKind, '4755', 'symbolic')).toBe('rwsr-xr-x')
    expect(await value(chmodKind, '1777', 'symbolic')).toBe('rwxrwxrwt')
    expect(await value(chmodKind, '2644', 'symbolic')).toBe('rw-r-Sr--')
    expect(await value(chmodKind, '4755', 'special')).toBe('setuid')
  })

  it('converts symbolic to octal (inline)', async () => {
    expect(find(chmodKind, 'rwxr-xr-x', 'octal').inline).toBe(true)
    expect(await value(chmodKind, 'rwxr-xr-x', 'octal')).toBe('755')
    expect(await value(chmodKind, '-rw-r--r--', 'octal')).toBe('644')
    expect(await value(chmodKind, 'rwsr-xr-x', 'octal')).toBe('4755')
    expect(await value(chmodKind, 'rwxrwxrwt', 'octal')).toBe('1777')
  })

  it('explains a change and applies it to common modes', async () => {
    expect(ids(chmodKind, 'u+x')).toEqual(['explain', 'applied:644', 'applied:755'])
    expect(await value(chmodKind, 'u+x', 'explain')).toBe('Adds execute for owner')
    expect(await value(chmodKind, 'go-w', 'explain')).toBe('Removes write from group, others')
    expect(await value(chmodKind, 'a=r', 'explain')).toBe('Sets everyone to exactly read')
    expect(await value(chmodKind, 'u+x', 'applied:644')).toBe('744 (rwxr--r--)')
    expect(find(chmodKind, 'u+x', 'applied:644').label).toBe('Applied to 644')
  })

  it('applyChmod', () => {
    expect(applyChmod(0o644, 'u+x')).toBe(0o744)
    expect(applyChmod(0o777, 'go-w')).toBe(0o755)
    expect(applyChmod(0o644, '+x')).toBe(0o755)
    expect(applyChmod(0o755, 'o=')).toBe(0o750)
    expect(applyChmod(0o644, 'u=rwx,g-r')).toBe(0o704)
  })
})
