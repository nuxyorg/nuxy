import { describe, it, expect } from 'vitest'
import { guardTrash, normalizePath, SYSTEM_PATHS, type GuardContext } from '../utils/guard.ts'

const ctx: GuardContext = {
  home: '/home/user',
  mounts: ['/', '/home', '/boot', '/home/user/mnt/usb', '/run/media/user/My Disk'],
}

describe('normalizePath', () => {
  it('resolves . and .., collapses slashes, strips a trailing slash', () => {
    expect(normalizePath('/home/user/./a//b/')).toBe('/home/user/a/b')
    expect(normalizePath('/home/user/a/../b')).toBe('/home/user/b')
    expect(normalizePath('/home/user/../../..')).toBe('/')
    expect(normalizePath('/')).toBe('/')
  })

  it('refuses relative paths and NUL bytes', () => {
    expect(normalizePath('home/user')).toBeNull()
    expect(normalizePath('')).toBeNull()
    expect(normalizePath('/home/user/a\0b')).toBeNull()
  })
})

describe('guardTrash', () => {
  it('allows ordinary files and folders inside $HOME', () => {
    expect(guardTrash('/home/user/proj/node_modules', ctx)).toBeNull()
    expect(guardTrash('/home/user/Downloads/old.iso', ctx)).toBeNull()
    expect(guardTrash('/home/user/.cache/thumbnails', ctx)).toBeNull()
  })

  it('never allows / or a system path', () => {
    expect(guardTrash('/', ctx)).toBe('root')
    for (const p of SYSTEM_PATHS) expect(guardTrash(p, ctx), p).not.toBeNull()
    expect(guardTrash('/usr', ctx)).toBe('system')
    expect(guardTrash('/etc', ctx)).toBe('system')
    expect(guardTrash('/boot', ctx)).toBe('system')
    expect(guardTrash('/var/lib', ctx)).toBe('system')
  })

  it('never allows anything outside $HOME', () => {
    expect(guardTrash('/usr/share/fonts/x.ttf', ctx)).toBe('outside-home')
    expect(guardTrash('/var/cache/pacman/pkg', ctx)).toBe('outside-home')
    expect(guardTrash('/tmp/x', ctx)).toBe('outside-home')
    expect(guardTrash('/home/other/file', ctx)).toBe('outside-home')
    expect(guardTrash('/home/username-lookalike/x', ctx)).toBe('outside-home')
  })

  it('never allows $HOME itself or its parents', () => {
    expect(guardTrash('/home/user', ctx)).toBe('home')
    expect(guardTrash('/home/user/', ctx)).toBe('home')
    expect(guardTrash('/home', ctx)).toBe('system')
  })

  it('sees through .. traversal', () => {
    expect(guardTrash('/home/user/../../usr', ctx)).toBe('system')
    expect(guardTrash('/home/user/proj/../..', ctx)).toBe('system')
    expect(guardTrash('/home/user/proj/..', ctx)).toBe('home')
    expect(guardTrash('/home/user/a/../.ssh', ctx)).toBe('home-protected')
  })

  it('never allows a mount point, or a folder that contains one', () => {
    expect(guardTrash('/home/user/mnt/usb', ctx)).toBe('mount')
    expect(guardTrash('/home/user/mnt', ctx)).toBe('contains-mount')
    expect(guardTrash('/home/user/mnt/usb/file', ctx)).toBeNull()
  })

  it('protects the folders a desktop session cannot live without', () => {
    for (const p of ['.ssh', '.gnupg', '.config', '.local', '.local/share', '.cache', '.nuxy']) {
      expect(guardTrash(`/home/user/${p}`, ctx), p).toBe('home-protected')
    }
    expect(guardTrash('/home/user/.config/app', ctx)).toBeNull()
  })

  it('never trashes the trash itself', () => {
    expect(guardTrash('/home/user/.local/share/Trash', ctx)).toBe('trash-dir')
    expect(guardTrash('/home/user/.local/share/Trash/files/x', ctx)).toBe('trash-dir')
  })

  it('refuses invalid input and a broken $HOME', () => {
    expect(guardTrash('relative/x', ctx)).toBe('invalid')
    expect(guardTrash('/home/user/x', { ...ctx, home: '/' })).toBe('invalid')
    expect(guardTrash('/x', { ...ctx, home: '' })).toBe('invalid')
  })

  it('follows symlinked parents into protected places', () => {
    // ~/sys -> /  : "/home/user/sys/usr" is really /usr.
    expect(guardTrash('/home/user/sys/usr', { ...ctx, realParent: '/' })).toBe('symlink')
    // ~/link -> /etc : "/home/user/link/passwd" is /etc/passwd.
    expect(guardTrash('/home/user/link/passwd', { ...ctx, realParent: '/etc' })).toBe('symlink')
    // ~/h -> ~ : "/home/user/h/.ssh" is ~/.ssh.
    expect(guardTrash('/home/user/h/.ssh', { ...ctx, realParent: '/home/user' })).toBe('symlink')
    // A real parent inside home is fine.
    expect(guardTrash('/home/user/p/x', { ...ctx, realParent: '/home/user/p' })).toBeNull()
  })

  it('accepts a home that is itself a symlink (/home -> /var/home)', () => {
    const c = { ...ctx, realHome: '/var/home/user', realParent: '/var/home/user/proj' }
    expect(guardTrash('/home/user/proj/node_modules', c)).toBeNull()
    expect(guardTrash('/home/user/proj', { ...c, realParent: '/var/home' })).toBe('symlink')
  })

  it('a symlink entry itself is trashed as a link (only parents are resolved)', () => {
    // ~/usr-link -> /usr: the parent is ~, the link is moved, not /usr.
    expect(guardTrash('/home/user/usr-link', { ...ctx, realParent: '/home/user' })).toBeNull()
  })
})
