import type { StreamResult, StreamKind } from '../types.ts'

export type StreamKindFilter = 'all' | StreamKind
export type StreamQualityFilter = 'all' | '720p' | '1080p' | '2160p'
export type StreamSort = 'default' | 'quality' | 'seeders' | 'size'

export interface ParsedStreamMeta {
  quality: number
  seeders: number
  sizeBytes: number
}

const QUALITY_ORDER: Record<StreamQualityFilter, number> = {
  all: 0,
  '720p': 720,
  '1080p': 1080,
  '2160p': 2160,
}

/** Extract quality, seeders, and size hints from addon name/description text. */
export function parseStreamMeta(name: string, description: string): ParsedStreamMeta {
  const text = `${name} ${description}`.toLowerCase()

  let quality = 0
  const qualityMatch = text.match(/\b(2160|1080|720|480)p\b/)
  if (qualityMatch) quality = Number(qualityMatch[1])

  let seeders = 0
  const seedersMatch = text.match(/(?:👤\s*|seeders?\s*[:\s]+)(\d+)/i)
  if (seedersMatch) seeders = Number(seedersMatch[1])

  let sizeBytes = 0
  const sizeMatch = text.match(/([\d.]+)\s*(gb|mb|kb|gib|mib|kib)\b/i)
  if (sizeMatch) {
    const amount = Number(sizeMatch[1])
    const unit = sizeMatch[2]!.toLowerCase()
    if (unit.startsWith('g')) sizeBytes = amount * 1024 ** 3
    else if (unit.startsWith('m')) sizeBytes = amount * 1024 ** 2
    else sizeBytes = amount * 1024
  }

  return { quality, seeders, sizeBytes }
}

export function streamMatchesQuality(stream: StreamResult, filter: StreamQualityFilter): boolean {
  if (filter === 'all') return true
  const { quality } = parseStreamMeta(stream.name, stream.description)
  return quality === QUALITY_ORDER[filter]
}

export function filterStreams(
  streams: StreamResult[],
  kindFilter: StreamKindFilter,
  qualityFilter: StreamQualityFilter
): StreamResult[] {
  return streams.filter((stream) => {
    if (kindFilter !== 'all' && stream.kind !== kindFilter) return false
    return streamMatchesQuality(stream, qualityFilter)
  })
}

export function sortStreams(streams: StreamResult[], sort: StreamSort): StreamResult[] {
  if (sort === 'default') return streams

  const ranked = streams.map((stream, index) => ({
    stream,
    index,
    meta: parseStreamMeta(stream.name, stream.description),
  }))

  ranked.sort((a, b) => {
    if (sort === 'quality') return b.meta.quality - a.meta.quality || a.index - b.index
    if (sort === 'seeders') return b.meta.seeders - a.meta.seeders || a.index - b.index
    if (sort === 'size') return b.meta.sizeBytes - a.meta.sizeBytes || a.index - b.index
    return a.index - b.index
  })

  return ranked.map((entry) => entry.stream)
}

export function applyStreamFilters(
  streams: StreamResult[],
  kindFilter: StreamKindFilter,
  qualityFilter: StreamQualityFilter,
  sort: StreamSort
): StreamResult[] {
  return sortStreams(filterStreams(streams, kindFilter, qualityFilter), sort)
}
