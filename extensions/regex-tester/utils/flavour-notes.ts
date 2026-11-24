import type { Flavour } from '../types.ts'
import { walk, type Node } from './tokenize.ts'

export type NoteId =
  | 'possessive'
  | 'atomic'
  | 'textAnchors'
  | 'inlineFlags'
  | 'recursion'
  | 'pythonNamed'
  | 'lookaround'
  | 'backref'

export interface FlavourNote {
  id: NoteId
  /** Flavours where the construct is a syntax error or means something else. */
  unsupported: Flavour[]
}

const UNSUPPORTED: Record<NoteId, Flavour[]> = {
  possessive: ['js', 'go'],
  atomic: ['js', 'go'],
  textAnchors: ['js'],
  inlineFlags: ['js'],
  recursion: ['js', 'py', 'go'],
  pythonNamed: ['js'],
  lookaround: ['go'],
  backref: ['go'],
}

/** Constructs in the pattern that behave differently between engines, in order of appearance. */
export function flavourNotes(root: Node): FlavourNote[] {
  const ids: NoteId[] = []
  const add = (id: NoteId) => {
    if (!ids.includes(id)) ids.push(id)
  }
  walk(root, (n) => {
    if (n.type === 'quantifier' && n.possessive) add('possessive')
    else if (n.type === 'group') {
      if (n.kind === 'atomic') add('atomic')
      else if (
        n.kind === 'lookahead' ||
        n.kind === 'negLookahead' ||
        n.kind === 'lookbehind' ||
        n.kind === 'negLookbehind'
      )
        add('lookaround')
      else if (n.kind === 'named' && n.raw.startsWith('(?P<')) add('pythonNamed')
    } else if (
      n.type === 'anchor' &&
      (n.kind === 'textStart' ||
        n.kind === 'textEnd' ||
        n.kind === 'textEndNewline' ||
        n.kind === 'matchStart')
    )
      add('textAnchors')
    else if (n.type === 'inlineFlags') add('inlineFlags')
    else if (n.type === 'recursion') add('recursion')
    else if (n.type === 'backref') {
      if (n.python) add('pythonNamed')
      add('backref')
    }
  })
  return ids.map((id) => ({ id, unsupported: UNSUPPORTED[id] }))
}
