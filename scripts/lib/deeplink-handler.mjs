/** Helpers for `pnpm deeplink-handler:install` / `:uninstall` (tested in deeplink-handler.test.mjs). */

export const DESKTOP_FILE = 'nuxy-open.desktop'
export const MIME = 'x-scheme-handler/nuxy'

/** The `.desktop` entry that makes `scripts/nuxy-open.mjs` the `nuxy://` handler. */
export function buildDesktopEntry(nodePath, openerPath) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=Nuxy Link Handler',
    'Comment=Open nuxy:// links in Nuxy',
    `Exec="${nodePath}" "${openerPath}" %u`,
    `MimeType=${MIME};`,
    'NoDisplay=true',
    'StartupNotify=false',
    'Terminal=false',
    '',
  ].join('\n')
}

/** `mimeapps.list` text without the lines that point `nuxy://` at our desktop file. */
export function removeMimeDefault(text) {
  const ours = new RegExp(`^${MIME.replace('/', '\\/')}=${DESKTOP_FILE.replace('.', '\\.')};?\\s*$`)
  return text
    .split('\n')
    .filter((line) => !ours.test(line))
    .join('\n')
}
