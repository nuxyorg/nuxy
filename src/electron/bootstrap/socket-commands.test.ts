// cspell:words ggle
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { attachCommandReader, MAX_SOCKET_COMMAND_BYTES } from './socket-commands.js'

function fakeSocket() {
  const s = new EventEmitter() as EventEmitter & { destroy: ReturnType<typeof vi.fn> }
  s.destroy = vi.fn()
  return s
}

describe('attachCommandReader', () => {
  it('runs a command sent without a newline when the connection ends', () => {
    const socket = fakeSocket()
    const onCommand = vi.fn()
    attachCommandReader(socket as never, onCommand, vi.fn())
    socket.emit('data', Buffer.from('toggle'))
    expect(onCommand).not.toHaveBeenCalled()
    socket.emit('end')
    expect(onCommand).toHaveBeenCalledWith('toggle')
  })

  it('joins a command split over several chunks', () => {
    const socket = fakeSocket()
    const onCommand = vi.fn()
    attachCommandReader(socket as never, onCommand, vi.fn())
    const url = 'open:nuxy://com.nuxy.beaver/media?d=' + 'x'.repeat(60_000)
    socket.emit('data', Buffer.from(url.slice(0, 20_000)))
    socket.emit('data', Buffer.from(url.slice(20_000, 40_000)))
    socket.emit('data', Buffer.from(url.slice(40_000)))
    socket.emit('end')
    expect(onCommand).toHaveBeenCalledTimes(1)
    expect(onCommand).toHaveBeenCalledWith(url)
  })

  it('runs each newline-terminated command at once and ignores empty lines', () => {
    const socket = fakeSocket()
    const onCommand = vi.fn()
    attachCommandReader(socket as never, onCommand, vi.fn())
    socket.emit('data', Buffer.from('show\n\nisland:click\r\nto'))
    expect(onCommand.mock.calls).toEqual([['show'], ['island:click']])
    socket.emit('data', Buffer.from('ggle'))
    socket.emit('end')
    expect(onCommand.mock.calls).toEqual([['show'], ['island:click'], ['toggle']])
  })

  it('trims surrounding whitespace like before', () => {
    const socket = fakeSocket()
    const onCommand = vi.fn()
    attachCommandReader(socket as never, onCommand, vi.fn())
    socket.emit('data', Buffer.from('  toggle  '))
    socket.emit('end')
    expect(onCommand).toHaveBeenCalledWith('toggle')
  })

  it('decodes multi-byte UTF-8 split across chunks', () => {
    const socket = fakeSocket()
    const onCommand = vi.fn()
    attachCommandReader(socket as never, onCommand, vi.fn())
    const bytes = Buffer.from('island:anchor {"t":"ğ"}')
    const cut = bytes.indexOf(0xc4) + 1
    socket.emit('data', bytes.subarray(0, cut))
    socket.emit('data', bytes.subarray(cut))
    socket.emit('end')
    expect(onCommand).toHaveBeenCalledWith('island:anchor {"t":"ğ"}')
  })

  it('drops the connection once it buffers more than the cap', () => {
    const socket = fakeSocket()
    const onCommand = vi.fn()
    const onOverflow = vi.fn()
    attachCommandReader(socket as never, onCommand, onOverflow)
    socket.emit('data', Buffer.alloc(MAX_SOCKET_COMMAND_BYTES, 'a'))
    expect(socket.destroy).not.toHaveBeenCalled()
    socket.emit('data', Buffer.from('a'))
    expect(socket.destroy).toHaveBeenCalled()
    expect(onOverflow).toHaveBeenCalledTimes(1)
    socket.emit('data', Buffer.from('more'))
    socket.emit('end')
    expect(onCommand).not.toHaveBeenCalled()
    expect(onOverflow).toHaveBeenCalledTimes(1)
  })

  it('the cap is 70 KB (fits a 64 KB deeplink plus "open:")', () => {
    expect(MAX_SOCKET_COMMAND_BYTES).toBe(70 * 1024)
  })
})
