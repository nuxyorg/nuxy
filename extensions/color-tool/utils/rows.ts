import type {
  Color,
  ColorQuery,
  ColorSettings,
  FormatId,
  FormatOptions,
  PaletteColor,
  ThemeToken,
  Translate,
} from '../types.ts'
import { inGamut } from './convert.ts'
import { apca, contrastRatio, ratioText, wcagLevels } from './contrast.ts'
import { CVD_TYPES, simulate } from './cvd.ts'
import { fixContrast, WCAG_TARGET } from './fix.ts'
import { FORMAT_IDS, formatColor, num, SRGB_FORMATS } from './format.ts'
import { hexToColor, nearestCss, nearestTailwind } from './names.ts'
import { exportCssVars, exportTailwind, gradient, harmonies, shades } from './palette.ts'
import { closestToken } from './theme.ts'

export type SectionId =
  | 'image'
  | 'favourite'
  | 'recent'
  | 'formats'
  | 'names'
  | 'contrast'
  | 'palette'
  | 'harmony'
  | 'export'
  | 'vision'
  | 'theme'

export const SECTION_ORDER: SectionId[] = [
  'image',
  'favourite',
  'recent',
  'formats',
  'names',
  'contrast',
  'palette',
  'harmony',
  'export',
  'vision',
  'theme',
]

/** Name used by the palette exports. */
export const EXPORT_NAME = 'brand'

export interface Row {
  key: string
  section: SectionId
  label: string
  /** What Enter copies. */
  value: string
  /** Swatch; null for text-only rows (exports). */
  color: Color | null
  meta?: string
  tone?: 'success' | 'warning' | 'error'
  /** ⇧Enter makes `color` the current color. */
  use?: boolean
  /** Multi-line value (shown as code). */
  block?: boolean
}

export interface RowContext {
  t: Translate
  settings: ColorSettings
  recents: string[]
  favourites: string[]
  image: PaletteColor[] | null
  tokens: ThemeToken[]
}

function colorRow(
  key: string,
  section: SectionId,
  label: string,
  color: Color,
  ctx: RowContext,
  extra: Partial<Row> = {}
): Row {
  const opts: FormatOptions = { hexCase: ctx.settings.hexCase }
  return {
    key,
    section,
    label,
    value: formatColor(color, ctx.settings.defaultFormat, opts),
    color,
    use: true,
    ...extra,
  }
}

function emptyRows(ctx: RowContext): Row[] {
  const opts: FormatOptions = { hexCase: ctx.settings.hexCase }
  const rows: Row[] = []
  ;(ctx.image ?? []).forEach((p, i) => {
    const c = hexToColor(p.hex)
    rows.push(
      colorRow(`image:${i}`, 'image', formatColor(c, 'hex', opts), c, ctx, {
        meta: `${Math.round(p.share * 100)}%`,
      })
    )
  })
  for (const [section, list] of [
    ['favourite', ctx.favourites],
    ['recent', ctx.recents],
  ] as const) {
    for (const hex of list) {
      const c = hexToColor(hex)
      rows.push(colorRow(`${section}:${hex}`, section, formatColor(c, 'hex', opts), c, ctx))
    }
  }
  return rows
}

function formatRows(c: Color, ctx: RowContext): Row[] {
  const { t } = ctx
  const outside = !inGamut(c)
  return FORMAT_IDS.map((id: FormatId) => {
    let meta: string | undefined
    if (outside && SRGB_FORMATS.includes(id)) meta = t('format.mapped')
    if (outside && id === 'p3') meta = t('format.outOfSrgb')
    return {
      key: `format:${id}`,
      section: 'formats' as const,
      label: t(`format.${id}`),
      value: formatColor(c, id, { hexCase: ctx.settings.hexCase }),
      color: null,
      meta,
      tone: meta ? ('warning' as const) : undefined,
    }
  })
}

function nameRows(c: Color, ctx: RowContext): Row[] {
  const { t } = ctx
  const css = nearestCss(c)
  const tw = nearestTailwind(c, ctx.settings.tailwindVersion)
  const near = (name: string, delta: number) => t('names.near', { name, delta: delta.toFixed(1) })
  return [
    {
      key: 'name:css',
      section: 'names',
      label: t('names.css'),
      value: css.name,
      color: css.color,
      meta: near(css.name, css.deltaE),
      use: true,
    },
    {
      key: 'name:tailwind',
      section: 'names',
      label: t('names.tailwind', { version: ctx.settings.tailwindVersion }),
      value: tw.name,
      color: tw.color,
      meta: near(tw.name, tw.deltaE),
      use: true,
    },
  ]
}

function verdict(ratio: number, t: Translate): { text: string; tone: Row['tone'] } {
  const l = wcagLevels(ratio)
  const levels = [
    l.aaaNormal ? 'AAA' : l.aaNormal ? 'AA' : null,
    !l.aaNormal && l.aaLarge ? 'AA large' : null,
    l.aaNormal && !l.aaaNormal && l.aaaLarge ? 'AAA large' : null,
  ].filter((x): x is string => x !== null)
  if (!l.aaLarge) return { text: t('contrast.fails'), tone: 'error' }
  return {
    text: t('contrast.passes', { levels: levels.join(', ') }),
    tone: l.aaNormal ? 'success' : 'warning',
  }
}

export function contrastVerdict(ratio: number, t: Translate): string {
  return wcagLevels(ratio).aaNormal ? verdict(ratio, t).text : t('contrast.fails')
}

function contrastRows(
  fg: Color,
  bgs: Array<{ id: string; label: string; name: string; bg: Color }>,
  ctx: RowContext
): Row[] {
  const { t } = ctx
  const rows: Row[] = []
  for (const { id, label, bg } of bgs) {
    const ratio = contrastRatio(fg, bg)
    const v = verdict(ratio, t)
    rows.push({
      key: `contrast:${id}`,
      section: 'contrast',
      label,
      value: ratioText(ratio),
      color: null,
      meta: t('contrast.meta', { verdict: v.text, lc: num(apca(fg, bg), 1) }),
      tone: v.tone,
    })
  }
  for (const { id, name, bg } of bgs) {
    const l = wcagLevels(contrastRatio(fg, bg))
    const level = !l.aaNormal ? 'aa' : !l.aaaNormal ? 'aaa' : null
    if (!level) continue
    const fix = fixContrast(fg, bg, WCAG_TARGET[level])
    if (!fix) continue
    const sign = fix.deltaL > 0 ? '+' : '−'
    rows.push(
      colorRow(
        `fix:${id}:${level}`,
        'contrast',
        t('contrast.fix', { level: level.toUpperCase(), bg: name }),
        fix.color,
        ctx,
        {
          meta: t('contrast.fixMeta', {
            ratio: ratioText(fix.ratio),
            delta: `${sign}${num(Math.abs(fix.deltaL), 3)}`,
          }),
          tone: 'success',
        }
      )
    )
  }
  return rows
}

function colorRows(fg: Color, bg: Color | null, ctx: RowContext): Row[] {
  const { t, settings } = ctx
  const opts: FormatOptions = { hexCase: settings.hexCase }
  const white = { r: 1, g: 1, b: 1, alpha: 1 }
  const black = { r: 0, g: 0, b: 0, alpha: 1 }
  const bgs = bg
    ? [
        {
          id: 'pair',
          label: t('contrast.onBg', { bg: formatColor(bg, 'hex', opts) }),
          name: formatColor(bg, 'hex', opts),
          bg,
        },
      ]
    : [
        { id: 'white', label: t('contrast.onWhite'), name: t('contrast.white'), bg: white },
        { id: 'black', label: t('contrast.onBlack'), name: t('contrast.black'), bg: black },
      ]
  const scale = shades(fg)
  const rows: Row[] = [
    ...formatRows(fg, ctx),
    ...nameRows(fg, ctx),
    ...contrastRows(fg, bgs, ctx),
    ...scale.map((s) =>
      colorRow(`shade:${s.step}`, 'palette', t('palette.shade', { step: s.step }), s.color, ctx, {
        meta: s.base ? t('palette.current') : undefined,
      })
    ),
    ...harmonies(fg).map((h) =>
      colorRow(`harmony:${h.id}`, 'harmony', t(`harmony.${h.id}`), h.color, ctx)
    ),
  ]
  if (bg) {
    rows.push({
      key: 'gradient',
      section: 'export',
      label: t('export.gradient'),
      value: gradient(fg, bg, opts),
      color: null,
    })
  }
  rows.push(
    {
      key: 'export:css',
      section: 'export',
      label: t('export.css'),
      value: exportCssVars(scale, EXPORT_NAME, opts),
      color: null,
      block: true,
    },
    {
      key: 'export:tailwind',
      section: 'export',
      label: t('export.tailwind', { version: settings.tailwindVersion }),
      value: exportTailwind(scale, EXPORT_NAME, settings.tailwindVersion, opts),
      color: null,
      block: true,
    },
    ...CVD_TYPES.map((type) => {
      const sim = simulate(fg, type)
      return {
        key: `cvd:${type}`,
        section: 'vision' as const,
        label: t(`cvd.${type}`),
        value: formatColor(sim, 'hex', opts),
        color: sim,
      }
    })
  )
  const closest = closestToken(fg, ctx.tokens)
  if (closest) {
    rows.push({
      key: 'theme:closest',
      section: 'theme',
      label: t('theme.closest'),
      value: closest.name,
      color: closest.color,
      meta: `ΔE ${closest.deltaE.toFixed(1)}`,
    })
    for (const token of ctx.tokens) {
      rows.push({
        key: `theme:${token.name}`,
        section: 'theme',
        label: token.name,
        value: token.value,
        color: token.color,
        use: true,
      })
    }
  }
  return rows
}

/** The tool's rows for a query, in section order. Pure: no DOM, no IPC. */
export function buildRows(query: ColorQuery, ctx: RowContext): Row[] {
  if (query.kind === 'empty') return emptyRows(ctx)
  if (query.kind === 'invalid') return []
  if (query.kind === 'pair') return colorRows(query.fg, query.bg, ctx)
  return colorRows(query.color, null, ctx)
}
