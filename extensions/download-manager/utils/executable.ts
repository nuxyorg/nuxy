/**
 * File types the system opener would run rather than show: launchers, scripts,
 * installers. "Open" shows these in their folder instead, so a download (or an
 * edited queue file) can never start a program from a single key press.
 */
const EXECUTABLE_EXTENSIONS = new Set([
  // Linux
  'desktop',
  'sh',
  'bash',
  'zsh',
  'fish',
  'csh',
  'ksh',
  'run',
  'bin',
  'appimage',
  'flatpakref',
  'deb',
  'rpm',
  'py',
  'pl',
  'rb',
  'jar',
  // macOS
  'command',
  'tool',
  'app',
  'pkg',
  'workflow',
  'scpt',
  'terminal',
  // Windows
  'exe',
  'msi',
  'msix',
  'bat',
  'cmd',
  'com',
  'scr',
  'pif',
  'ps1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'lnk',
  'url',
  'reg',
  'cpl',
])

/** Whether opening `path` would run it (by extension, case-insensitive). */
export function isExecutablePath(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  return EXECUTABLE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())
}
