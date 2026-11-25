/**
 * A color as gamma-encoded sRGB channels, nominally 0…1. Channels may lie outside
 * 0…1 for colors typed in a wider space (OKLCH, Lab, Display P3); `toGamut` maps them in.
 */
export interface Color {
  r: number
  g: number
  b: number
  /** 0…1 */
  alpha: number
}

/** Formats shown as rows. All but `swift` and `flutter` can be typed back in. */
export type FormatId =
  | 'hex'
  | 'rgb'
  | 'hsl'
  | 'hwb'
  | 'oklch'
  | 'oklab'
  | 'lab'
  | 'lch'
  | 'p3'
  | 'android'
  | 'swift'
  | 'flutter'

export type HexCase = 'lower' | 'upper'
export type DefaultFormat = 'hex' | 'rgb' | 'hsl' | 'oklch'
export type TailwindVersion = '3' | '4'
export type PickerSetting = 'auto' | 'portal' | 'hyprpicker' | 'grim' | 'xcolor'
export type PickMethod = Exclude<PickerSetting, 'auto'>

export interface ColorSettings {
  hexCase: HexCase
  defaultFormat: DefaultFormat
  tailwindVersion: TailwindVersion
  picker: PickerSetting
}

export interface FormatOptions {
  hexCase: HexCase
}

/** What the omnibar text means. */
export type ColorQuery =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'color'; color: Color }
  | { kind: 'pair'; fg: Color; bg: Color }

export interface NamedMatch {
  name: string
  color: Color
  /** OKLab distance × 100 (ΔE OK). */
  deltaE: number
}

export interface Shade {
  /** 50, 100 … 950 */
  step: number
  color: Color
  /** The step the input color itself was placed on. */
  base: boolean
}

export type HarmonyId =
  | 'complementary'
  | 'analogousMinus'
  | 'analogousPlus'
  | 'triadic1'
  | 'triadic2'
  | 'split1'
  | 'split2'

export interface Harmony {
  id: HarmonyId
  color: Color
}

export type CvdType = 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia'

export interface ThemeToken {
  name: string
  value: string
  color: Color
}

/** One dominant color of an image. */
export interface PaletteColor {
  hex: string
  /** Share of the sampled pixels, 0…1. */
  share: number
}

/** Decoded pixels, row-major, `channels` bytes per pixel. */
export interface Pixels {
  width: number
  height: number
  channels: 3 | 4
  data: Uint8Array | Uint8ClampedArray
}

export interface Missing {
  program: string
  pkg: string
}

export type PickResult =
  | { status: 'ok'; hex: string; method: PickMethod }
  | { status: 'cancelled' }
  | { status: 'missing'; missing: Missing[] }
  | { status: 'failed'; message: string }
  /** Still waiting for the click: ask again with `{ poll: true }`. */
  | { status: 'pending' }

export type PaletteResult =
  | { status: 'ok'; colors: PaletteColor[] }
  | { status: 'missing'; missing: Missing }
  | { status: 'failed' }

export interface StoredColors {
  recents: string[]
  favourites: string[]
}

/** `t(key, vars, count)`, as `core.i18n.t` and the frontend translator. */
export type Translate = (
  key: string,
  vars?: Record<string, string | number>,
  count?: number
) => string

export interface ProviderItem {
  id: string
  title: string
  subtitle?: string
  value?: string
  icon: string
  confidence: number
  openTool?: string
  toolQuery?: string
  execute?: { channel: string; payload: unknown }
}
