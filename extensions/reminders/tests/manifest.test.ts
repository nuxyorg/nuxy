import { describe, expect, it } from 'vitest'
import manifest from '../manifest.json'

describe('reminders manifest', () => {
  it('joins the shared "Tool actions" group so confidence ranks it against other actions', () => {
    expect(manifest.providerGroup).toBe('actions')
    expect(manifest.providerGroupLabel).toBe('Tool actions')
  })
})
