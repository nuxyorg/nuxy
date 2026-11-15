/**
 * Core of `scripts/nuxy-open.mjs`, the OS handler for `nuxy://` URLs.
 * Pure apart from the injected `send` / `coldStart` / `exists`, so it is
 * unit-tested (`nuxy-open.test.mjs`). Never prints or logs the URL: background
 * deeplinks (Beaver) carry encrypted packets, foreground ones may carry paths.
 */
import path from 'node:path'

/** Same limit as the kernel (`MAX_DEEPLINK_URL_LENGTH`). */
export const MAX_URL_LENGTH = 64 * 1024

/** Same lookup as the app (src/electron/bootstrap/socket-path.ts). */
export function resolveSocketPath(env, tmpdir) {
  if (env.NUXY_SOCKET_PATH) return env.NUXY_SOCKET_PATH
  const runtimeDir = env.XDG_RUNTIME_DIR
  return path.join(runtimeDir && path.isAbsolute(runtimeDir) ? runtimeDir : tmpdir, 'nuxy.sock')
}

/** `bg=1` marks a background deeplink: it must never start Nuxy. */
export function isBackgroundUrl(url) {
  try {
    return new URL(url).searchParams.get('bg') === '1'
  } catch {
    return false
  }
}

/**
 * Hands `url` to a running Nuxy over the control socket. When Nuxy is not
 * running, a background URL is dropped and a foreground URL cold-starts Nuxy.
 *
 * @returns {'invalid' | 'sent' | 'dropped' | 'started'}
 */
export async function openNuxyUrl(url, { env, tmpdir, exists, send, coldStart }) {
  if (typeof url !== 'string' || !url.startsWith('nuxy://') || url.length > MAX_URL_LENGTH) {
    return 'invalid'
  }
  const socketPath = resolveSocketPath(env, tmpdir)
  if (exists(socketPath)) {
    try {
      await send(socketPath, `open:${url}\n`)
      return 'sent'
    } catch {
      // Stale socket file (Nuxy was killed): treat as not running.
    }
  }
  if (isBackgroundUrl(url)) return 'dropped'
  await coldStart(url)
  return 'started'
}
