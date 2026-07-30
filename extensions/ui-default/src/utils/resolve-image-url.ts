/** Probe whether an image URL loads successfully (off-DOM — never paints a broken img). */
export function probeImageUrl(url: string): Promise<boolean> {
  const trimmed = url.trim()
  if (!trimmed) return Promise.resolve(false)

  return new Promise((resolve) => {
    const img = new Image()
    img.referrerPolicy = 'no-referrer'
    const finish = (ok: boolean): void => {
      img.onload = null
      img.onerror = null
      resolve(ok)
    }
    img.onload = () => finish(true)
    img.onerror = () => finish(false)
    img.src = trimmed
  })
}

/** Return the first loadable URL, trying `fallback` when `primary` fails. */
export async function resolveImageUrl(primary: string, fallback: string): Promise<string | null> {
  const p = primary.trim()
  const f = fallback.trim()
  if (p && (await probeImageUrl(p))) return p
  if (f && f !== p && (await probeImageUrl(f))) return f
  return null
}
