/** Hosts yt-dlp has dedicated extractors for — used only to rank the suggestion higher. */
export const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.|m\.)?(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|twitter\.com|x\.com|instagram\.com|facebook\.com|fb\.watch|dailymotion\.com|twitch\.tv|soundcloud\.com|streamable\.com|reddit\.com)\//i

/** True for a well-known video host (high-confidence suggestion). */
export function isVideoUrl(text: string): boolean {
  return VIDEO_URL_RE.test(text.trim())
}

/** True for any http(s) URL — yt-dlp's generic extractor may still find a video there. */
export function isHttpUrl(text: string): boolean {
  const trimmed = text.trim()
  if (!/^https?:\/\//i.test(trimmed)) return false
  try {
    const u = new URL(trimmed)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.length > 0
  } catch {
    return false
  }
}
