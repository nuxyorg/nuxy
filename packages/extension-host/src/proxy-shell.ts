import { execFile, spawn as nodeSpawn } from 'child_process'
import { StringDecoder } from 'string_decoder'
import type { CoreContext, SpawnHandle, SpawnOptions } from '@nuxyorg/core'

function createSpawnHandle(cmd: string, args: string[], opts?: SpawnOptions): SpawnHandle {
  // stderr is never exposed: an unread stderr pipe would fill up and block the child.
  // stdin is piped only on request, so other children read EOF instead of waiting.
  const withStdin = opts?.stdin === true
  const proc = nodeSpawn(cmd, args, { stdio: [withStdin ? 'pipe' : 'ignore', 'pipe', 'ignore'] })
  let closeHandler: ((code: number | null) => void) | undefined
  proc.on('error', () => {
    closeHandler?.(1)
  })
  const stdinApi: Pick<SpawnHandle, 'write' | 'end'> = {}
  const stdin = withStdin ? proc.stdin : null
  if (stdin) {
    // Writing to a child that already exited raises EPIPE here; it must not crash the worker.
    stdin.on('error', () => {})
    stdinApi.write = (text: string) => {
      if (!stdin.destroyed) stdin.write(text)
    }
    stdinApi.end = () => {
      if (!stdin.destroyed) stdin.end()
    }
  }
  return {
    ...stdinApi,
    onData(handler) {
      // A multi-byte character can be split across two chunks.
      const decoder = new StringDecoder('utf8')
      proc.stdout?.on('data', (chunk: Buffer) => {
        const text = decoder.write(chunk)
        if (text) handler(text)
      })
    },
    onClose(handler) {
      closeHandler = handler
      proc.on('close', (code) => handler(code))
    },
    kill(signal?: string) {
      proc.kill(signal as NodeJS.Signals | undefined)
    },
  }
}

export function buildShellApi(
  checkPermission: (permission: string, apiName: string) => void
): CoreContext['shell'] {
  return {
    open: (pathOrUrl: string) => {
      checkPermission('shell', 'core.shell.open')
      return new Promise<void>((resolve, reject) => {
        const cmd =
          process.platform === 'darwin'
            ? 'open'
            : process.platform === 'win32'
              ? 'explorer'
              : 'xdg-open'
        execFile(cmd, [pathOrUrl], (err) => (err ? reject(err) : resolve()))
      })
    },
    exec: (cmd: string, args: string[], opts?: { maxBuffer?: number }) => {
      checkPermission('shell', 'core.shell.exec')
      return new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
        execFile(
          cmd,
          args,
          { maxBuffer: opts?.maxBuffer ?? 1024 * 1024 },
          (err, stdout, stderr) => {
            if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
              reject(err)
            } else {
              resolve({
                stdout: stdout ?? '',
                stderr: stderr ?? '',
                code: (err as NodeJS.ErrnoException & { code?: number })?.code ?? (err ? 1 : 0),
              })
            }
          }
        )
      })
    },
    spawn: (cmd: string, args: string[], opts?: SpawnOptions) => {
      checkPermission('shell', 'core.shell.spawn')
      return createSpawnHandle(cmd, args, opts)
    },
  }
}
