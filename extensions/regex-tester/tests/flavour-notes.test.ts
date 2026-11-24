import { describe, it, expect } from 'vitest'
import { flavourNotes } from '../utils/flavour-notes.ts'
import { parsePattern } from '../utils/tokenize.ts'
import type { Flavour } from '../types.ts'

const notes = (src: string, flavour: Flavour = 'pcre') =>
  flavourNotes(parsePattern(src, flavour).root).map((n) => `${n.id}:${n.unsupported.join(',')}`)

describe('flavourNotes', () => {
  it('PCRE-only constructs', () => {
    expect(notes('a++')).toEqual(['possessive:js,go'])
    expect(notes('(?>a)')).toEqual(['atomic:js,go'])
    expect(notes('\\Afoo\\Z')).toEqual(['textAnchors:js'])
    expect(notes('(?i)a')).toEqual(['inlineFlags:js'])
    expect(notes('(?R)')).toEqual(['recursion:js,py,go'])
  })

  it('Python syntax', () => {
    expect(notes('(?P<y>a)(?P=y)', 'py')).toEqual(['pythonNamed:js', 'backref:go'])
  })

  it('not in RE2 / Go', () => {
    expect(notes('a(?=b)(?<!c)', 'js')).toEqual(['lookaround:go'])
    expect(notes('(a)\\1', 'js')).toEqual(['backref:go'])
  })

  it('each note is listed once', () => {
    expect(notes('a++b++')).toEqual(['possessive:js,go'])
  })

  it('a plain pattern has no notes', () => {
    expect(notes('^\\d+-[a-z]*$', 'js')).toEqual([])
  })
})
