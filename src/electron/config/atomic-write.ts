import { randomUUID } from 'crypto'
import fsPromises from 'fs/promises'
import path from 'path'

/**
 * Writes `data` to `filePath` so that a crash or power loss leaves either the
 * old file or the new one, never a truncated mix: the data goes to a temporary
 * file next to it, is flushed to disk, then renamed over the target (atomic on
 * the same filesystem). Concurrent writes each use their own temporary file;
 * the last rename wins.
 */
export async function writeFileAtomic(filePath: string, data: string, mode: number): Promise<void> {
  const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  try {
    const handle = await fsPromises.open(tmp, 'w', mode)
    try {
      await handle.writeFile(data, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    // `open` applies the umask; the target must end up exactly `mode`.
    await fsPromises.chmod(tmp, mode).catch(() => {})
    await fsPromises.rename(tmp, filePath)
  } catch (err) {
    await fsPromises.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
  await syncDir(path.dirname(filePath))
}

/** Flushes a directory entry (the rename) to disk; not supported everywhere (e.g. Windows). */
async function syncDir(dir: string): Promise<void> {
  try {
    const handle = await fsPromises.open(dir, 'r')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch {
    // Best effort: the file content itself is already durable.
  }
}
