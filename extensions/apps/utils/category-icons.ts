import { SECTION_ALL, SECTION_FAVORITES } from './filter.ts'

/**
 * Map XDG desktop categories (and Apps sidebar sections) → icon-pack names.
 * Unknown categories fall back to `tag`.
 */
const CATEGORY_ICONS: Record<string, string> = {
  [SECTION_FAVORITES]: 'star',
  [SECTION_ALL]: 'grid',

  // Main categories (Desktop Menu Spec)
  AudioVideo: 'video',
  Audio: 'music',
  Video: 'video',
  Development: 'code',
  Education: 'notes',
  Game: 'gamepad',
  Graphics: 'image',
  Network: 'globe',
  Office: 'briefcase',
  Science: 'flask',
  Settings: 'settings',
  System: 'chip',
  Utility: 'tool',

  // Additional categories commonly seen in .desktop files
  Accessibility: 'eye',
  Building: 'package',
  Calendar: 'calendar',
  Chat: 'message',
  Clock: 'clock',
  Compression: 'archive',
  ConsoleOnly: 'shell',
  Core: 'package',
  DesktopSettings: 'settings',
  Documentation: 'document',
  Email: 'send',
  FileManager: 'folder',
  FileTools: 'file',
  Filesystem: 'folder',
  GUIDesigner: 'edit',
  IDE: 'code',
  InstantMessaging: 'message',
  Internet: 'globe',
  Monitor: 'gauge',
  PackageManager: 'package',
  Photography: 'image',
  Player: 'music',
  Presentation: 'image',
  Printing: 'printer',
  Publishing: 'document',
  RasterGraphics: 'image',
  Recorder: 'mic',
  RemoteAccess: 'globe',
  Screensaver: 'moon',
  Security: 'lock',
  Spreadsheet: 'list',
  TerminalEmulator: 'shell',
  TextEditor: 'edit',
  TrayIcon: 'pin',
  VectorGraphics: 'image',
  Viewer: 'eye',
  WebBrowser: 'globe',
  WebDevelopment: 'code',
  WordProcessor: 'document',
  X: 'chip',
}

/** Icon-pack name for a sidebar section or XDG category. */
export function iconForSection(section: string): string {
  return CATEGORY_ICONS[section] ?? 'tag'
}
