import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// IMPORTANT: All vi.mock calls must be at top level before imports

const mockWebContents = { send: vi.fn(), isDestroyed: vi.fn(() => false) }
const mockWin = { webContents: mockWebContents, isDestroyed: vi.fn(() => false) }

vi.mock('electron', () => ({
  clipboard: {
    readText: vi.fn(() => 'clipboard text'),
    writeText: vi.fn(),
    readImage: vi.fn(() => ({
      isEmpty: vi.fn(() => false),
      toDataURL: vi.fn(() => 'data:image/png;base64,...'),
    })),
    writeImage: vi.fn(),
    writeBuffer: vi.fn(),
    availableFormats: vi.fn(() => ['text/plain']),
    has: vi.fn(() => false),
    readBuffer: vi.fn(() => Buffer.alloc(0)),
    read: vi.fn(() => ''),
  },
  nativeImage: {
    createFromDataURL: vi.fn(() => ({})),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => [mockWin]),
  },
}))

vi.mock('@nuxyorg/core', () => ({
  HostChannel: {
    CLIPBOARD_READ: 'clipboard:readText',
    CLIPBOARD_WRITE: 'clipboard:writeText',
    CLIPBOARD_READ_IMAGE: 'clipboard:readImage',
    CLIPBOARD_WRITE_IMAGE: 'clipboard:writeImage',
    CLIPBOARD_WRITE_FILES: 'clipboard:writeFiles',
    CLIPBOARD_READ_FILES: 'clipboard:readFiles',
    CLIPBOARD_IMAGE_SIGNATURE: 'clipboard:imageSignature',
    CLIPBOARD_READ_TEXT_INFO: 'clipboard:readTextInfo',
    FS_FILE_EXISTS: 'fs:fileExists',
    FS_CACHE_DIR: 'fs:cacheDir',
    STORAGE_READ: 'storage:read',
    STORAGE_WRITE: 'storage:write',
    MEDIA_GET_NOW_PLAYING: 'media:getNowPlaying',
    MEDIA_CONTROL: 'media:control',
    MEDIA_GET_ARTWORK: 'media:getArtwork',
    MEDIA_LIST_PLAYERS: 'media:listPlayers',
    BROKER_INVOKE: 'broker:invoke',
    THEME_REGISTER: 'theme:register',
    ICONPACK_REGISTER: 'iconpack:register',
    IPC_BROADCAST: 'ipc:broadcast',
    REGISTRY_GET_CALLABLE_TOOLS: 'registry:getCallableTools',
    NOTIFICATION_SHOW: 'notifications:show',
    NOTIFICATION_CLOSE: 'notifications:close',
    ISLAND_SHOW: 'island:show',
    ISLAND_DISMISS: 'island:dismiss',
    ISLAND_SET_STATUS: 'island:setStatus',
    ISLAND_SET_LIVE: 'island:setLive',
    ELEVATE_RUN: 'elevate:run',
    ELEVATE_STATUS: 'elevate:status',
    ELEVATE_START: 'elevate:start',
    ELEVATE_STOP: 'elevate:stop',
  },
  MEDIA_COMMANDS: ['play', 'pause', 'playPause', 'next', 'previous'],
  kernelLogger: {
    child: vi.fn(() => ({
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      silly: vi.fn(),
    })),
  },
}))

vi.mock('../config/permissions.js', () => ({
  assertHostPermission: vi.fn(() => null), // null = allowed
}))

vi.mock('../config/storage-path.js', () => ({
  resolveStoragePath: vi.fn((_dir: string, file: string) => `/fake/data/${file}`),
}))

vi.mock('../extensions/registry.js', () => ({
  getExtensionById: vi.fn(),
  loadedExtensions: [],
}))

vi.mock('../ipc/broker.js', () => ({
  invokeExtension: vi.fn(async () => ({ success: true, data: 'broker result' })),
}))

vi.mock('../media/index.js', () => ({
  getNowPlaying: vi.fn(async () => ({ title: 'Song', artist: 'Artist' })),
  controlMedia: vi.fn(async () => true),
  getArtwork: vi.fn(async () => 'data:image/png;base64,QQ=='),
  listPlayers: vi.fn(async () => [{ playing: true, source: 'spotify' }]),
}))

vi.mock('./migrate-data.js', () => ({
  extensionDataDir: vi.fn((extId: string) => `/fake/data/${extId}`),
}))

vi.mock('../themes/extension-themes.js', () => ({
  registerExtensionTheme: vi.fn(),
}))

vi.mock('../icons/registry.js', () => ({
  registerIconPack: vi.fn(),
}))

vi.mock('../notifications/notifier.js', () => ({
  showNotification: vi.fn(() => ({ id: 'n-1' })),
  closeNotification: vi.fn(),
  validateNotificationOptions: vi.fn((p: any) =>
    p && typeof p.title === 'string' ? { ...p, actions: [], openTool: true } : 'bad payload'
  ),
}))

vi.mock('../island/service.js', () => ({
  showIsland: vi.fn(() => ({ id: 'i-1', available: true })),
  dismissIsland: vi.fn(),
  setIslandStatus: vi.fn(),
  setIslandLive: vi.fn(() => ({ available: true })),
}))

const elevate = vi.hoisted(() => ({
  run: vi.fn(async () => ({ code: 0, stdout: 'ok', stderr: '', viaSession: true })),
  status: vi.fn(() => ({ active: false, startedAt: null, expiresAt: null })),
  start: vi.fn(async (m: number) => ({ active: true, startedAt: 1, expiresAt: 1 + m * 60_000 })),
  stop: vi.fn(() => ({ active: false, startedAt: null, expiresAt: null })),
}))

vi.mock('../elevate/service.js', () => ({ getElevationService: () => elevate }))

vi.mock('../config/atomic-write.js', () => ({
  writeFileAtomic: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../protocol/extension-cache.js', () => ({
  extensionCacheDir: vi.fn((id: string) => `/cache/nuxy/ext/${id}`),
}))

import { handleHostCall } from './host-handlers.js'
import { showIsland, dismissIsland, setIslandStatus } from '../island/service.js'
import { getExtensionById, loadedExtensions } from '../extensions/registry.js'
import { invokeExtension } from '../ipc/broker.js'
import { assertHostPermission } from '../config/permissions.js'
import { registerExtensionTheme } from '../themes/extension-themes.js'
import { registerIconPack } from '../icons/registry.js'
import { showNotification, closeNotification } from '../notifications/notifier.js'
import { clipboard, nativeImage } from 'electron'
import fs from 'fs'
import fsPromises from 'fs/promises'
import { writeFileAtomic } from '../config/atomic-write.js'

function makeExt(type = 'tool', permissions = ['clipboard', 'storage', 'media', 'fs']) {
  return {
    id: 'com.nuxy.test',
    folderName: 'test',
    manifest: {
      id: 'com.nuxy.test',
      name: 'Test',
      version: '1.0.0',
      type,
      permissions,
      capabilities: { caller: true, callable: true },
    },
  }
}

describe('handleHostCall', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getExtensionById).mockReturnValue(makeExt() as any)
    vi.mocked(assertHostPermission).mockReturnValue(null as any)
    mockWebContents.send.mockClear()
    ;(loadedExtensions as unknown[]).length = 0
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // ---------------------------------------------------------------------------
  // Extension not found
  // ---------------------------------------------------------------------------

  it('returns error when extension not found', async () => {
    vi.mocked(getExtensionById).mockReturnValue(undefined as any)
    const result = await handleHostCall('unknown', 'clipboard:readText', null)
    expect(result).toEqual({ error: 'Extension not found: unknown' })
  })

  // ---------------------------------------------------------------------------
  // BROKER_INVOKE
  // ---------------------------------------------------------------------------

  it('BROKER_INVOKE: returns error when payload is null', async () => {
    const result = await handleHostCall('com.nuxy.test', 'broker:invoke', null)
    expect(result).toEqual({ error: 'Invalid broker invoke payload: missing targetId or channel' })
  })

  it('BROKER_INVOKE: returns error when payload missing targetId', async () => {
    const result = await handleHostCall('com.nuxy.test', 'broker:invoke', {
      channel: 'some:channel',
    })
    expect(result).toEqual({ error: 'Invalid broker invoke payload: missing targetId or channel' })
  })

  it('BROKER_INVOKE: returns error when payload missing channel', async () => {
    const result = await handleHostCall('com.nuxy.test', 'broker:invoke', {
      targetId: 'com.nuxy.other',
    })
    expect(result).toEqual({ error: 'Invalid broker invoke payload: missing targetId or channel' })
  })

  it('BROKER_INVOKE: calls invokeExtension with correct args and returns result on success', async () => {
    vi.mocked(invokeExtension).mockResolvedValue({ success: true, data: 'broker result' } as any)
    const result = await handleHostCall('com.nuxy.test', 'broker:invoke', {
      targetId: 'com.nuxy.other',
      channel: 'some:channel',
      payload: { key: 'value' },
    })
    expect(invokeExtension).toHaveBeenCalledWith(
      'com.nuxy.test',
      'com.nuxy.other',
      'some:channel',
      { key: 'value' }
    )
    expect(result).toEqual({ result: 'broker result' })
  })

  it('BROKER_INVOKE: returns error when invokeExtension returns success: false', async () => {
    vi.mocked(invokeExtension).mockResolvedValue({ success: false, error: 'fail' } as any)
    const result = await handleHostCall('com.nuxy.test', 'broker:invoke', {
      targetId: 'com.nuxy.other',
      channel: 'some:channel',
    })
    expect(result).toEqual({ error: 'fail' })
  })

  // ---------------------------------------------------------------------------
  // Permission denied
  // ---------------------------------------------------------------------------

  it('returns permission error when assertHostPermission denies', async () => {
    vi.mocked(assertHostPermission).mockReturnValue({ error: 'PERMISSION_DENIED' } as any)
    const result = await handleHostCall('com.nuxy.test', 'clipboard:readText', null)
    expect(result).toEqual({ error: 'PERMISSION_DENIED' })
  })

  // ---------------------------------------------------------------------------
  // clipboard:readText
  // ---------------------------------------------------------------------------

  it('clipboard:readText returns clipboard text', async () => {
    vi.mocked(clipboard.readText).mockReturnValue('clipboard text')
    const result = await handleHostCall('com.nuxy.test', 'clipboard:readText', null)
    expect(result).toEqual({ result: 'clipboard text' })
  })

  // ---------------------------------------------------------------------------
  // clipboard:writeText
  // ---------------------------------------------------------------------------

  it('clipboard:writeText calls writeText and returns true', async () => {
    const result = await handleHostCall('com.nuxy.test', 'clipboard:writeText', 'hello world')
    expect(clipboard.writeText).toHaveBeenCalledWith('hello world')
    expect(result).toEqual({ result: true })
  })

  it('clipboard:writeText returns error when payload is not a string', async () => {
    const result = await handleHostCall('com.nuxy.test', 'clipboard:writeText', 42)
    expect(result).toEqual({ error: 'CLIPBOARD_WRITE: payload must be a string' })
  })

  // ---------------------------------------------------------------------------
  // clipboard:readImage
  // ---------------------------------------------------------------------------

  it('clipboard:readImage returns data URL when image is not empty', async () => {
    vi.mocked(clipboard.readImage).mockReturnValue({
      isEmpty: vi.fn(() => false),
      toDataURL: vi.fn(() => 'data:image/png;base64,...'),
    } as any)
    const result = await handleHostCall('com.nuxy.test', 'clipboard:readImage', null)
    expect(result).toEqual({ result: 'data:image/png;base64,...' })
  })

  it('clipboard:readImage returns null when image is empty', async () => {
    vi.mocked(clipboard.readImage).mockReturnValue({
      isEmpty: vi.fn(() => true),
      toDataURL: vi.fn(() => 'data:image/png;base64,...'),
    } as any)
    const result = await handleHostCall('com.nuxy.test', 'clipboard:readImage', null)
    expect(result).toEqual({ result: null })
  })

  // ---------------------------------------------------------------------------
  // clipboard:readTextInfo
  // ---------------------------------------------------------------------------

  describe('clipboard:readTextInfo', () => {
    const info = () => handleHostCall('com.nuxy.test', 'clipboard:readTextInfo', null)

    /** Puts `formats` (format → buffer contents) on the fake clipboard for `has`/`readBuffer`. */
    function offer(formats: Record<string, string>): void {
      vi.mocked(clipboard.has).mockImplementation((f: string) => f in formats)
      vi.mocked(clipboard.readBuffer).mockImplementation((f: string) =>
        Buffer.from(formats[f] ?? '', 'utf8')
      )
    }

    it('returns the text when no password-manager hint is offered', async () => {
      offer({})
      vi.mocked(clipboard.readText).mockReturnValue('plain text')
      expect(await info()).toEqual({ result: { text: 'plain text', concealed: false } })
    })

    it('hides the text when a password manager marks it secret (x-kde-passwordManagerHint)', async () => {
      offer({ 'x-kde-passwordManagerHint': 'secret' })
      vi.mocked(clipboard.readText).mockReturnValue('hunter2')
      expect(await info()).toEqual({ result: { text: '', concealed: true } })
      expect(clipboard.readText).not.toHaveBeenCalled()
    })

    it('accepts the hint value with surrounding whitespace or a trailing NUL', async () => {
      offer({ 'x-kde-passwordManagerHint': ' secret\0' })
      vi.mocked(clipboard.readText).mockReturnValue('hunter2')
      expect(await info()).toEqual({ result: { text: '', concealed: true } })
    })

    it('does not treat other hint values as secret', async () => {
      offer({ 'x-kde-passwordManagerHint': 'public' })
      vi.mocked(clipboard.readText).mockReturnValue('not a secret')
      expect(await info()).toEqual({ result: { text: 'not a secret', concealed: false } })
    })

    it('hides the text when the macOS concealed type is offered', async () => {
      offer({ 'org.nspasteboard.ConcealedType': '' })
      vi.mocked(clipboard.readText).mockReturnValue('hunter2')
      expect(await info()).toEqual({ result: { text: '', concealed: true } })
    })

    it('is denied without the clipboard permission', async () => {
      vi.mocked(assertHostPermission).mockReturnValue({ error: 'PERMISSION_DENIED' } as any)
      expect(await info()).toEqual({ error: 'PERMISSION_DENIED' })
    })
  })

  // ---------------------------------------------------------------------------
  // clipboard:imageSignature
  // ---------------------------------------------------------------------------

  describe('clipboard:imageSignature', () => {
    const sig = () => handleHostCall('com.nuxy.test', 'clipboard:imageSignature', null)

    it('is null without an image format, and does not decode anything', async () => {
      vi.mocked(clipboard.availableFormats).mockReturnValue(['text/plain', 'text/html'])
      expect(await sig()).toEqual({ result: null })
      expect(clipboard.readImage).not.toHaveBeenCalled()
      expect(clipboard.readBuffer).not.toHaveBeenCalled()
    })

    it('hashes the raw image bytes without encoding the image', async () => {
      vi.mocked(clipboard.availableFormats).mockReturnValue(['image/png'])
      vi.mocked(clipboard.readBuffer).mockReturnValue(Buffer.from('png-bytes-1'))
      const a = (await sig()).result as string
      expect(a).toMatch(/^image\/png:[0-9a-f]{40}$/)
      expect(clipboard.readBuffer).toHaveBeenCalledWith('image/png')
      expect(clipboard.readImage).not.toHaveBeenCalled()
      expect((await sig()).result).toBe(a)
      vi.mocked(clipboard.readBuffer).mockReturnValue(Buffer.from('png-bytes-2'))
      expect((await sig()).result).not.toBe(a)
    })

    it('falls back to a small thumbnail of the image when the raw bytes are not offered', async () => {
      vi.mocked(clipboard.availableFormats).mockReturnValue(['image/bmp'])
      vi.mocked(clipboard.readBuffer).mockReturnValue(Buffer.alloc(0))
      const resize = vi.fn(() => ({ toBitmap: () => Buffer.from('thumb') }))
      vi.mocked(clipboard.readImage).mockReturnValue({
        isEmpty: () => false,
        getSize: () => ({ width: 3840, height: 2160 }),
        resize,
        toDataURL: vi.fn(),
      } as any)
      const r = (await sig()).result as string
      expect(r).toMatch(/^3840x2160:[0-9a-f]{40}$/)
      expect(resize).toHaveBeenCalledWith({ width: 64 })
    })

    it('is null when the image is empty', async () => {
      vi.mocked(clipboard.availableFormats).mockReturnValue(['image/png'])
      vi.mocked(clipboard.readBuffer).mockReturnValue(Buffer.alloc(0))
      vi.mocked(clipboard.readImage).mockReturnValue({ isEmpty: () => true } as any)
      expect(await sig()).toEqual({ result: null })
    })
  })

  // ---------------------------------------------------------------------------
  // clipboard:writeImage
  // ---------------------------------------------------------------------------

  it('clipboard:writeImage calls createFromDataURL and writeImage and returns true', async () => {
    const fakeImg = { type: 'nativeimage' }
    vi.mocked(nativeImage.createFromDataURL).mockReturnValue(fakeImg as any)
    const result = await handleHostCall(
      'com.nuxy.test',
      'clipboard:writeImage',
      'data:image/png;base64,abc'
    )
    expect(nativeImage.createFromDataURL).toHaveBeenCalledWith('data:image/png;base64,abc')
    expect(clipboard.writeImage).toHaveBeenCalledWith(fakeImg)
    expect(result).toEqual({ result: true })
  })

  it('clipboard:writeImage returns error when payload is not a string', async () => {
    const result = await handleHostCall('com.nuxy.test', 'clipboard:writeImage', null)
    expect(result).toEqual({ error: 'CLIPBOARD_WRITE_IMAGE: payload must be a dataURL string' })
  })

  // ---------------------------------------------------------------------------
  // clipboard:writeFiles
  // ---------------------------------------------------------------------------

  it('clipboard:writeFiles returns error when payload is not string[]', async () => {
    const result = await handleHostCall('com.nuxy.test', 'clipboard:writeFiles', [1, 2, 3])
    expect(result).toEqual({ error: 'CLIPBOARD_WRITE_FILES: payload must be string[]' })
  })

  it('clipboard:writeFiles calls writeBuffer with correct args on linux', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })

    const result = await handleHostCall('com.nuxy.test', 'clipboard:writeFiles', [
      '/home/user/file.txt',
    ])

    expect(clipboard.writeBuffer).toHaveBeenCalledWith(
      'x-special/nautilus-clipboard',
      Buffer.from('copy\nfile:///home/user/file.txt\n', 'utf8')
    )
    expect(result).toEqual({ result: true })

    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  it('clipboard:writeFiles calls writeBuffer with text/uri-list on non-linux', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })

    const result = await handleHostCall('com.nuxy.test', 'clipboard:writeFiles', [
      '/home/user/file.txt',
    ])

    expect(clipboard.writeBuffer).toHaveBeenCalledWith(
      'text/uri-list',
      Buffer.from('file:///home/user/file.txt\n', 'utf8')
    )
    expect(result).toEqual({ result: true })

    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  // ---------------------------------------------------------------------------
  // clipboard:readFiles
  // ---------------------------------------------------------------------------

  it('clipboard:readFiles returns paths from nautilus clipboard on linux', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })

    vi.mocked(clipboard.readBuffer).mockImplementation((format: string) => {
      if (format === 'x-special/nautilus-clipboard') {
        return Buffer.from('copy\nfile:///home/user/photo.png\nfile:///tmp/a.txt\n', 'utf8')
      }
      return Buffer.alloc(0)
    })

    const result = await handleHostCall('com.nuxy.test', 'clipboard:readFiles', undefined)
    expect(result).toEqual({ result: ['/home/user/photo.png', '/tmp/a.txt'] })

    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  it('clipboard:readFiles falls back to text/uri-list on linux', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })

    vi.mocked(clipboard.readBuffer).mockImplementation((format: string) => {
      if (format === 'text/uri-list') {
        return Buffer.from('file:///var/tmp/clip.webm\n', 'utf8')
      }
      return Buffer.alloc(0)
    })

    const result = await handleHostCall('com.nuxy.test', 'clipboard:readFiles', undefined)
    expect(result).toEqual({ result: ['/var/tmp/clip.webm'] })

    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  it('clipboard:readFiles reads public.file-url on macOS', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    vi.mocked(clipboard.readBuffer).mockReturnValue(Buffer.alloc(0))
    vi.mocked(clipboard.read).mockImplementation((format: string) =>
      format === 'public.file-url' ? 'file:///Users/me/My%20Clip.mov' : ''
    )

    const result = await handleHostCall('com.nuxy.test', 'clipboard:readFiles', undefined)
    expect(result).toEqual({ result: ['/Users/me/My Clip.mov'] })

    vi.mocked(clipboard.read).mockReturnValue('')
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  it('clipboard:readFiles reads FileNameW (UTF-16 path) on Windows', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.mocked(clipboard.readBuffer).mockImplementation((format: string) =>
      format === 'FileNameW' ? Buffer.from('C:\\Users\\me\\a.png\0', 'utf16le') : Buffer.alloc(0)
    )

    const result = await handleHostCall('com.nuxy.test', 'clipboard:readFiles', undefined)
    expect(result).toEqual({ result: ['C:\\Users\\me\\a.png'] })

    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  it('clipboard:readFiles returns [] when clipboard has no file URIs', async () => {
    vi.mocked(clipboard.readBuffer).mockReturnValue(Buffer.alloc(0))
    const result = await handleHostCall('com.nuxy.test', 'clipboard:readFiles', undefined)
    expect(result).toEqual({ result: [] })
  })

  // ---------------------------------------------------------------------------
  // fs:fileExists
  // ---------------------------------------------------------------------------

  it('fs:fileExists returns true when file exists', async () => {
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    const result = await handleHostCall('com.nuxy.test', 'fs:fileExists', '/some/path')
    expect(result).toEqual({ result: true })
  })

  it('fs:fileExists returns false when file does not exist', async () => {
    vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    const result = await handleHostCall('com.nuxy.test', 'fs:fileExists', '/some/path')
    expect(result).toEqual({ result: false })
  })

  it("fs:cacheDir creates and returns the caller's own cache directory", async () => {
    const mkdir = vi.spyOn(fsPromises, 'mkdir').mockResolvedValue(undefined)
    const result = await handleHostCall('com.nuxy.test', 'fs:cacheDir', undefined)
    expect(result).toEqual({ result: '/cache/nuxy/ext/com.nuxy.test' })
    expect(mkdir).toHaveBeenCalledWith('/cache/nuxy/ext/com.nuxy.test', {
      recursive: true,
      mode: 0o700,
    })
  })

  it('fs:fileExists returns error when payload is not a string', async () => {
    const result = await handleHostCall('com.nuxy.test', 'fs:fileExists', 42)
    expect(result).toEqual({ error: 'FS_FILE_EXISTS: payload must be a path string' })
  })

  // ---------------------------------------------------------------------------
  // storage:read
  // ---------------------------------------------------------------------------

  it('storage:read returns parsed JSON when file exists', async () => {
    vi.spyOn(fsPromises, 'readFile').mockResolvedValue(JSON.stringify({ hello: 'world' }) as any)
    const result = await handleHostCall('com.nuxy.test', 'storage:read', 'data.json')
    expect(result).toEqual({ result: { hello: 'world' } })
  })

  it('storage:read returns null when readFile throws', async () => {
    vi.spyOn(fsPromises, 'readFile').mockRejectedValue(new Error('ENOENT'))
    const result = await handleHostCall('com.nuxy.test', 'storage:read', 'data.json')
    expect(result).toEqual({ result: null })
  })

  it('storage:read returns error when payload is not a string', async () => {
    const result = await handleHostCall('com.nuxy.test', 'storage:read', null)
    expect(result).toEqual({ error: 'STORAGE_READ: payload must be a file path string' })
  })

  // ---------------------------------------------------------------------------
  // storage:write
  // ---------------------------------------------------------------------------

  it('storage:write creates an owner-only dir and file and returns true', async () => {
    vi.spyOn(fsPromises, 'mkdir').mockResolvedValue(undefined as any)
    vi.spyOn(fsPromises, 'writeFile').mockResolvedValue(undefined as any)
    vi.spyOn(fsPromises, 'chmod').mockResolvedValue(undefined as any)

    const result = await handleHostCall('com.nuxy.test', 'storage:write', {
      file: 'data.json',
      data: { foo: 'bar' },
    })

    expect(fsPromises.mkdir).toHaveBeenCalledWith('/fake/data/com.nuxy.test', {
      recursive: true,
      mode: 0o700,
    })
    // Atomic: a crash mid-write never leaves a truncated file.
    expect(writeFileAtomic).toHaveBeenCalledWith(
      '/fake/data/data.json',
      JSON.stringify({ foo: 'bar' }, null, 2),
      0o600
    )
    expect(fsPromises.writeFile).not.toHaveBeenCalled()
    // Existing (older) dirs/files are tightened too: mode only applies on create.
    expect(fsPromises.chmod).toHaveBeenCalledWith('/fake/data/com.nuxy.test', 0o700)
    expect(fsPromises.chmod).toHaveBeenCalledWith('/fake/data/data.json', 0o600)
    expect(result).toEqual({ result: true })
  })

  it('storage:write still succeeds when chmod is not supported', async () => {
    vi.spyOn(fsPromises, 'mkdir').mockResolvedValue(undefined as any)
    vi.spyOn(fsPromises, 'writeFile').mockResolvedValue(undefined as any)
    vi.spyOn(fsPromises, 'chmod').mockRejectedValue(new Error('EPERM'))

    const result = await handleHostCall('com.nuxy.test', 'storage:write', {
      file: 'data.json',
      data: 1,
    })
    expect(result).toEqual({ result: true })
  })

  it('storage:write returns error when payload missing file field', async () => {
    const result = await handleHostCall('com.nuxy.test', 'storage:write', { data: { foo: 'bar' } })
    expect(result).toEqual({
      error: 'STORAGE_WRITE: payload must be { file: string, data: unknown }',
    })
  })

  it('storage:write returns error when payload is null', async () => {
    const result = await handleHostCall('com.nuxy.test', 'storage:write', null)
    expect(result).toEqual({
      error: 'STORAGE_WRITE: payload must be { file: string, data: unknown }',
    })
  })

  // ---------------------------------------------------------------------------
  // media:getNowPlaying
  // ---------------------------------------------------------------------------

  it('media:getNowPlaying returns now playing info', async () => {
    const result = await handleHostCall('com.nuxy.test', 'media:getNowPlaying', null)
    expect(result).toEqual({ result: { title: 'Song', artist: 'Artist' } })
  })

  // ---------------------------------------------------------------------------
  // theme:register
  // ---------------------------------------------------------------------------

  it('theme:register returns error when ext type is not theme', async () => {
    vi.mocked(getExtensionById).mockReturnValue(makeExt('tool') as any)
    const result = await handleHostCall('com.nuxy.test', 'theme:register', {
      name: 'my-theme',
      colors: { primary: '#fff' },
    })
    expect(result).toEqual({
      error: 'PERMISSION_DENIED: Only theme extensions can register themes',
    })
  })

  it('theme:register returns error when ThemeDefinition missing name', async () => {
    vi.mocked(getExtensionById).mockReturnValue(makeExt('theme') as any)
    const result = await handleHostCall('com.nuxy.test', 'theme:register', {
      colors: { primary: '#fff' },
    })
    expect(result).toEqual({ error: 'Invalid ThemeDefinition: missing name or colors' })
  })

  it('theme:register returns error when ThemeDefinition missing colors', async () => {
    vi.mocked(getExtensionById).mockReturnValue(makeExt('theme') as any)
    const result = await handleHostCall('com.nuxy.test', 'theme:register', {
      name: 'my-theme',
    })
    expect(result).toEqual({ error: 'Invalid ThemeDefinition: missing name or colors' })
  })

  it('theme:register calls registerExtensionTheme and returns true with valid payload', async () => {
    vi.mocked(getExtensionById).mockReturnValue(makeExt('theme') as any)
    const def = { name: 'my-theme', colors: { primary: '#fff' } }
    const result = await handleHostCall('com.nuxy.test', 'theme:register', def)
    expect(registerExtensionTheme).toHaveBeenCalledWith(def)
    expect(result).toEqual({ result: true })
  })

  // ---------------------------------------------------------------------------
  // iconpack:register
  // ---------------------------------------------------------------------------

  it('iconpack:register returns error when ext type is not iconpack', async () => {
    vi.mocked(getExtensionById).mockReturnValue(makeExt('tool') as any)
    const result = await handleHostCall('com.nuxy.test', 'iconpack:register', {
      name: 'my-icons',
      icons: { star: '<svg/>' },
    })
    expect(result).toEqual({
      error: 'PERMISSION_DENIED: Only iconpack extensions can register icon packs',
    })
  })

  it('iconpack:register calls registerIconPack and returns true with valid payload', async () => {
    vi.mocked(getExtensionById).mockReturnValue(makeExt('iconpack') as any)
    const def = { name: 'my-icons', icons: { star: '<svg/>' } }
    const result = await handleHostCall('com.nuxy.test', 'iconpack:register', def)
    expect(registerIconPack).toHaveBeenCalledWith(def)
    expect(result).toEqual({ result: true })
  })

  // ---------------------------------------------------------------------------
  // ipc:broadcast
  // ---------------------------------------------------------------------------

  it('ipc:broadcast sends ext:broadcast with the worker extId to all windows', async () => {
    const result = await handleHostCall('com.nuxy.test', 'ipc:broadcast', {
      channel: 'some:event',
      data: { foo: 'bar' },
    })
    expect(mockWebContents.send).toHaveBeenCalledWith(
      'ext:broadcast',
      'com.nuxy.test',
      'some:event',
      { foo: 'bar' }
    )
    expect(result).toEqual({ result: true })
  })

  it('ipc:broadcast uses the worker extId and ignores payload.extId', async () => {
    const result = await handleHostCall('com.nuxy.home-assistant', 'ipc:broadcast', {
      channel: 'entities',
      data: { ids: ['light.a'] },
      extId: 'com.evil.spoof',
    })
    expect(mockWebContents.send).toHaveBeenCalledWith(
      'ext:broadcast',
      'com.nuxy.home-assistant',
      'entities',
      { ids: ['light.a'] }
    )
    expect(mockWebContents.send).not.toHaveBeenCalledWith(
      'ext:broadcast',
      'com.evil.spoof',
      expect.anything(),
      expect.anything()
    )
    expect(result).toEqual({ result: true })
  })

  it('ipc:broadcast returns error when payload is null', async () => {
    const result = await handleHostCall('com.nuxy.test', 'ipc:broadcast', null)
    expect(result).toEqual({
      error: 'IPC_BROADCAST: payload must be { channel: string, data: unknown }',
    })
  })

  it('ipc:broadcast returns error when channel is missing', async () => {
    const result = await handleHostCall('com.nuxy.test', 'ipc:broadcast', { data: 42 })
    expect(result).toEqual({
      error: 'IPC_BROADCAST: payload must be { channel: string, data: unknown }',
    })
  })

  it('ipc:broadcast skips destroyed windows', async () => {
    mockWin.isDestroyed.mockReturnValueOnce(true)
    const result = await handleHostCall('com.nuxy.test', 'ipc:broadcast', {
      channel: 'test',
      data: null,
    })
    expect(mockWebContents.send).not.toHaveBeenCalled()
    expect(result).toEqual({ result: true })
  })

  // ---------------------------------------------------------------------------
  // registry:getCallableTools
  // ---------------------------------------------------------------------------

  it('registry:getCallableTools returns tool extensions', async () => {
    ;(loadedExtensions as unknown[]).push(
      { id: 'com.nuxy.tool1', disabled: false, manifest: { type: 'tool', name: 'Tool One' } },
      { id: 'com.nuxy.tool2', disabled: false, manifest: { type: 'tool', name: 'Tool Two' } }
    )
    const result = await handleHostCall('com.nuxy.test', 'registry:getCallableTools', {})
    expect(result).toEqual({
      result: [
        { id: 'com.nuxy.tool1', manifest: { name: 'Tool One' } },
        { id: 'com.nuxy.tool2', manifest: { name: 'Tool Two' } },
      ],
    })
  })

  it('registry:getCallableTools excludes non-tool extensions', async () => {
    ;(loadedExtensions as unknown[]).push(
      {
        id: 'com.nuxy.provider',
        disabled: false,
        manifest: { type: 'provider', name: 'Provider' },
      },
      { id: 'com.nuxy.tool', disabled: false, manifest: { type: 'tool', name: 'Tool' } }
    )
    const result = await handleHostCall('com.nuxy.test', 'registry:getCallableTools', {})
    expect(result).toEqual({ result: [{ id: 'com.nuxy.tool', manifest: { name: 'Tool' } }] })
  })

  it('registry:getCallableTools excludes disabled extensions', async () => {
    ;(loadedExtensions as unknown[]).push(
      { id: 'com.nuxy.disabled', disabled: true, manifest: { type: 'tool', name: 'Disabled' } },
      { id: 'com.nuxy.active', disabled: false, manifest: { type: 'tool', name: 'Active' } }
    )
    const result = await handleHostCall('com.nuxy.test', 'registry:getCallableTools', {})
    expect(result).toEqual({ result: [{ id: 'com.nuxy.active', manifest: { name: 'Active' } }] })
  })

  it('registry:getCallableTools returns empty array when no tools loaded', async () => {
    const result = await handleHostCall('com.nuxy.test', 'registry:getCallableTools', {})
    expect(result).toEqual({ result: [] })
  })

  // ---------------------------------------------------------------------------
  // Unknown channel
  // ---------------------------------------------------------------------------

  it('returns error for unknown channel', async () => {
    const result = await handleHostCall('com.nuxy.test', 'unknown:thing', null)
    expect(result).toEqual({ error: 'Unknown host channel: unknown:thing' })
  })

  // ---------------------------------------------------------------------------
  // NOTIFICATIONS
  // ---------------------------------------------------------------------------

  it('NOTIFICATION_SHOW: validates and shows for the calling extension', async () => {
    const result = await handleHostCall('com.nuxy.test', 'notifications:show', { title: 'Tea' })
    expect(result).toEqual({ result: { id: 'n-1' } })
    expect(showNotification).toHaveBeenCalledWith(
      'com.nuxy.test',
      expect.objectContaining({ title: 'Tea', openTool: true })
    )
  })

  it('NOTIFICATION_SHOW: returns the validation error for a bad payload', async () => {
    const result = await handleHostCall('com.nuxy.test', 'notifications:show', { body: 'x' })
    expect(result).toEqual({ error: 'bad payload' })
    expect(showNotification).not.toHaveBeenCalled()
  })

  it('NOTIFICATION_SHOW: is denied when the permission check fails', async () => {
    vi.mocked(assertHostPermission).mockReturnValue({
      success: false,
      error: 'Permission denied: notifications',
      code: 'PERMISSION_DENIED',
    } as any)
    const result = await handleHostCall('com.nuxy.test', 'notifications:show', { title: 'x' })
    expect(result).toEqual({ error: 'Permission denied: notifications' })
    expect(showNotification).not.toHaveBeenCalled()
  })

  it('NOTIFICATION_CLOSE: closes by id scoped to the caller', async () => {
    const result = await handleHostCall('com.nuxy.test', 'notifications:close', { id: 'n-1' })
    expect(result).toEqual({ result: true })
    expect(closeNotification).toHaveBeenCalledWith('com.nuxy.test', 'n-1')
  })

  it('NOTIFICATION_CLOSE: rejects a payload without id', async () => {
    const result = await handleHostCall('com.nuxy.test', 'notifications:close', {})
    expect(result.error).toMatch(/NOTIFICATION_CLOSE/)
  })

  // ---------------------------------------------------------------------------
  // ISLAND
  // ---------------------------------------------------------------------------

  it('ISLAND_SHOW: validates and shows for the calling extension', async () => {
    const result = await handleHostCall('com.nuxy.test', 'island:show', {
      title: 'Tea',
      priority: 'high',
    })
    expect(result).toEqual({ result: { id: 'i-1', available: true } })
    expect(showIsland).toHaveBeenCalledWith(
      'com.nuxy.test',
      expect.objectContaining({ title: 'Tea', priority: 'high', duration: 6000 })
    )
  })

  it('ISLAND_SHOW: returns the validation error for a bad payload', async () => {
    const result = await handleHostCall('com.nuxy.test', 'island:show', { body: 'x' })
    expect(result.error).toMatch(/ISLAND_SHOW/)
    expect(showIsland).not.toHaveBeenCalled()
  })

  it('ISLAND_DISMISS: dismisses by id scoped to the caller', async () => {
    const result = await handleHostCall('com.nuxy.test', 'island:dismiss', { id: 'i-1' })
    expect(result).toEqual({ result: true })
    expect(dismissIsland).toHaveBeenCalledWith('com.nuxy.test', 'i-1')
  })

  it('ISLAND_SET_STATUS: sets or clears the caller status', async () => {
    expect(
      await handleHostCall('com.nuxy.test', 'island:setStatus', { title: 'Next', endsAt: 5 })
    ).toEqual({ result: true })
    expect(setIslandStatus).toHaveBeenCalledWith(
      'com.nuxy.test',
      expect.objectContaining({ title: 'Next', endsAt: 5 })
    )
    await handleHostCall('com.nuxy.test', 'island:setStatus', null)
    expect(setIslandStatus).toHaveBeenLastCalledWith('com.nuxy.test', null)
    expect((await handleHostCall('com.nuxy.test', 'island:setStatus', {})).error).toMatch(
      /ISLAND_SET_STATUS/
    )
  })

  it('ISLAND_DISMISS: rejects a payload without id', async () => {
    const result = await handleHostCall('com.nuxy.test', 'island:dismiss', {})
    expect(result.error).toMatch(/ISLAND_DISMISS/)
  })

  it('ISLAND_SET_LIVE: validates, then sets or clears the caller live activity', async () => {
    const { setIslandLive } = await import('../island/service.js')
    expect(await handleHostCall('com.nuxy.test', 'island:setLive', { text: 'La la' })).toEqual({
      result: { available: true },
    })
    expect(setIslandLive).toHaveBeenCalledWith(
      'com.nuxy.test',
      expect.objectContaining({ text: 'La la', openTool: false })
    )
    await handleHostCall('com.nuxy.test', 'island:setLive', null)
    expect(setIslandLive).toHaveBeenLastCalledWith('com.nuxy.test', null)
    expect((await handleHostCall('com.nuxy.test', 'island:setLive', {})).error).toMatch(
      /ISLAND_SET_LIVE/
    )
  })

  it('MEDIA_CONTROL: forwards a valid command and rejects the rest', async () => {
    const { controlMedia } = await import('../media/index.js')
    expect(
      await handleHostCall('com.nuxy.test', 'media:control', { command: 'next', source: 'lyra' })
    ).toEqual({ result: true })
    expect(controlMedia).toHaveBeenCalledWith('next', { source: 'lyra' })
    expect(
      await handleHostCall('com.nuxy.test', 'media:control', { command: 'playPause' })
    ).toEqual({ result: true })
    expect(controlMedia).toHaveBeenLastCalledWith('playPause', {})
    expect(
      (await handleHostCall('com.nuxy.test', 'media:control', { command: 'rm -rf' })).error
    ).toMatch(/MEDIA_CONTROL/)
    expect(
      (await handleHostCall('com.nuxy.test', 'media:control', { command: 'next', source: 3 })).error
    ).toMatch(/MEDIA_CONTROL/)
  })

  it('MEDIA_GET_ARTWORK: returns the cover, optionally for one player', async () => {
    const { getArtwork } = await import('../media/index.js')
    expect(await handleHostCall('com.nuxy.test', 'media:getArtwork', { source: 'lyra' })).toEqual({
      result: 'data:image/png;base64,QQ==',
    })
    expect(getArtwork).toHaveBeenCalledWith({ source: 'lyra' })
    await handleHostCall('com.nuxy.test', 'media:getArtwork', undefined)
    expect(getArtwork).toHaveBeenLastCalledWith({})
    expect(
      (await handleHostCall('com.nuxy.test', 'media:getArtwork', { source: '../x' })).error
    ).toMatch(/MEDIA_GET_ARTWORK/)
  })

  it('MEDIA_LIST_PLAYERS: returns every player', async () => {
    expect(await handleHostCall('com.nuxy.test', 'media:listPlayers', undefined)).toEqual({
      result: [{ playing: true, source: 'spotify' }],
    })
  })

  describe('elevate', () => {
    it('ELEVATE_RUN forwards the request and returns the result', async () => {
      const req = { cmd: 'kill', args: ['-TERM', '42'], timeoutSecs: 10 }
      expect(await handleHostCall('com.nuxy.test', 'elevate:run', req)).toEqual({
        result: { code: 0, stdout: 'ok', stderr: '', viaSession: true },
      })
      expect(elevate.run).toHaveBeenCalledWith(req)
    })

    it('ELEVATE_RUN rejects a payload that is not an object', async () => {
      expect((await handleHostCall('com.nuxy.test', 'elevate:run', 'rm -rf /')).error).toMatch(
        /ELEVATE_RUN/
      )
      expect(elevate.run).not.toHaveBeenCalled()
    })

    it('ELEVATE_START / STATUS / STOP drive the session', async () => {
      expect(await handleHostCall('com.nuxy.test', 'elevate:start', { minutes: 15 })).toEqual({
        result: { active: true, startedAt: 1, expiresAt: 1 + 15 * 60_000 },
      })
      expect(elevate.start).toHaveBeenCalledWith(15)
      expect((await handleHostCall('com.nuxy.test', 'elevate:status', undefined)).result).toEqual({
        active: false,
        startedAt: null,
        expiresAt: null,
      })
      await handleHostCall('com.nuxy.test', 'elevate:stop', undefined)
      expect(elevate.stop).toHaveBeenCalled()
    })

    it('ELEVATE_START rejects a payload without minutes', async () => {
      expect((await handleHostCall('com.nuxy.test', 'elevate:start', {})).error).toMatch(
        /ELEVATE_START/
      )
      expect(elevate.start).not.toHaveBeenCalled()
    })

    it('passes service errors through as the error message', async () => {
      elevate.start.mockRejectedValueOnce(new Error('dismissed: password dialog dismissed'))
      expect((await handleHostCall('com.nuxy.test', 'elevate:start', { minutes: 5 })).error).toBe(
        'dismissed: password dialog dismissed'
      )
    })
  })
})
