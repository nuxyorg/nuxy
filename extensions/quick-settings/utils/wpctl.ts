import type { AudioDevice, AudioState } from '../types.ts'
import type { Command } from './command.ts'

/** wpctl accepts up to 150% (with its own limit); the UI never goes higher. */
export const MAX_VOLUME_PERCENT = 150

// "│  *   79. TestPods      [vol: 0.42]" / "…  [vol: 0.00 MUTED]"
const DEVICE_RE = /^[\s│├└─]*(\*)?\s*(\d+)\.\s+(.*?)\s*(?:\[vol:\s*([\d.]+)(\s+MUTED)?\])?\s*$/
const SUBSECTION_RE = /^[\s│├└─]+([A-Za-z ]+):\s*$/

/**
 * Parses the `Audio` block of `wpctl status` into sinks and sources.
 * The default device is marked with `*`; other top-level blocks (Video, Settings) are ignored.
 */
export function parseWpctlStatus(output: string): AudioState {
  const result: AudioState = { sinks: [], sources: [] }
  let inAudio = false
  let list: AudioDevice[] | null = null

  for (const line of output.split('\n')) {
    if (/^\S/.test(line)) {
      inAudio = line.trim() === 'Audio'
      list = null
      continue
    }
    if (!inAudio) continue
    const sub = SUBSECTION_RE.exec(line)
    if (sub) {
      const name = sub[1].trim()
      list = name === 'Sinks' ? result.sinks : name === 'Sources' ? result.sources : null
      continue
    }
    if (!list) continue
    const m = DEVICE_RE.exec(line)
    if (!m) continue
    list.push({
      id: Number(m[2]),
      name: m[3].trim(),
      volume: m[4] !== undefined ? Number(m[4]) : 1,
      muted: Boolean(m[5]),
      isDefault: Boolean(m[1]),
    })
  }
  return result
}

/** Parses `wpctl get-volume ID` ("Volume: 0.42 [MUTED]"). */
export function parseGetVolume(output: string): { volume: number; muted: boolean } | null {
  const m = /Volume:\s*([\d.]+)(\s*\[MUTED\])?/.exec(output)
  if (!m) return null
  return { volume: Number(m[1]), muted: Boolean(m[2]) }
}

export function clampPercent(percent: number): number {
  return Math.min(MAX_VOLUME_PERCENT, Math.max(0, Math.round(percent)))
}

function checkId(id: number): string {
  if (!Number.isInteger(id) || id < 0) throw new Error(`Invalid audio device id: ${String(id)}`)
  return String(id)
}

export function wpctlSetDefault(id: number): Command {
  return { cmd: 'wpctl', args: ['set-default', checkId(id)] }
}

export function wpctlSetVolume(id: number, percent: number): Command {
  const value = (clampPercent(percent) / 100).toFixed(2)
  return { cmd: 'wpctl', args: ['set-volume', checkId(id), value] }
}

export function wpctlToggleMute(id: number): Command {
  return { cmd: 'wpctl', args: ['set-mute', checkId(id), 'toggle'] }
}

/** Volume of a device as a whole percent. */
export function volumePercent(device: Pick<AudioDevice, 'volume'>): number {
  return Math.round(device.volume * 100)
}

/**
 * A short device name for the dashboard: the monitor in brackets for HDMI /
 * DisplayPort outputs, otherwise the name without the generic controller and
 * profile words. The full name stays in the device menu.
 */
export function shortDeviceName(name: string): string {
  const bracket = /\[([^\]]+)\]\s*$/.exec(name)?.[1]?.trim()
  if (bracket) return bracket
  const short = name
    .replace(/\((HDMI|IEC958|DisplayPort)[^)]*\)/gi, '')
    .replace(/\b(High Definition|HD)\s+Audio Controller\b/gi, '')
    .replace(/\bAudio Controller\b/gi, '')
    .replace(/\b(Digital|Analog) Stereo\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return short || name
}
