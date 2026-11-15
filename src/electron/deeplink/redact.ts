/**
 * Log-safe forms of deeplink URLs. A deeplink's query (and fragment) can carry
 * signed download URLs, tokens or cookies, so logs above `silly` show only the
 * extension id and path. Log the raw value separately at `silly` when needed.
 */

const INVALID = '<invalid deeplink>'

/** `nuxy://<id>/<path>` without query or fragment; never echoes an unparsable value. */
export function redactDeeplinkUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return INVALID
  }
  if (url.protocol !== 'nuxy:' || !url.hostname) return INVALID
  const path = url.pathname.replace(/\/+$/, '')
  return `nuxy://${url.hostname}${path}`
}

/** Control-socket command with the URL of an `open:` command redacted. */
export function redactSocketCommand(cmd: string): string {
  if (cmd.startsWith('open:')) return `open:${redactDeeplinkUrl(cmd.slice('open:'.length))}`
  return cmd
}
