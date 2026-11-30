import { describe, it, expect } from 'vitest'
import type { NowPlaying } from '@nuxyorg/core'
import { choosePlayer, playerName, stepPlayer } from '../utils/players.ts'

const p = (source: string, playing: boolean): NowPlaying => ({ source, playing, title: source })
const was = (entries: Record<string, boolean>) => new Map(Object.entries(entries))

describe('playerName', () => {
  it('pretty-prints HA and MPRIS sources', () => {
    expect(playerName('ha:media_player.living_room_tv')).toBe('Living room tv')
    expect(playerName('spotify')).toBe('Spotify')
  })
})

describe('choosePlayer', () => {
  it('is null without players', () => {
    expect(choosePlayer([], 'spotify', was({}))).toBeNull()
  })

  it('starts with a playing player, else the first one', () => {
    expect(choosePlayer([p('a', false), p('b', true)], null, was({}))).toBe('b')
    expect(choosePlayer([p('a', false), p('b', false)], null, was({}))).toBe('a')
  })

  it('stays on the selected player when it pauses, even if another one keeps playing', () => {
    const players = [p('spotify', false), p('firefox', true)]
    expect(choosePlayer(players, 'spotify', was({ spotify: true, firefox: true }))).toBe('spotify')
  })

  it('follows a player that starts playing while the selected one is paused', () => {
    const players = [p('spotify', false), p('firefox', true)]
    expect(choosePlayer(players, 'spotify', was({ spotify: false, firefox: false }))).toBe(
      'firefox'
    )
    // A player that shows up already playing counts as starting.
    expect(choosePlayer(players, 'spotify', was({ spotify: false }))).toBe('firefox')
  })

  it('does not leave a playing selection when another one starts', () => {
    const players = [p('spotify', true), p('firefox', true)]
    expect(choosePlayer(players, 'spotify', was({ spotify: true, firefox: false }))).toBe('spotify')
  })

  it('picks again when the selected player is gone', () => {
    expect(choosePlayer([p('firefox', false)], 'spotify', was({ spotify: true }))).toBe('firefox')
  })
})

describe('stepPlayer', () => {
  const players = [p('a', false), p('b', true), p('c', false)]
  it('cycles both ways', () => {
    expect(stepPlayer(players, 'a', 1)).toBe('b')
    expect(stepPlayer(players, 'c', 1)).toBe('a')
    expect(stepPlayer(players, 'a', -1)).toBe('c')
    expect(stepPlayer(players, 'zzz', 1)).toBe('a')
    expect(stepPlayer([], 'a', 1)).toBeNull()
  })
})

describe('playerName', () => {
  it('turns a bus-name suffix into a name', () => {
    expect(playerName('spotify')).toBe('Spotify')
    expect(playerName('firefox.instance_1_101')).toBe('Firefox')
    expect(playerName(undefined)).toBe('')
  })
})
