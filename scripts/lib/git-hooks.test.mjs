import { describe, expect, it } from 'vitest'
import { HOOKS_PATH, hooksPathAction } from './git-hooks.mjs'

describe('hooksPathAction', () => {
  it('sets core.hooksPath in a git checkout without one', () => {
    expect(hooksPathAction({ isGitRepo: true, current: '' })).toBe('set')
  })

  it('does nothing when the repo already points at the tracked hooks', () => {
    expect(hooksPathAction({ isGitRepo: true, current: HOOKS_PATH })).toBe('ok')
  })

  it('keeps a hooks path the developer chose themselves', () => {
    expect(hooksPathAction({ isGitRepo: true, current: '.husky' })).toBe('custom')
  })

  it('replaces a path that only names the default .git/hooks folder', () => {
    expect(hooksPathAction({ isGitRepo: true, current: '.git/hooks' })).toBe('set')
    expect(hooksPathAction({ isGitRepo: true, current: '/home/me/nuxy/.git/hooks' })).toBe('set')
    expect(hooksPathAction({ isGitRepo: true, current: '/home/me/nuxy/.git/hooks/' })).toBe('set')
  })

  it('skips outside a git checkout (tarball install, CI artifact)', () => {
    expect(hooksPathAction({ isGitRepo: false, current: '' })).toBe('skip')
  })
})

describe('HOOKS_PATH', () => {
  it('is the tracked .githooks folder', () => {
    expect(HOOKS_PATH).toBe('.githooks')
  })
})
