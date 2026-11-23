import fs from 'fs'
import fsPromises from 'fs/promises'
import os from 'os'
import path from 'path'
import type { CoreContext, ReadManyEntry } from '@nuxyorg/core'
import { HostChannel } from '@nuxyorg/core'

/** Most paths one `core.fs.readMany` call takes. */
export const READ_MANY_MAX_PATHS = 4096
/** Bytes read per file when the caller gives no `maxBytes`. */
export const READ_MANY_DEFAULT_BYTES = 64 * 1024
/** Hard cap on `maxBytes`. */
export const READ_MANY_MAX_BYTES = 1024 * 1024

/**
 * Reads at most `max` bytes of one file into `buf`. Works for `/proc` and `/sys`
 * pseudo-files, which report size 0 and must be read until EOF.
 */
function readCapped(file: string, buf: Buffer, max: number): ReadManyEntry {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    let n = 0
    while (n < max) {
      const k = fs.readSync(fd, buf, n, max - n, null)
      if (k <= 0) break
      n += k
    }
    const content = buf.toString('utf8', 0, n)
    if (n < max) return { path: file, content }
    // Full buffer: one more byte tells a file of exactly `max` bytes from a longer one.
    const more = fs.readSync(fd, buf, max, 1, null)
    return more > 0 ? { path: file, content, truncated: true } : { path: file, content }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    return { path: file, content: null, error: typeof code === 'string' ? code : 'EIO' }
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

/**
 * `core.fs.readMany`: many small files in one call, read synchronously in the extension's
 * own worker thread. Nothing goes through the main process, so a monitor reading `/proc`
 * every second never stalls the window.
 */
function readMany(paths: unknown, opts?: { maxBytes?: number }): Promise<ReadManyEntry[]> {
  if (!Array.isArray(paths)) {
    return Promise.reject(new Error('core.fs.readMany: paths must be an array'))
  }
  if (paths.length > READ_MANY_MAX_PATHS) {
    return Promise.reject(
      new Error(`core.fs.readMany: at most ${READ_MANY_MAX_PATHS} paths per call`)
    )
  }
  const asked = Number(opts?.maxBytes)
  const max =
    Number.isFinite(asked) && asked > 0
      ? Math.min(Math.floor(asked), READ_MANY_MAX_BYTES)
      : READ_MANY_DEFAULT_BYTES
  const buf = Buffer.allocUnsafe(max + 1)
  return Promise.resolve(
    paths.map((p) =>
      typeof p === 'string' && p !== ''
        ? readCapped(p, buf, max)
        : { path: String(p), content: null, error: 'EINVAL' }
    )
  )
}

export function buildFsApi(
  checkPermission: (permission: string, apiName: string) => void,
  callHost: (channel: string, payload?: unknown) => Promise<unknown>
): CoreContext['fs'] {
  return {
    fileExists: (p: string) => {
      checkPermission('fs', 'core.fs.fileExists')
      return callHost(HostChannel.FS_FILE_EXISTS, p) as Promise<boolean>
    },
    readDir: async (p: string) => {
      checkPermission('fs', 'core.fs.readDir')
      const entries = await fsPromises.readdir(p, { withFileTypes: true })
      return entries.map((e) => ({ name: e.name, isDir: e.isDirectory() }))
    },
    readFile: (p: string) => {
      checkPermission('fs', 'core.fs.readFile')
      return fsPromises.readFile(p, 'utf8')
    },
    readMany: (paths: string[], opts?: { maxBytes?: number }) => {
      checkPermission('fs', 'core.fs.readMany')
      return readMany(paths, opts)
    },
    readFileBinary: (p: string) => {
      checkPermission('fs', 'core.fs.readFileBinary')
      return fsPromises.readFile(p).then((buf) => new Uint8Array(buf))
    },
    writeFile: async (p: string, data: string | Uint8Array, opts?: { mode?: number }) => {
      checkPermission('fs', 'core.fs.writeFile')
      const body = data instanceof Uint8Array ? Buffer.from(data) : data
      if (opts?.mode === undefined) return fsPromises.writeFile(p, body)
      await fsPromises.writeFile(p, body, { mode: opts.mode })
      // `mode` only applies when the file is created: tighten an existing one too.
      await fsPromises.chmod(p, opts.mode)
    },
    mkdir: (p: string, opts?: { recursive?: boolean; mode?: number }) => {
      checkPermission('fs', 'core.fs.mkdir')
      return fsPromises.mkdir(p, opts).then(() => {})
    },
    mkdtemp: async (prefix: string) => {
      checkPermission('fs', 'core.fs.mkdtemp')
      if (!/^[A-Za-z0-9._-]+$/.test(prefix) || prefix.startsWith('.')) {
        throw new Error(`core.fs.mkdtemp: invalid prefix "${prefix}"`)
      }
      // Node creates it with mode 0700.
      return fsPromises.mkdtemp(path.join(os.tmpdir(), prefix))
    },
    rmdir: (p: string) => {
      checkPermission('fs', 'core.fs.rmdir')
      return fsPromises.rmdir(p)
    },
    rename: (src: string, dest: string) => {
      checkPermission('fs', 'core.fs.rename')
      return fsPromises.rename(src, dest)
    },
    rm: (p: string) => {
      checkPermission('fs', 'core.fs.rm')
      return fsPromises.unlink(p)
    },
    stat: async (p: string) => {
      checkPermission('fs', 'core.fs.stat')
      const s = await fsPromises.stat(p)
      return { isDir: s.isDirectory(), size: s.size, mtimeMs: s.mtimeMs }
    },
    homedir: () => {
      checkPermission('fs', 'core.fs.homedir')
      return os.homedir()
    },
    tmpdir: () => {
      checkPermission('fs', 'core.fs.tmpdir')
      return os.tmpdir()
    },
    cacheDir: () => {
      checkPermission('fs', 'core.fs.cacheDir')
      return callHost(HostChannel.FS_CACHE_DIR, undefined) as Promise<string>
    },
  }
}
