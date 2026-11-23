import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fsPromises from 'fs/promises'
import os from 'os'
import {
  buildFsApi,
  READ_MANY_DEFAULT_BYTES,
  READ_MANY_MAX_BYTES,
  READ_MANY_MAX_PATHS,
} from './proxy-fs.ts'

describe('buildFsApi', () => {
  let checkPermission: ReturnType<typeof vi.fn>
  let callHost: ReturnType<typeof vi.fn>
  let api: ReturnType<typeof buildFsApi>

  beforeEach(() => {
    checkPermission = vi.fn()
    callHost = vi.fn().mockResolvedValue('host-result')
    api = buildFsApi(checkPermission, callHost)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('fileExists checks permission and delegates to callHost', async () => {
    const result = await api.fileExists('/tmp/foo')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.fileExists')
    expect(callHost).toHaveBeenCalledWith('fs:fileExists', '/tmp/foo')
    expect(result).toBe('host-result')
  })

  it('cacheDir checks permission and asks the host for the extension cache dir', async () => {
    callHost.mockResolvedValue('/cache/nuxy/ext/com.x')
    const result = await api.cacheDir()
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.cacheDir')
    expect(callHost).toHaveBeenCalledWith('fs:cacheDir', undefined)
    expect(result).toBe('/cache/nuxy/ext/com.x')
  })

  it('readDir checks permission and maps dirent entries', async () => {
    vi.spyOn(fsPromises, 'readdir').mockResolvedValue([
      { name: 'a.txt', isDirectory: () => false },
      { name: 'sub', isDirectory: () => true },
    ] as never)

    const entries = await api.readDir('/tmp')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.readDir')
    expect(entries).toEqual([
      { name: 'a.txt', isDir: false },
      { name: 'sub', isDir: true },
    ])
  })

  it('readFile checks permission and reads as utf8', async () => {
    vi.spyOn(fsPromises, 'readFile').mockResolvedValue('contents' as never)
    const result = await api.readFile('/tmp/foo.txt')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.readFile')
    expect(fsPromises.readFile).toHaveBeenCalledWith('/tmp/foo.txt', 'utf8')
    expect(result).toBe('contents')
  })

  it('readFileBinary checks permission and returns a Uint8Array', async () => {
    vi.spyOn(fsPromises, 'readFile').mockResolvedValue(Buffer.from([1, 2, 3]) as never)
    const result = await api.readFileBinary('/tmp/foo.bin')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.readFileBinary')
    expect(result).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('writeFile checks permission and writes string data as-is', async () => {
    vi.spyOn(fsPromises, 'writeFile').mockResolvedValue(undefined)
    await api.writeFile('/tmp/foo.txt', 'hello')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.writeFile')
    expect(fsPromises.writeFile).toHaveBeenCalledWith('/tmp/foo.txt', 'hello')
  })

  it('writeFile converts Uint8Array data to a Buffer', async () => {
    vi.spyOn(fsPromises, 'writeFile').mockResolvedValue(undefined)
    const data = new Uint8Array([4, 5, 6])
    await api.writeFile('/tmp/foo.bin', data)
    const [, written] = vi.mocked(fsPromises.writeFile).mock.calls[0]
    expect(Buffer.isBuffer(written)).toBe(true)
    expect(Array.from(written as Buffer)).toEqual([4, 5, 6])
  })

  it('mkdir checks permission and resolves to undefined', async () => {
    vi.spyOn(fsPromises, 'mkdir').mockResolvedValue(undefined)
    const result = await api.mkdir('/tmp/dir', { recursive: true })
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.mkdir')
    expect(fsPromises.mkdir).toHaveBeenCalledWith('/tmp/dir', { recursive: true })
    expect(result).toBeUndefined()
  })

  it('rename checks permission and delegates to fs.rename', async () => {
    vi.spyOn(fsPromises, 'rename').mockResolvedValue(undefined)
    await api.rename('/tmp/a', '/tmp/b')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.rename')
    expect(fsPromises.rename).toHaveBeenCalledWith('/tmp/a', '/tmp/b')
  })

  it('rm checks permission and unlinks the file', async () => {
    vi.spyOn(fsPromises, 'unlink').mockResolvedValue(undefined)
    await api.rm('/tmp/a')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.rm')
    expect(fsPromises.unlink).toHaveBeenCalledWith('/tmp/a')
  })

  it('stat checks permission and maps Stats to the public shape', async () => {
    vi.spyOn(fsPromises, 'stat').mockResolvedValue({
      isDirectory: () => true,
      size: 1024,
      mtimeMs: 12345,
    } as never)
    const result = await api.stat('/tmp/dir')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.stat')
    expect(result).toEqual({ isDir: true, size: 1024, mtimeMs: 12345 })
  })

  it('homedir checks permission and returns os.homedir()', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/test')
    expect(api.homedir()).toBe('/home/test')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.homedir')
  })

  it('tmpdir checks permission and returns os.tmpdir()', () => {
    vi.spyOn(os, 'tmpdir').mockReturnValue('/tmp')
    expect(api.tmpdir()).toBe('/tmp')
    expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.tmpdir')
  })

  it('throws and never calls fs when checkPermission rejects', () => {
    checkPermission.mockImplementation(() => {
      throw new Error('Permission Denied')
    })
    const readFileSpy = vi.spyOn(fsPromises, 'readFile')
    expect(() => api.readFile('/tmp/foo.txt')).toThrow('Permission Denied')
    expect(readFileSpy).not.toHaveBeenCalled()
  })

  describe('owner-only files (real fs)', () => {
    let dir: string

    beforeEach(async () => {
      dir = await fsPromises.mkdtemp(`${os.tmpdir()}/proxy-fs-test-`)
    })

    afterEach(async () => {
      await fsPromises.rm(dir, { recursive: true, force: true })
    })

    const modeOf = async (p: string) => (await fsPromises.stat(p)).mode & 0o777

    it('writeFile applies { mode } to a new file', async () => {
      await api.writeFile(`${dir}/secret.txt`, 'x', { mode: 0o600 })
      expect(await modeOf(`${dir}/secret.txt`)).toBe(0o600)
    })

    it('writeFile with { mode } tightens an existing file', async () => {
      await fsPromises.writeFile(`${dir}/old.txt`, 'x', { mode: 0o644 })
      await api.writeFile(`${dir}/old.txt`, 'y', { mode: 0o600 })
      expect(await modeOf(`${dir}/old.txt`)).toBe(0o600)
      expect(await fsPromises.readFile(`${dir}/old.txt`, 'utf8')).toBe('y')
    })

    it('mkdir passes { mode }', async () => {
      await api.mkdir(`${dir}/sub`, { mode: 0o700 })
      expect(await modeOf(`${dir}/sub`)).toBe(0o700)
    })

    it('mkdtemp creates a unique 0700 directory under the system temp dir', async () => {
      const a = await api.mkdtemp('nuxy-test-')
      const b = await api.mkdtemp('nuxy-test-')
      try {
        expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.mkdtemp')
        expect(a).not.toBe(b)
        expect(a.startsWith(`${os.tmpdir()}/nuxy-test-`)).toBe(true)
        expect(await modeOf(a)).toBe(0o700)
      } finally {
        await fsPromises.rmdir(a)
        await fsPromises.rmdir(b)
      }
    })

    it('mkdtemp rejects a prefix with a path separator', async () => {
      await expect(api.mkdtemp('../evil-')).rejects.toThrow(/prefix/)
    })

    it('rmdir removes an empty directory only', async () => {
      await fsPromises.mkdir(`${dir}/empty`)
      await api.rmdir(`${dir}/empty`)
      expect(await api.fileExists).toBeDefined()
      await expect(fsPromises.stat(`${dir}/empty`)).rejects.toThrow()
      await fsPromises.mkdir(`${dir}/full`)
      await fsPromises.writeFile(`${dir}/full/f`, 'x')
      await expect(api.rmdir(`${dir}/full`)).rejects.toThrow()
      expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.rmdir')
    })
  })

  describe('readMany (real fs)', () => {
    let dir: string

    beforeEach(async () => {
      dir = await fsPromises.mkdtemp(`${os.tmpdir()}/proxy-fs-many-`)
    })

    afterEach(async () => {
      await fsPromises.rm(dir, { recursive: true, force: true })
    })

    it('checks the fs permission and reads every path in order, without a host call', async () => {
      await fsPromises.writeFile(`${dir}/a`, 'alpha')
      await fsPromises.writeFile(`${dir}/b`, 'beta')
      const res = await api.readMany([`${dir}/b`, `${dir}/a`])
      expect(checkPermission).toHaveBeenCalledWith('fs', 'core.fs.readMany')
      expect(res).toEqual([
        { path: `${dir}/b`, content: 'beta' },
        { path: `${dir}/a`, content: 'alpha' },
      ])
      expect(callHost).not.toHaveBeenCalled()
    })

    it('reports an error per path instead of failing the whole call', async () => {
      await fsPromises.writeFile(`${dir}/ok`, 'fine')
      await fsPromises.mkdir(`${dir}/sub`)
      const res = await api.readMany([`${dir}/missing`, `${dir}/ok`, `${dir}/sub`])
      expect(res[0]).toEqual({ path: `${dir}/missing`, content: null, error: 'ENOENT' })
      expect(res[1]).toEqual({ path: `${dir}/ok`, content: 'fine' })
      expect(res[2]).toMatchObject({ path: `${dir}/sub`, content: null, error: 'EISDIR' })
    })

    it('rejects a non-string or empty path per entry', async () => {
      const res = await api.readMany([42 as unknown as string, ''])
      expect(res).toEqual([
        { path: '42', content: null, error: 'EINVAL' },
        { path: '', content: null, error: 'EINVAL' },
      ])
    })

    it('cuts each file at maxBytes and marks it truncated', async () => {
      await fsPromises.writeFile(`${dir}/big`, 'x'.repeat(100))
      await fsPromises.writeFile(`${dir}/exact`, 'y'.repeat(10))
      const res = await api.readMany([`${dir}/big`, `${dir}/exact`], { maxBytes: 10 })
      expect(res[0]).toEqual({ path: `${dir}/big`, content: 'x'.repeat(10), truncated: true })
      expect(res[1]).toEqual({ path: `${dir}/exact`, content: 'y'.repeat(10) })
    })

    it('reads up to the default size, and never more than the hard cap', async () => {
      await fsPromises.writeFile(`${dir}/big`, 'z'.repeat(READ_MANY_DEFAULT_BYTES + 5))
      const [a] = await api.readMany([`${dir}/big`])
      expect(a.content).toHaveLength(READ_MANY_DEFAULT_BYTES)
      expect(a.truncated).toBe(true)
      await fsPromises.writeFile(`${dir}/huge`, 'z'.repeat(READ_MANY_MAX_BYTES + 5))
      const [b] = await api.readMany([`${dir}/huge`], { maxBytes: READ_MANY_MAX_BYTES * 4 })
      expect(b.content).toHaveLength(READ_MANY_MAX_BYTES)
      expect(b.truncated).toBe(true)
    })

    it('throws when given too many paths or not an array', async () => {
      const many = Array.from({ length: READ_MANY_MAX_PATHS + 1 }, (_, i) => `${dir}/${i}`)
      await expect(api.readMany(many)).rejects.toThrow(/at most/)
      await expect(api.readMany('nope' as unknown as string[])).rejects.toThrow(/array/)
    })

    it.runIf(process.platform === 'linux')(
      'reads /proc pseudo-files, whose size is 0',
      async () => {
        const [stat] = await api.readMany(['/proc/self/stat'])
        expect(stat.content).toMatch(new RegExp(`^${process.pid} \\(`))
      }
    )

    it('throws and reads nothing when checkPermission rejects', async () => {
      checkPermission.mockImplementation(() => {
        throw new Error('Permission Denied')
      })
      expect(() => api.readMany([`${dir}/a`])).toThrow('Permission Denied')
    })
  })
})
