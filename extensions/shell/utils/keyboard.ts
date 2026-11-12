/**
 * Traverses recursively through shadow roots to find the actual focused element.
 */
export function getDeepActiveElement(root: DocumentOrShadowRoot = document): Element | null {
  const activeEl = root.activeElement
  if (!activeEl) return null
  if (activeEl.shadowRoot) {
    return getDeepActiveElement(activeEl.shadowRoot)
  }
  return activeEl
}

/**
 * Checks if the element is a text entry, select box, or a rich text editor.
 */
export function isWritingElement(el: Element | null): boolean {
  if (!el?.tagName) return false

  const tagName = el.tagName.toLowerCase()

  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    const type = el.getAttribute('type')?.toLowerCase()
    const nonWritingTypes = ['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image']
    return !type || !nonWritingTypes.includes(type)
  }

  if (el.hasAttribute('contenteditable') && el.getAttribute('contenteditable') !== 'false') {
    return true
  }

  return false
}

/** True when a text field (or a contenteditable) has a non-empty text selection. */
export function hasTextSelection(el: Element | null): boolean {
  if (!el) return false
  const field = el as HTMLInputElement | HTMLTextAreaElement
  try {
    if (typeof field.selectionStart === 'number' && typeof field.selectionEnd === 'number') {
      return field.selectionStart !== field.selectionEnd
    }
  } catch {
    // Input types without selection support (e.g. number) throw on access.
    return false
  }
  const selection = el.ownerDocument?.getSelection?.()
  return Boolean(selection && !selection.isCollapsed && selection.containsNode?.(el, true))
}

/** Ctrl+C / Ctrl+X: native copy/cut, which must win over tool actions while text is selected. */
export function isNativeClipboardKey(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && ['c', 'x'].includes(e.key.toLowerCase())
}
