/**
 * Registered custom properties for the shell frame's spinning gradients.
 *
 * `@property` rules inside a shadow root's stylesheet are ignored by Chromium,
 * so the angles are registered on the document with `CSS.registerProperty`.
 * Without registration the angle is not animatable and the gradient stands still.
 */
export const SHELL_CSS_PROPERTIES = [
  { name: '--nuxy-rainbow-angle', syntax: '<angle>', initialValue: '0deg', inherits: false },
  { name: '--nuxy-bit-angle', syntax: '<angle>', initialValue: '0deg', inherits: false },
] as const

interface CssRegistry {
  registerProperty?: (definition: {
    name: string
    syntax: string
    initialValue: string
    inherits: boolean
  }) => void
}

export function registerShellCssProperties(css: CssRegistry | undefined): void {
  if (typeof css?.registerProperty !== 'function') return
  for (const p of SHELL_CSS_PROPERTIES) {
    try {
      css.registerProperty({ ...p })
    } catch {
      // Already registered (e.g. the module was evaluated twice): keep the first.
    }
  }
}
