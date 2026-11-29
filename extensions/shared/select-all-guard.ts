// Ctrl/Cmd+A must never select the whole launcher UI — only text inside editable fields.

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'number',
])

interface MaybeEditable {
  tagName?: string
  type?: string
  isContentEditable?: boolean
}

function isEditable(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const n = node as MaybeEditable
  if (n.isContentEditable) return true
  const tag = n.tagName?.toUpperCase()
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') return TEXT_INPUT_TYPES.has((n.type ?? '').toLowerCase())
  return false
}

export function shouldBlockSelectAll(e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== 'a') return false
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false
  // composedPath()[0] is the real target even inside shadow roots.
  const target = e.composedPath()[0]
  return !isEditable(target)
}

export function installSelectAllGuard(target: Pick<Window, 'addEventListener'> = window): void {
  target.addEventListener(
    'keydown',
    (e) => {
      if (shouldBlockSelectAll(e as KeyboardEvent)) e.preventDefault()
    },
    { capture: true }
  )
}
