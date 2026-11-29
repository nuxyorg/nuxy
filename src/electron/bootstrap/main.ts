import { app, protocol, BrowserWindow } from 'electron'
import net from 'net'
import os from 'os'
import fs from 'fs'

import {
  createMainWindow,
  getMainWindow,
  isPreloadsLoaded,
  setPreloadsLoadedCallback,
  tryHideMainWindow,
} from '../window/manager.js'
import { applyConfigToWindow, positionWindowOnDisplay } from '../window/runtime.js'
import { registerProtocols } from '../protocol/register.js'
import { registerIpc } from '../ipc/register.js'
import { scanExtensions } from '../extensions/scanner.js'
import { reloadConfig, setSettingsReloadCallback } from '../config/nuxyconfig.js'
import { kernelLogger } from '@nuxyorg/core'
import { platformId, getNowPlaying } from '../media/index.js'
import {
  findDeeplinkUrlInArgv,
  isBackgroundDeeplinkUrl,
  isBackgroundOnlyLaunch,
} from '../deeplink/argv.js'
import { handleDeeplinkUrl } from '../deeplink/dispatch.js'
import { redactDeeplinkUrl, redactSocketCommand } from '../deeplink/redact.js'
import { resolveSocketPath, restrictSocketPermissions } from './socket-path.js'
import { attachCommandReader, MAX_SOCKET_COMMAND_BYTES } from './socket-commands.js'
import { cleanupAttachments } from '../attachments/store.js'
import { handleIslandSocketCommand } from '../island/service.js'
import { getElevationService } from '../elevate/service.js'

// Linux: disable Vulkan (breaks on Wayland). Do not force X11 or disable GPU by default —
// both break transparent windows on Wayland desktops.
if (process.platform === 'linux') {
  const platform = process.env.NUXY_OZONE_PLATFORM?.trim()
  if (platform === 'x11' || platform === 'wayland') {
    app.commandLine.appendSwitch('ozone-platform', platform)
  }
  app.commandLine.appendSwitch('disable-features', 'Vulkan')

  if (process.env.NUXY_NO_GPU === '1') {
    app.disableHardwareAcceleration()
  }
}

// Expose media functions on globalThis for E2E tests
;(globalThis as any).__test_media = { platformId, getNowPlaying }

const log = kernelLogger.child('App')

process.on('uncaughtException', (err: any) => {
  if (err?.code === 'EIO' || err?.message === 'write EIO') {
    return
  }
  log.error('Uncaught Exception:', err)
  if (process.env.NODE_ENV !== 'development') {
    app.quit()
  }
})

const gotTheLock = app.requestSingleInstanceLock()

// Register nuxy:// as the OS-level deeplink protocol handler. On Linux this only
// takes effect once the app is installed (desktop file + xdg-mime); during local
// dev it's a no-op registration attempt but harmless.
app.setAsDefaultProtocolClient('nuxy')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'nuxy-ext',
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      bypassCSP: true,
      corsEnabled: true,
      // <video>/<audio> need it to stream (range requests) from the scheme.
      stream: true,
    },
  },
])

/** Deeplink URL seen before the app/window was ready (cold start via OS "open with"). */
let pendingDeeplinkUrl: string | undefined = findDeeplinkUrlInArgv(process.argv)

function dispatchOrQueueDeeplink(url: string): void {
  if (!isPreloadsLoaded()) {
    log.info('Queuing deeplink until preloads are ready:', redactDeeplinkUrl(url))
    pendingDeeplinkUrl = url
    return
  }
  const result = handleDeeplinkUrl(url, 'external')
  if (!result.ok) {
    log.warn(`Deeplink dispatch failed (${result.error}):`, redactDeeplinkUrl(url))
  }
}

// macOS: OS hands off nuxy:// URLs via 'open-url' instead of argv.
app.on('open-url', (event, url) => {
  event.preventDefault()
  dispatchOrQueueDeeplink(url)
})

if (!gotTheLock) {
  log.warn('Another instance is already running — quitting.')
  app.quit()
} else if (isBackgroundOnlyLaunch(process.argv)) {
  // Background traffic (bg=1) never starts Nuxy: no windows, no extensions.
  log.info('Started only for a background deeplink while Nuxy was not running — exiting.')
  pendingDeeplinkUrl = undefined
  app.exit(0)
} else {
  app.on('second-instance', (_event, argv) => {
    // A background deeplink (bg=1) is delivered without touching the window,
    // whatever the result.
    const backgroundUrl = findDeeplinkUrlInArgv(argv)
    if (isBackgroundDeeplinkUrl(backgroundUrl)) {
      if (!isPreloadsLoaded()) return
      const result = handleDeeplinkUrl(backgroundUrl!, 'external')
      if (!result.ok) {
        log.warn(
          `Background deeplink dispatch failed (${result.error}):`,
          redactDeeplinkUrl(backgroundUrl!)
        )
      }
      return
    }

    log.info('Second instance attempted — focusing existing window.')

    try {
      reloadConfig()
    } catch (err) {
      log.error('Failed to reload config on second-instance:', err)
    }

    if (!isPreloadsLoaded()) {
      log.warn('Ignoring second-instance show because preloads are not fully loaded yet.')
      return
    }

    const deeplinkUrl = findDeeplinkUrlInArgv(argv)
    if (deeplinkUrl) {
      const result = handleDeeplinkUrl(deeplinkUrl, 'external')
      if (result.ok) return // handleDeeplinkUrl already shows/focuses the window
      log.warn(`Deeplink dispatch failed (${result.error}):`, redactDeeplinkUrl(deeplinkUrl))
    }

    const win = getMainWindow() ?? BrowserWindow.getAllWindows()[0]
    if (win && !win.isDestroyed()) {
      applyConfigToWindow(win)

      const wasVisible = win.isVisible()
      if (!wasVisible) {
        positionWindowOnDisplay(win)
        win.show() // 'show' event in manager.ts sends window:show
      } else {
        positionWindowOnDisplay(win)
      }

      if (win.isMinimized()) win.restore()
      win.focus()
      if (wasVisible) win.webContents.send('window:show')
    }
  })

  setSettingsReloadCallback(async () => {
    const win = getMainWindow() ?? BrowserWindow.getAllWindows()[0]
    if (win && !win.isDestroyed()) applyConfigToWindow(win)
  })

  // Flush any deeplink URL seen before the renderer was ready to receive
  // deeplink:open (cold start via OS "open with", or open-url before preloads loaded).
  setPreloadsLoadedCallback(() => {
    if (!pendingDeeplinkUrl) return
    const url = pendingDeeplinkUrl
    pendingDeeplinkUrl = undefined
    const result = handleDeeplinkUrl(url, 'external')
    if (!result.ok) {
      log.warn(`Deferred deeplink dispatch failed (${result.error}):`, redactDeeplinkUrl(url))
    }
  })

  app.whenReady().then(async () => {
    log.info('Electron app ready. Bootstrapping kernel...')

    log.silly('Registering custom protocols (nuxy-ext)')
    registerProtocols()

    log.silly('Registering IPC handlers')
    registerIpc()

    // Omnibar attachments (pasted images) are transient: drop the ones older than 24 h.
    cleanupAttachments()

    log.info('Scanning extensions...')
    await scanExtensions()

    log.info('Creating main window...')
    createMainWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        log.info('App activated with no windows — creating main window.')
        createMainWindow()
      }
    })

    log.info('Kernel bootstrap complete.')

    const socketPath = resolveSocketPath(process.env, os.tmpdir())
    if (fs.existsSync(socketPath)) {
      try {
        fs.unlinkSync(socketPath)
      } catch (e) {
        log.error('Failed to unlink existing socket:', e)
      }
    }

    const handleSocketCommand = (cmd: string): void => {
      // Island anchor traffic (GNOME extension) is frequent and needs no main window.
      if (handleIslandSocketCommand(cmd)) return
      log.info(`Received socket command: ${redactSocketCommand(cmd)}`)

      const win = getMainWindow() ?? BrowserWindow.getAllWindows()[0]
      if (!win || win.isDestroyed()) return

      if (!isPreloadsLoaded()) {
        log.warn(
          `Ignoring socket command "${redactSocketCommand(cmd)}" because preloads are not fully loaded yet.`
        )
        return
      }

      if (cmd.startsWith('open:')) {
        const url = cmd.slice('open:'.length)
        const result = handleDeeplinkUrl(url, 'external')
        if (!result.ok) {
          log.warn(`Socket deeplink dispatch failed (${result.error}):`, redactDeeplinkUrl(url))
        }
      } else if (cmd === 'toggle') {
        if (win.isVisible()) {
          tryHideMainWindow('socket-toggle', () => win.hide())
        } else {
          applyConfigToWindow(win)
          positionWindowOnDisplay(win)
          win.show() // 'show' event in manager.ts sends window:show
          if (win.isMinimized()) win.restore()
          win.focus()
        }
      } else if (cmd === 'show') {
        applyConfigToWindow(win)
        const wasVisible = win.isVisible()
        if (!wasVisible) {
          positionWindowOnDisplay(win)
          win.show() // 'show' event in manager.ts sends window:show
        } else {
          positionWindowOnDisplay(win)
        }
        if (win.isMinimized()) win.restore()
        win.focus()
        if (wasVisible) win.webContents.send('window:show')
      }
    }

    const server = net.createServer((socket) => {
      attachCommandReader(socket, handleSocketCommand, () => {
        log.warn(`Socket command over ${MAX_SOCKET_COMMAND_BYTES} bytes, connection dropped`)
      })
    })

    server.listen(socketPath, () => {
      if (!restrictSocketPermissions(socketPath)) {
        log.warn(`Could not restrict permissions of ${socketPath} to its owner`)
      }
      log.info(`Listening on UNIX socket at ${socketPath}`)
    })
  })

  // The admin helper also exits when its stdin closes; ending it here is the explicit path.
  app.on('will-quit', () => {
    getElevationService().stop()
  })

  app.on('window-all-closed', () => {
    log.info('All windows closed.')
    if (process.platform !== 'darwin') {
      log.silly('Platform is not darwin — quitting app.')
      app.quit()
    }
  })
}
