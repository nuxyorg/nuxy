import type { ConversionContext, Detection, InlineAnswer, Kind, KindId } from '../types.ts'
import { base64Kind } from './kinds/base64.ts'
import { chmodKind } from './kinds/chmod.ts'
import { cidrKind } from './kinds/cidr.ts'
import { colorKind } from './kinds/color.ts'
import { cronKind } from './kinds/cron.ts'
import { durationKind } from './kinds/duration.ts'
import { generateKind } from './kinds/generate.ts'
import { httpKind } from './kinds/http-status.ts'
import { jsonKind } from './kinds/json.ts'
import { jwtKind } from './kinds/jwt.ts'
import { numberKind } from './kinds/number.ts'
import { textKind } from './kinds/text.ts'
import { dateKind, unixKind } from './kinds/time.ts'
import { urlKind } from './kinds/url.ts'
import { uuidKind } from './kinds/uuid.ts'

/** A kind scoring under this never answers in the omnibar. */
export const INLINE_THRESHOLD = 0.8

/** Every kind except `generate`; the order breaks ties between equal scores. */
export const KINDS: Kind[] = [
  jsonKind,
  jwtKind,
  uuidKind,
  cidrKind,
  cronKind,
  urlKind,
  unixKind,
  dateKind,
  durationKind,
  colorKind,
  chmodKind,
  httpKind,
  numberKind,
  base64Kind,
  textKind,
  generateKind,
]

const BY_ID = new Map<KindId, Kind>(KINDS.map((k) => [k.kind, k]))

export function getKind(id: KindId): Kind | undefined {
  return BY_ID.get(id)
}

/** Every kind `input` might be, best first; `text` is always last at 0.1. */
export function detect(raw: string): Detection[] {
  const input = raw.trim()
  if (!input) return [{ kind: 'generate', score: 1 }]
  const found: Detection[] = []
  for (const k of KINDS) {
    if (k.kind === 'generate') continue
    const score = k.detect(input)
    if (score > 0) found.push({ kind: k.kind, score })
  }
  // Stable sort keeps the KINDS order for ties.
  return found.sort((a, b) => b.score - a.score)
}

/** The one-line omnibar answer: the best kind scoring ≥ 0.8 that has an inline conversion. */
export function inlineAnswer(raw: string, ctx: ConversionContext): InlineAnswer | null {
  const input = raw.trim()
  if (!input) return null
  for (const d of detect(input)) {
    if (d.score < INLINE_THRESHOLD) break
    const conv = getKind(d.kind)
      ?.conversions(input, ctx)
      .find((c) => c.inline && !c.tone)
    if (!conv) continue
    const title = conv.run()
    if (typeof title === 'string' && title) return { kind: d.kind, score: d.score, title }
  }
  return null
}
