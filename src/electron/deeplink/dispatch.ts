import {
  DEEPLINK_OPEN_CHANNEL,
  kernelLogger,
  type DeeplinkPayload,
  type DeeplinkSource,
} from '@nuxyorg/core'
import { parseDeeplinkUrl } from './parse.js'
import { getExtensionById, resolveExtensionId } from '../extensions/registry.js'
import { matchDeeplinkScheme } from './manifest.js'
import { redactDeeplinkUrl } from './redact.js'
import { getMainWindow } from '../window/manager.js'

const log = kernelLogger.child('Deeplink')

export type DeeplinkDispatchResult =
  | { ok: true }
  | {
      ok: false
      error: 'invalid-url' | 'unknown-extension' | 'scheme-not-allowed' | 'no-window'
    }

/**
 * Parses a raw `nuxy://...` URL, resolves the extension id against the live
 * extension registry, and — if a main window exists — shows/focuses it and
 * sends a `deeplink:open` IPC event with the resolved `DeeplinkPayload`.
 *
 * Called from: `open-url` (macOS), `second-instance` argv parsing
 * (Linux/Windows), and the `/tmp/nuxy.sock` control socket (`--open` command)
 * — all `external` — and from the renderer, notification and island clicks
 * (`internal`). `source` defaults to `external` so a forgotten argument
 * errs on the side of treating the link as untrusted.
 */
export function handleDeeplinkUrl(
  raw: string,
  source: DeeplinkSource = 'external'
): DeeplinkDispatchResult {
  const parsed = parseDeeplinkUrl(raw)
  if (!parsed) {
    log.warn(`Failed to parse deeplink URL: ${redactDeeplinkUrl(raw)}`)
    log.silly(`Unparsable deeplink URL: ${raw}`)
    return { ok: false, error: 'invalid-url' }
  }

  const resolvedId = resolveExtensionId(parsed.extensionId)
  const ext = resolvedId ? getExtensionById(resolvedId) : undefined
  if (!resolvedId || !ext) {
    log.warn(`Deeplink targets unknown extension: ${parsed.extensionId}`)
    return { ok: false, error: 'unknown-extension' }
  }

  // A non-empty path must match the manifest's `deeplinks.schemes`; that list
  // is the extension's entire deeplink surface. An empty path only opens the
  // tool, so its query is dropped: nothing reaches the tool from it.
  if (parsed.path && !matchDeeplinkScheme(ext.manifest.deeplinks?.schemes, parsed.path)) {
    log.warn(`Deeplink path not declared by "${ext.id}": ${parsed.path}`)
    return { ok: false, error: 'scheme-not-allowed' }
  }

  const win = getMainWindow()
  if (!win || win.isDestroyed()) {
    log.warn(`No main window available to dispatch deeplink: ${redactDeeplinkUrl(raw)}`)
    return { ok: false, error: 'no-window' }
  }

  const payload: DeeplinkPayload = {
    extensionId: ext.id,
    path: parsed.path,
    query: parsed.path ? parsed.query : {},
    source,
  }

  const wasVisible = win.isVisible()
  if (!wasVisible) {
    win.show()
  }
  if (win.isMinimized()) win.restore()
  win.focus()

  log.info(`Dispatching ${source} deeplink to "${ext.id}" (path "${payload.path}")`)
  log.silly(`Deeplink payload for "${ext.id}"`, payload)
  win.webContents.send(DEEPLINK_OPEN_CHANNEL, payload)

  return { ok: true }
}
