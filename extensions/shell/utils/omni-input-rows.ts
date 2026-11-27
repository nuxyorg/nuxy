/**
 * Omnibar height in steps, like a tactile switch: one row (the text scrolls
 * sideways, as in a plain input) until it outgrows the field, then a snap to a
 * taller tier rather than one row per wrapped line.
 */
export const OMNI_ROW_TIERS = [1, 4, 8] as const

/** Back to one row only once the text takes up at most this share of the width. */
export const OMNI_COLLAPSE_RATIO = 0.7

export interface OmniRowsInput {
  /** Rows shown now. */
  rows: number
  /** Width of the text on a single line, in px. */
  textWidth: number
  /** Width the text has to fit in, in px. */
  fieldWidth: number
  /** Lines the text takes up when it wraps at `fieldWidth`. */
  wrappedLines: number
}

export function nextOmniRows({ rows, textWidth, fieldWidth, wrappedLines }: OmniRowsInput): number {
  if (fieldWidth <= 0) return 1
  const limit = rows > 1 ? fieldWidth * OMNI_COLLAPSE_RATIO : fieldWidth
  if (textWidth <= limit) return 1
  const expanded = OMNI_ROW_TIERS.slice(1)
  return expanded.find((tier) => wrappedLines <= tier) ?? expanded[expanded.length - 1]
}

let measureCtx: OffscreenCanvasRenderingContext2D | null | undefined

/** Single-line width of `text` in `field`'s font. */
export function measureOmniText(field: HTMLElement, text: string): number {
  if (!text) return 0
  if (measureCtx === undefined) {
    try {
      measureCtx =
        typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d')
    } catch {
      measureCtx = null
    }
  }
  const style = getComputedStyle(field)
  if (measureCtx) {
    measureCtx.font = style.font || `${style.fontSize} ${style.fontFamily}`
    return measureCtx.measureText(text).width
  }
  const fontSize = parseFloat(style.fontSize) || 14
  return text.length * fontSize * 0.55
}

/** One line's height in `field`, in px. */
export function omniLineHeight(field: HTMLElement): number {
  const style = getComputedStyle(field)
  // A unitless value ("1.4") would read as px; only trust a resolved length.
  const lineHeight = style.lineHeight.endsWith('px') ? parseFloat(style.lineHeight) : NaN
  if (lineHeight > 0) return lineHeight
  return (parseFloat(style.fontSize) || 14) * 1.4
}

/**
 * True when ArrowUp/ArrowDown should move the caret inside a wrapped (multi-row)
 * query instead of moving through the list. ArrowDown at the very end and
 * ArrowUp at the very start go on to the shell, so ↓ still reaches the results.
 */
export function omniCaretOwnsArrow(
  field: Pick<HTMLTextAreaElement, 'value' | 'wrap' | 'selectionStart' | 'selectionEnd'> | null,
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>
): boolean {
  if (!field || field.wrap !== 'soft') return false
  if (e.ctrlKey || e.altKey || e.metaKey) return false
  if (e.key === 'ArrowUp') return (field.selectionStart ?? 0) > 0
  if (e.key === 'ArrowDown') return (field.selectionEnd ?? 0) < field.value.length
  return false
}
