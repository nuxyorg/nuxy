import type { NowPlaying } from '@nuxyorg/core'

/**
 * Which player to follow. The selection sticks: pausing it does not hand the
 * island to another player that happens to be playing. It moves only when the
 * selected player is gone, or when another player *starts* playing while the
 * selected one is paused. `wasPlaying` is each source's state at the last poll.
 */
export function choosePlayer(
  players: NowPlaying[],
  selected: string | null,
  wasPlaying: Map<string, boolean>
): string | null {
  if (players.length === 0) return null
  const current = selected ? players.find((p) => p.source === selected) : undefined
  if (current) {
    if (current.playing) return selected
    const started = players.find(
      (p) => p.playing && p.source !== selected && wasPlaying.get(p.source ?? '') !== true
    )
    return started?.source ?? selected
  }
  return (players.find((p) => p.playing) ?? players[0]!).source ?? null
}

/** Next (`1`) or previous (`-1`) player after `selected`, wrapping around. */
export function stepPlayer(
  players: NowPlaying[],
  selected: string | null,
  step: 1 | -1
): string | null {
  if (players.length === 0) return null
  const i = players.findIndex((p) => p.source === selected)
  if (i < 0) return players[0]!.source ?? null
  return players[(i + step + players.length) % players.length]!.source ?? null
}

/** `firefox.instance_1_101` → `Firefox`; `ha:media_player.tv` → `Tv`. */
export function playerName(source: string | undefined): string {
  if (!source) return ''
  if (source.startsWith('ha:')) {
    const id = source.slice(3)
    const leaf = id.includes('.') ? id.slice(id.indexOf('.') + 1) : id
    const pretty = leaf.replace(/_/g, ' ')
    return pretty ? pretty[0]!.toUpperCase() + pretty.slice(1) : 'Home Assistant'
  }
  const base = source.split('.')[0] ?? ''
  return base ? base[0]!.toUpperCase() + base.slice(1) : ''
}
