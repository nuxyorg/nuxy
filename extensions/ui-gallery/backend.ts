import type { CoreContext } from '@nuxyorg/extension-sdk'

/** Developer tool: a live gallery of every ui-kit element. No backend logic. */
export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'ui-gallery' })
}
