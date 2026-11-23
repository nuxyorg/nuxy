// cspell:words lnbm
import { flattenTranslations, interpolate, selectPlural } from '@nuxyorg/core'
import en from '../locales/en.json'
import type { Conversion, ConversionContext, Kind, Translate } from '../types.ts'
import { DEFAULT_SETTINGS } from '../utils/settings.ts'

const flat = flattenTranslations(en)

/** The English translator, as the kernel would build it. */
export const t: Translate = (key, vars, count) => {
  const template =
    (count === undefined ? undefined : selectPlural(flat, key, count, 'en')) ?? flat[key] ?? key
  return vars ? interpolate(template, vars) : template
}

/** 2026-11-24 10:00:00 UTC. */
export const NOW = Date.UTC(2026, 10, 24, 10, 0, 0)

export function ctx(over: Partial<ConversionContext> = {}): ConversionContext {
  return { t, locale: 'en', now: NOW, settings: { ...DEFAULT_SETTINGS }, ...over }
}

export function conversions(kind: Kind, input: string, c = ctx()): Conversion[] {
  return kind.conversions(input, c)
}

export function find(kind: Kind, input: string, id: string, c = ctx()): Conversion {
  const conv = conversions(kind, input, c).find((x) => x.id === id)
  if (!conv) throw new Error(`no conversion ${id} for ${input}`)
  return conv
}

export async function value(kind: Kind, input: string, id: string, c = ctx()): Promise<string> {
  return find(kind, input, id, c).run()
}

export function ids(kind: Kind, input: string, c = ctx()): string[] {
  return conversions(kind, input, c).map((x) => x.id)
}

/** Runs `fn` with the process time zone set to `zone`. */
export async function inZone<T>(zone: string, fn: () => T | Promise<T>): Promise<T> {
  const prev = process.env.TZ
  process.env.TZ = zone
  try {
    return await fn()
  } finally {
    if (prev === undefined) delete process.env.TZ
    else process.env.TZ = prev
  }
}

/** Base64URL without padding (test fixtures). */
export function b64url(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64url')
}

export function jwt(header: object, payload: object, signature = 'c2lnbmF0dXJl'): string {
  return `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}.${signature}`
}
