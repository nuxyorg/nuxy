import { describe, it, expect } from 'vitest'
import { parseLyrics, parseTimestamp } from '../utils/lrc.ts'

describe('parseTimestamp', () => {
  it('reads mm:ss, mm:ss.xx, mm:ss.xxx and mm:ss:xx', () => {
    expect(parseTimestamp('01:02')).toBe(62_000)
    expect(parseTimestamp('01:02.5')).toBe(62_500)
    expect(parseTimestamp('01:02.50')).toBe(62_500)
    expect(parseTimestamp('01:02.505')).toBe(62_505)
    expect(parseTimestamp('01:02:50')).toBe(62_500)
    expect(parseTimestamp('x')).toBeNull()
  })
})

describe('parseLyrics', () => {
  it('returns no lines for empty or untimed text (plain lyrics are kept)', () => {
    expect(parseLyrics('')).toEqual({ synced: false, lines: [], plain: [] })
    expect(parseLyrics('Hello\n\nworld')).toEqual({
      synced: false,
      lines: [],
      plain: ['Hello', 'world'],
    })
  })

  it('reads line timestamps, sorts them and ends each line at the next one', () => {
    const { synced, lines } = parseLyrics('[ar:Someone]\n[00:05.00]Second\n[00:01.00]First\n', 9000)
    expect(synced).toBe(true)
    expect(lines.map((l) => [l.text, l.start, l.end])).toEqual([
      ['First', 1000, 5000],
      ['Second', 5000, 9000],
    ])
  })

  it('repeats a line for every leading timestamp', () => {
    const { lines } = parseLyrics('[00:01.00][00:10.00]Chorus\n[00:05.00]Verse')
    expect(lines.map((l) => [l.text, l.start])).toEqual([
      ['Chorus', 1000],
      ['Verse', 5000],
      ['Chorus', 10_000],
    ])
  })

  it('keeps empty timed lines as breaks', () => {
    const { lines } = parseLyrics('[00:01.00]Sing\n[00:04.00]\n[00:20.00]Again')
    expect(lines[1]).toMatchObject({ text: '', start: 4000, end: 20_000, words: [] })
  })

  it('applies the [offset:] tag (positive = earlier)', () => {
    const { lines } = parseLyrics('[offset:+500]\n[00:02.00]A\n[00:04.00]B')
    expect(lines.map((l) => l.start)).toEqual([1500, 3500])
  })

  it('uses enhanced-LRC word tags when present', () => {
    const { lines } = parseLyrics(
      '[00:10.00]<00:10.00>Hello <00:10.60>bright <00:11.20>world<00:12.00>\n[00:15.00]Next'
    )
    expect(lines[0].timing).toBe('word')
    expect(lines[0].text).toBe('Hello bright world')
    expect(lines[0].words).toEqual([
      { text: 'Hello', start: 10_000, end: 10_600 },
      { text: 'bright', start: 10_600, end: 11_200 },
      { text: 'world', start: 11_200, end: 12_000 },
    ])
  })

  it('a last tagged word without a closing tag ends with the line', () => {
    const { lines } = parseLyrics('[00:01.00]<00:01.00>Hi <00:01.50>there\n[00:03.00]x')
    expect(lines[0].words.at(-1)).toEqual({ text: 'there', start: 1500, end: 3000 })
  })

  it('estimates word timings across the line, longer words get more time', () => {
    const { lines } = parseLyrics('[00:00.00]I love everything\n[00:10.00]x')
    const [line] = lines
    expect(line.timing).toBe('estimated')
    expect(line.words.map((w) => w.text)).toEqual(['I', 'love', 'everything'])
    expect(line.words[0].start).toBe(0)
    for (let i = 1; i < line.words.length; i++) {
      expect(line.words[i].start).toBe(line.words[i - 1].end)
    }
    const dur = (i: number) => line.words[i].end - line.words[i].start
    expect(dur(2)).toBeGreaterThan(dur(1))
    expect(dur(1)).toBeGreaterThan(dur(0))
    // Singing time is capped so a long gap before the next line is not all fill.
    expect(line.words.at(-1)!.end).toBeLessThan(10_000)
  })

  it('a short gap bounds the estimate', () => {
    const { lines } = parseLyrics('[00:00.00]A very long line of words here\n[00:01.00]x')
    expect(lines[0].words.at(-1)!.end).toBe(1000)
  })

  it('the last line ends at the track length or a few seconds later', () => {
    expect(parseLyrics('[00:01.00]End', 4000).lines[0].end).toBe(4000)
    expect(parseLyrics('[00:01.00]End').lines[0].end).toBeGreaterThan(1000)
  })
})
