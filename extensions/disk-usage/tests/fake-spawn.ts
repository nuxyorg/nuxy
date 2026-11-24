import { vi } from 'vitest'
import type { SpawnHandle } from '@nuxyorg/core'

export interface FakeProc {
  cmd: string
  args: string[]
  emit(chunk: string): void
  close(code: number | null): void
  kill: ReturnType<typeof vi.fn>
  killed: boolean
}

/** A `core.shell.spawn` stand-in: the test drives output and exit by hand. */
export function fakeSpawn() {
  const procs: FakeProc[] = []
  const spawn = vi.fn((cmd: string, args: string[]): SpawnHandle => {
    let onData: ((chunk: string) => void) | null = null
    let onClose: ((code: number | null) => void) | null = null
    const p: FakeProc = {
      cmd,
      args,
      killed: false,
      emit: (chunk) => onData?.(chunk),
      close: (code) => onClose?.(code),
      kill: vi.fn(() => {
        p.killed = true
        // A killed process closes with no exit code (signal).
        queueMicrotask(() => onClose?.(null))
      }),
    }
    procs.push(p)
    return {
      onData: (fn) => {
        onData = fn
      },
      onClose: (fn) => {
        onClose = fn
      },
      kill: p.kill,
    }
  })
  return { spawn, procs }
}
