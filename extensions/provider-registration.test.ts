import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const extensionsDir = path.resolve(root, 'extensions')

/**
 * The kernel lists providers from the entries a backend registers
 * (`extensionMatchesListKind`), not from the manifest. A tool that exposes a
 * public `eval` channel but never calls `registerProvider` is silently never
 * evaluated by the omnibar (this bit power and quick-settings).
 */
describe('omnibar providers register as providers', () => {
  it('every extension with a public "eval" channel calls registerProvider', () => {
    const missing: string[] = []
    for (const folder of fs.readdirSync(extensionsDir, { withFileTypes: true })) {
      if (!folder.isDirectory()) continue
      const dir = path.join(extensionsDir, folder.name)
      const manifestPath = path.join(dir, 'manifest.json')
      if (!fs.existsSync(manifestPath)) continue
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        type?: string
        ipc?: { public?: string[] }
      }
      if (!manifest.ipc?.public?.includes('eval') || manifest.type === 'provider') continue
      const backend = ['backend.ts', 'backend.js']
        .map((f) => path.join(dir, f))
        .find((f) => fs.existsSync(f))
      const src = backend ? fs.readFileSync(backend, 'utf8') : ''
      if (!src.includes('registerProvider(')) missing.push(folder.name)
    }
    expect(missing).toEqual([])
  })
})
