// cspell:words canberra oga paplay gsettings
import { spawn, execFile } from 'child_process'
import { existsSync } from 'fs'
import { kernelLogger } from '@nuxyorg/core'
import { EXTRACTED_DIR } from '../config/paths.js'
import { resolveExtensionFile } from '../protocol/resolve.js'

const log = kernelLogger.child('Sound')

/** Sound names (`alarm-clock-elapsed`, `glass-bell`, …). Never a path or a flag. */
const SOUND_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
/** GNOME Clocks' alarm sounds, played from their files (they are not in a sound theme). */
const GNOME_ALARMS_DIR = '/usr/share/sounds/gnome/default/alarms'
const FREEDESKTOP_DIR = '/usr/share/sounds/freedesktop/stereo'
/** Playback volume (0–1): reminders and alerts should not be startling. */
const VOLUME = 0.2
/** Players for a sound file with their volume flag, tried in order. */
const FILE_PLAYERS: Array<[string, string]> = [
  ['pw-play', `--volume=${VOLUME}`],
  // PulseAudio volume: 65536 = 100%.
  ['paplay', `--volume=${Math.round(65536 * VOLUME)}`],
]
/** canberra takes a dB gain. */
const CANBERRA_DB = (20 * Math.log10(VOLUME)).toFixed(2)

let canberraMissing = false

export function isSoundName(name: unknown): name is string {
  return typeof name === 'string' && SOUND_NAME_RE.test(name)
}

/** `<extension>/sounds/<name>.oga` from the extension's own folder (never the shared root). */
function extensionSoundFile(name: string, extId: string): string | null {
  const hit = resolveExtensionFile(extId, `sounds/${name}.oga`)
  return hit && hit.extDir !== EXTRACTED_DIR ? hit.absolutePath : null
}

/**
 * File to play for `name`: the calling extension's `sounds/<name>.oga`, else a
 * GNOME Clocks alarm (`glass-bell` → …/alarms/glass-bell.oga). Null = theme sound.
 */
export function resolveSoundFile(name: string, extId?: string): string | null {
  if (!isSoundName(name)) return null
  const own = extId ? extensionSoundFile(name, extId) : null
  if (own) return own
  const file = `${GNOME_ALARMS_DIR}/${name}.oga`
  return existsSync(file) ? file : null
}

/** GNOME Do Not Disturb hides notification banners. False when it cannot be read. */
export function isDoNotDisturb(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'gsettings',
      ['get', 'org.gnome.desktop.notifications', 'show-banners'],
      (err, stdout) => resolve(!err && String(stdout).trim() === 'false')
    )
  })
}

function run(cmd: string, args: string[], onMissing: () => void): void {
  const child = spawn(cmd, args, { stdio: 'ignore' })
  child.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') onMissing()
    else log.warn(`${cmd} failed`, { error: err.message })
  })
  child.unref?.()
}

function playFile(file: string, players = FILE_PLAYERS): void {
  const [entry, ...rest] = players
  if (!entry) {
    log.warn('No sound player found (canberra-gtk-play, pw-play, paplay)')
    return
  }
  const [player, volume] = entry
  run(player, [volume, file], () => playFile(file, rest))
}

/**
 * Plays a sound, fire-and-forget, unless GNOME's Do Not Disturb is on. An
 * extension's own sound or a GNOME alarm plays from its file; other names go through
 * `canberra-gtk-play` (the user's sound theme), else the freedesktop `.oga`.
 */
export async function playThemeSound(name: string, extId?: string): Promise<void> {
  if (!isSoundName(name)) return
  if (await isDoNotDisturb()) return
  const alarm = resolveSoundFile(name, extId)
  if (alarm) return playFile(alarm)
  const fallback = () => {
    const file = `${FREEDESKTOP_DIR}/${name}.oga`
    if (existsSync(file)) playFile(file)
  }
  if (canberraMissing) return fallback()
  run('canberra-gtk-play', ['-i', name, '-d', 'Nuxy', '-V', CANBERRA_DB], () => {
    canberraMissing = true
    fallback()
  })
}

export function __resetSoundForTests(): void {
  canberraMissing = false
}
