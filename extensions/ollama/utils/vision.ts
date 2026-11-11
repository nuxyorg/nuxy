/** `…/nuxy/attachments/<sha1>.<ext>`: the only files the backend reads for vision. */
const ATTACHMENT_PATH = /^\/(?:[^/\0]+\/)*nuxy\/attachments\/[0-9a-f]{40}\.[a-z0-9]{2,5}$/

export function isAttachmentPath(path: unknown): path is string {
  if (typeof path !== 'string' || !ATTACHMENT_PATH.test(path)) return false
  return !path.split('/').some((seg) => seg === '..' || seg === '.')
}

/** `nuxy-ext://attachments/<sha1>.<ext>`, served by the kernel. */
export function attachmentThumbUrl(path: string): string {
  return `nuxy-ext://attachments/${encodeURIComponent(path.split('/').pop() ?? '')}`
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/** Text of an `ask?q=…` deeplink path (`nuxy://com.nuxy.ollama/ask?q=…`), else null. */
export function parseAskDeeplink(committed: string): string | null {
  const m = /^ask\?(.*)$/s.exec(committed ?? '')
  if (!m) return null
  const q = new URLSearchParams(m[1]).get('q')
  return q && q.trim() ? q : null
}
