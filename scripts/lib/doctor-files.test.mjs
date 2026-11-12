import { describe, expect, it } from 'vitest'
import { filterDoctorFiles } from './doctor-files.mjs'

describe('filterDoctorFiles', () => {
  it('keeps Lit/TS sources under the scanned roots', () => {
    expect(
      filterDoctorFiles([
        'src/renderer/main.ts',
        'extensions/ollama/nuxy-tool-ollama.ts',
        'packages/ui/src/index.tsx',
      ])
    ).toEqual([
      'src/renderer/main.ts',
      'extensions/ollama/nuxy-tool-ollama.ts',
      'packages/ui/src/index.tsx',
    ])
  })

  it('drops build output (release, dist, dist-electron, node_modules)', () => {
    expect(
      filterDoctorFiles([
        'src/release/linux-unpacked/resources/extensions/shell/frontend.ts',
        'extensions/x/dist/a.ts',
        'src/dist-electron/main.ts',
        'extensions/x/node_modules/lit/index.ts',
      ])
    ).toEqual([])
  })

  it('drops tests, specs and declaration files', () => {
    expect(
      filterDoctorFiles([
        'extensions/a/tests/b.test.ts',
        'src/e2e/c.spec.ts',
        'packages/ui/src/types.d.ts',
      ])
    ).toEqual([])
  })

  it('drops non-TS files and files outside the scanned roots', () => {
    expect(
      filterDoctorFiles(['extensions/a/manifest.json', 'scripts/doctor.mjs', 'website/x.ts'])
    ).toEqual([])
  })

  it('narrows to a prefix when given (named target or one extension)', () => {
    expect(
      filterDoctorFiles(
        ['extensions/ollama/a.ts', 'extensions/ollama-x/b.ts', 'extensions/shell/c.ts'],
        'extensions/ollama'
      )
    ).toEqual(['extensions/ollama/a.ts'])
  })
})
