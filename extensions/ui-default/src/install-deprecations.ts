/**
 * Side-effect module: wraps customElements.define so deprecated components warn
 * on use. entry.ts imports it before register-components.ts (order matters).
 */
import { installDeprecationWarnings } from './deprecated.ts'

installDeprecationWarnings()
