/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
/**
 * Google Lens upload. This is an unofficial endpoint: it may change or start
 * refusing requests at any time, so every failure returns null and the caller
 * falls back to "copy the image + open lens.google.com".
 */
export const LENS_UPLOAD_URL = 'https://lens.google.com/v3/upload'
export const LENS_HOME_URL = 'https://lens.google.com/'
const UPLOAD_TIMEOUT_MS = 15_000

export function buildLensUploadUrl(now: number, hl: string): string {
  const params = new URLSearchParams({ hl: hl || 'en', st: String(now), ep: 'gsbubb', re: 'df' })
  return `${LENS_UPLOAD_URL}?${params.toString()}`
}

function isGoogleUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return (
      u.protocol === 'https:' && (u.hostname === 'google.com' || u.hostname.endsWith('.google.com'))
    )
  } catch {
    return false
  }
}

type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Pick<Response, 'status' | 'ok' | 'url' | 'headers'>>

/** Uploads the image as multipart `encoded_image`; returns the results page URL or null. */
export async function uploadToLens(
  fetchFn: FetchLike,
  bytes: Uint8Array,
  mime: string,
  hl: string,
  now = Date.now()
): Promise<string | null> {
  const ext = (mime.split('/')[1] || 'png').replace('jpeg', 'jpg')
  const form = new FormData()
  form.append(
    'encoded_image',
    new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime || 'image/png' }),
    `image.${ext}`
  )
  const uploadUrl = buildLensUploadUrl(now, hl)
  try {
    const res = await fetchFn(uploadUrl, {
      method: 'POST',
      body: form,
      redirect: 'manual',
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    })
    let target: string | null = null
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      target = new URL(location, uploadUrl).toString()
    } else if (res.ok && res.url && !res.url.startsWith(LENS_UPLOAD_URL)) {
      target = res.url
    }
    return target && isGoogleUrl(target) ? target : null
  } catch {
    return null
  }
}
