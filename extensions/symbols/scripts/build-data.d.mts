import type { RawBase, RawNames } from '../types.ts'

export interface BuiltData {
  base: RawBase
  names: Record<'en' | 'tr' | 'ja', RawNames>
  unicode: {
    names: string
    ranges: string
    blocks: string
    scripts: string
    confusables: string
    entities: Record<string, string>
  }
}

export const LANGS: string[]
export const CATEGORIES: string[]
export const SOURCES: Record<string, string>
export function parseEmojiTest(text: string): {
  version: string
  emoji: Array<{ char: string; group: string; subgroup: string }>
  qualified: Set<string>
}
export function parseUnicodeData(text: string): {
  names: Map<number, { name: string; gc: string }>
  ranges: Array<{ start: number; end: number; label: string }>
}
export function parseBlocks(text: string): {
  version: string
  blocks: Array<{ start: number; end: number; name: string }>
}
export function parseScripts(text: string): string[]
export function parseConfusables(text: string): Map<number, string>
export function applyTone(char: string, modifier: number, bases: Set<number>): string
export function buildData(src: unknown): BuiltData
export function tsString(text: string): string
export function renderModules(data: BuiltData, version: string): Record<string, string>
