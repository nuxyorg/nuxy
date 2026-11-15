import type { ExtensionDeeplinkConfig } from '@nuxyorg/core'

export type DeeplinkConfigValidation = { ok: true } | { ok: false; error: string }

/**
 * Validates the optional `manifest.deeplinks` field:
 * ```json
 * "deeplinks": { "schemes": ["add", "extension/:extId"], "background": ["add"] }
 * ```
 * `background` (optional) lists the schemes delivered to the worker without
 * showing the window; each entry must also be in `schemes`.
 * `schemes` entries are path templates matched against the `path` segment of
 * a `nuxy://<extension-id>/<path>` URL (after the host). Segments prefixed
 * with `:` are named parameters. Entries must not start with a leading slash
 * — paths are always relative to the extension id.
 */
export function validateDeeplinksConfig(
  deeplinks: ExtensionDeeplinkConfig | undefined
): DeeplinkConfigValidation {
  if (deeplinks === undefined) return { ok: true }

  if (typeof deeplinks !== 'object' || deeplinks === null || Array.isArray(deeplinks)) {
    return { ok: false, error: '"deeplinks" must be an object' }
  }

  if (!Array.isArray(deeplinks.schemes)) {
    return { ok: false, error: '"deeplinks.schemes" must be an array of strings' }
  }

  for (const scheme of deeplinks.schemes) {
    if (typeof scheme !== 'string') {
      return { ok: false, error: `"deeplinks.schemes" entry is not a string: ${String(scheme)}` }
    }
    if (scheme.startsWith('/')) {
      return {
        ok: false,
        error: `"deeplinks.schemes" entry must not start with "/": "${scheme}"`,
      }
    }
  }

  if (deeplinks.background !== undefined) {
    if (!Array.isArray(deeplinks.background)) {
      return { ok: false, error: '"deeplinks.background" must be an array of strings' }
    }
    for (const entry of deeplinks.background) {
      if (typeof entry !== 'string') {
        return {
          ok: false,
          error: `"deeplinks.background" entry is not a string: ${String(entry)}`,
        }
      }
      if (!deeplinks.schemes.includes(entry)) {
        return {
          ok: false,
          error: `"deeplinks.background" entry is not in "deeplinks.schemes": "${entry}"`,
        }
      }
    }
  }

  return { ok: true }
}

/**
 * Whether a deeplink `path` is a **background** deeplink of the extension:
 * it matches an entry of `deeplinks.background` (same matching rules as
 * `schemes`). Background deeplinks never show the window; dispatch delivers
 * them straight to the extension's worker (`core.deeplinks.onBackground`).
 */
export function isBackgroundDeeplink(
  deeplinks: ExtensionDeeplinkConfig | undefined,
  path: string
): boolean {
  if (!path) return false
  return matchDeeplinkScheme(deeplinks?.background, path)
}

/**
 * Whether `path` (a deeplink path without leading/trailing slashes, e.g.
 * "extension/com.nuxy.nyaa") matches one of the extension's declared
 * `deeplinks.schemes`. Literal segments compare case-sensitively; a `:name`
 * segment matches exactly one non-empty segment. No schemes → no match.
 *
 * Dispatch rejects every non-empty path that does not match, so a manifest's
 * `schemes` list is the whole deeplink surface of that extension.
 */
export function matchDeeplinkScheme(schemes: readonly string[] | undefined, path: string): boolean {
  if (!schemes || schemes.length === 0) return false
  const segments = path.split('/')
  return schemes.some((scheme) => {
    const pattern = scheme.split('/')
    if (pattern.length !== segments.length) return false
    return pattern.every((part, i) => {
      const segment = segments[i]
      if (part.startsWith(':')) return segment.length > 0
      return part === segment
    })
  })
}
