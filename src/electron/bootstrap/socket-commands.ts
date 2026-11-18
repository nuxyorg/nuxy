import type { Socket } from 'node:net'
import { StringDecoder } from 'node:string_decoder'

/** Per-connection buffer cap: a 64 KB deeplink plus `open:` and some slack. */
export const MAX_SOCKET_COMMAND_BYTES = 70 * 1024

/**
 * Reads control-socket commands from one connection. A command ends at a
 * newline or when the client closes the connection (`nuxy.sh`, the launchers
 * and the GNOME island extension write one command without a newline, then
 * close). Large commands may arrive in several `data` chunks, so nothing runs
 * before its end is seen. A connection buffering more than
 * {@link MAX_SOCKET_COMMAND_BYTES} without finishing a command is destroyed
 * and `onOverflow` is called once.
 */
export function attachCommandReader(
  socket: Pick<Socket, 'on' | 'destroy'>,
  onCommand: (cmd: string) => void,
  onOverflow: () => void
): void {
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  let pendingBytes = 0
  let dropped = false

  const run = (line: string) => {
    const cmd = line.trim()
    if (cmd) onCommand(cmd)
  }

  socket.on('data', (chunk: Buffer) => {
    if (dropped) return
    pendingBytes += chunk.length
    buffer += decoder.write(chunk)
    let newline = buffer.indexOf('\n')
    while (newline !== -1) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      pendingBytes = Buffer.byteLength(buffer)
      run(line)
      newline = buffer.indexOf('\n')
    }
    if (pendingBytes > MAX_SOCKET_COMMAND_BYTES) {
      dropped = true
      buffer = ''
      onOverflow()
      socket.destroy()
    }
  })

  socket.on('end', () => {
    if (dropped) return
    buffer += decoder.end()
    const rest = buffer
    buffer = ''
    run(rest)
  })
}
