/** Preferred palette width; it shrinks below this when the window is narrower. */
export const COMMAND_PALETTE_WIDTH = 350
/** Gap kept between the palette and every edge of the launcher window. */
export const COMMAND_PALETTE_INSET = 8

export interface CommandPaletteRectInput {
  /** Launcher window's top-left inside the (larger, transparent) viewport, in CSS px. */
  x: number
  y: number
  winWidth: number
  winHeight: number
  viewportHeight: number
  /** Height of the shell's status bar; the palette sits above it. Default 0. */
  footerHeight?: number
}

export interface CommandPaletteRect {
  left: number
  bottom: number
  width: number
  maxHeight: number
}

/**
 * Anchors the Ctrl+K palette to the window's bottom-right corner, above the status
 * bar, and keeps it fully inside the window: narrower windows shrink the palette,
 * shorter ones cap its height (the action list scrolls).
 */
export function computeCommandPaletteRect(input: CommandPaletteRectInput): CommandPaletteRect {
  const { x, y, winWidth, winHeight, viewportHeight } = input
  const footer = Math.max(0, input.footerHeight ?? 0)
  const inset = COMMAND_PALETTE_INSET
  const width = Math.max(0, Math.min(COMMAND_PALETTE_WIDTH, winWidth - inset * 2))
  return {
    width,
    left: x + winWidth - width - inset,
    bottom: viewportHeight - (y + winHeight) + footer + inset,
    maxHeight: Math.max(0, winHeight - footer - inset * 2),
  }
}
