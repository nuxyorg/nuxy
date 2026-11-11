/** `…/nuxy/attachments/<sha1>.<ext>`: the only files this extension reads. */
const ATTACHMENT_PATH = /^\/(?:[^/\0]+\/)*nuxy\/attachments\/[0-9a-f]{40}\.[a-z0-9]{2,5}$/

export function isAttachmentPath(path: unknown): path is string {
  if (typeof path !== 'string' || !ATTACHMENT_PATH.test(path)) return false
  return !path.split('/').some((seg) => seg === '..' || seg === '.')
}

export function fileName(path: string): string {
  return path.split('/').pop() ?? ''
}

export function extOf(path: string): string {
  const name = fileName(path)
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : 'png'
}

/** `nuxy-ext://attachments/<sha1>.<ext>`, served by the kernel. */
export function attachmentThumbUrl(path: string): string {
  return `nuxy-ext://attachments/${encodeURIComponent(fileName(path))}`
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

export function toDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime || 'image/png'};base64,${bytesToBase64(bytes)}`
}
