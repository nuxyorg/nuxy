import fsPromises from 'fs/promises'
import os from 'os'
import path from 'path'
import type { CoreContext } from '@nuxyorg/core'
import { HostChannel } from '@nuxyorg/core'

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
