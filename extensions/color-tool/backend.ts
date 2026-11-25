import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload, QueryAttachment } from '@nuxyorg/core'
import type {
  ColorSettings,
  PaletteResult,
  PickResult,
  ProviderItem,
  StoredColors,
} from './types.ts'
import { contrastRatio, ratioText } from './utils/contrast.ts'
import { extractPalette } from './utils/extract.ts'
import { formatColor } from './utils/format.ts'
import { decodePng, isPng, parsePlainPpm } from './utils/image.ts'
import { EXT_ID } from './utils/ipc.ts'
import { isConfident, parseQuery } from './utils/parse.ts'
import { missing, pickerPlan, runPicker, type Run } from './utils/picker.ts'
import { contrastVerdict } from './utils/rows.ts'
import { normalizeSettings, SETTING_KEYS } from './utils/settings.ts'

export { EXT_ID }

export const MAX_RECENTS = 12
export const MAX_FAVOURITES = 48
const STORE_FILE = 'colors.json'
/** ImageMagick reads non-PNG attachments within this many seconds. */
const MAGICK_LIMIT_S = 10
/** Grace before `timeout` sends SIGKILL. */
const KILL_AFTER_S = '2'
/** How long one `pick` call waits before answering `pending` (under the kernel's 15 s). */
export const PICK_WAIT_MS = 10_000
const PALETTE_CACHE = 8
const PROVIDER_SWATCHES = 5

const HEX = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/

/** `…/nuxy/attachments/<sha1>.<ext>`: the only files this extension reads. */
const ATTACHMENT_PATH = /^\/(?:[^/\0]+\/)*nuxy\/attachments\/[0-9a-f]{40}\.[a-z0-9]{2,5}$/

export function isAttachmentPath(path: unknown): path is string {
  if (typeof path !== 'string' || !ATTACHMENT_PATH.test(path)) return false
  return !path.split('/').some((seg) => seg === '..' || seg === '.')
}

function normalizeHex(value: unknown): string | null {
  const hex = String(value ?? '')
    .trim()
    .toLowerCase()
  return HEX.test(hex) ? hex : null
}

export interface ColorToolEnv {
  env: Record<string, string | undefined>
}

export function createColorTool(core: CoreContext, env: ColorToolEnv): void {
  core.registry.registerTool({ name: 'color-tool' })
  core.registry.registerProvider({ name: 'color-tool' })

  const t = (key: string, vars?: Record<string, string | number>) => core.i18n.t(key, vars)

  async function readSettings(): Promise<ColorSettings> {
    const values = await Promise.all(SETTING_KEYS.map((k) => core.settings.read<unknown>(k)))
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((k, i) => [k, values[i]])))
  }

  /** `core.shell.exec` has no time limit: every command runs under `timeout`. */
  async function run(cmd: string, args: string[], secs: number): Promise<Run> {
    try {
      const res = await core.shell.exec(
        'timeout',
        ['-k', KILL_AFTER_S, String(secs), cmd, ...args],
        {
          maxBuffer: 16 * 1024 * 1024,
        }
      )
      const stderr = res.stderr ?? ''
      if (res.code === 127 && /failed to run command|No such file/i.test(stderr)) {
        return { ok: false, program: cmd }
      }
      return { ok: true, code: res.code, stdout: res.stdout ?? '', stderr }
    } catch (err) {
      core.logger.warn(`color-tool: timeout unavailable: ${String(err)}`)
      return { ok: false, program: cmd }
    }
  }

  // ── Stored colors ───────────────────────────────────────────────────────────

  async function readColors(): Promise<StoredColors> {
    const raw = await core.storage.read<Partial<StoredColors>>(STORE_FILE).catch(() => null)
    const list = (v: unknown) =>
      Array.isArray(v) ? v.map(normalizeHex).filter((h): h is string => h !== null) : []
    return { recents: list(raw?.recents), favourites: list(raw?.favourites) }
  }

  async function addRecent(hex: string): Promise<StoredColors> {
    const colors = await readColors()
    colors.recents = [hex, ...colors.recents.filter((h) => h !== hex)].slice(0, MAX_RECENTS)
    await core.storage.write(STORE_FILE, colors)
    return colors
  }

  core.ipc.handle('settings', async (): Promise<ColorSettings> => readSettings())
  core.ipc.handle('colors', async (): Promise<StoredColors> => readColors())

  core.ipc.handle('addRecent', async (payload: unknown): Promise<null> => {
    const hex = normalizeHex((payload as { hex?: unknown } | null)?.hex)
    if (hex) await addRecent(hex)
    return null
  })

  core.ipc.handle('toggleFavourite', async (payload: unknown): Promise<{ favourite: boolean }> => {
    const hex = normalizeHex((payload as { hex?: unknown } | null)?.hex)
    if (!hex) return { favourite: false }
    const colors = await readColors()
    const has = colors.favourites.includes(hex)
    colors.favourites = has
      ? colors.favourites.filter((h) => h !== hex)
      : [hex, ...colors.favourites].slice(0, MAX_FAVOURITES)
    await core.storage.write(STORE_FILE, colors)
    return { favourite: !has }
  })

  // ── Screen picker ───────────────────────────────────────────────────────────

  // A pick can take up to a minute but one ext:invoke may not (the kernel gives it 15 s):
  // `pick` starts the picker and waits PICK_WAIT_MS; while it is still open the frontend
  // asks again with `{ poll: true }`.
  let tokenCounter = 0
  let job: { promise: Promise<PickResult>; done: boolean } | null = null

  function startPick(): { promise: Promise<PickResult>; done: boolean } {
    const next = { promise: null as unknown as Promise<PickResult>, done: false }
    next.promise = (async (): Promise<PickResult> => {
      const settings = await readSettings()
      const result = await runPicker(pickerPlan(settings.picker, env.env), {
        exec: run,
        token: () => `nuxy_color_${process.pid}_${++tokenCounter}`,
      })
      core.logger.info(`color-tool: pick → ${result.status}`)
      if (result.status === 'ok') await addRecent(result.hex)
      return result
    })()
      .catch((err): PickResult => ({ status: 'failed', message: String(err) }))
      .finally(() => {
        next.done = true
      })
    return next
  }

  core.ipc.handle('pick', async (payload: unknown): Promise<PickResult> => {
    const poll = (payload as { poll?: unknown } | null)?.poll === true
    // A finished pick nobody collected (Nuxy was closed meanwhile) is not this pick's answer.
    if (!poll && job?.done) job = null
    if (!job) {
      if (poll) return { status: 'failed', message: 'no pick in progress' }
      job = startPick()
    }
    const current = job
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = await Promise.race([
      current.promise,
      new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), PICK_WAIT_MS))),
    ])
    clearTimeout(timer)
    if (!result) return { status: 'pending' }
    if (job === current) job = null
    return result
  })

  // ── Image palette ───────────────────────────────────────────────────────────

  const palettes = new Map<string, PaletteResult>()

  async function paletteOf(path: string): Promise<PaletteResult> {
    const cached = palettes.get(path)
    if (cached) return cached
    let result: PaletteResult = { status: 'failed' }
    try {
      const bytes = await core.fs.readFileBinary(path)
      if (isPng(bytes)) {
        const pixels = await decodePng(bytes)
        if (pixels) result = { status: 'ok', colors: extractPalette(pixels) }
      } else {
        const args = [path, '-resize', '128x128>', '-depth', '8', '-compress', 'none', 'ppm:-']
        let r = await run('magick', args, MAGICK_LIMIT_S)
        if (!r.ok) r = await run('convert', args, MAGICK_LIMIT_S)
        if (!r.ok) return { status: 'missing', missing: missing('magick') }
        const pixels = r.code === 0 ? parsePlainPpm(r.stdout) : null
        if (pixels) result = { status: 'ok', colors: extractPalette(pixels) }
      }
    } catch (err) {
      core.logger.warn(`color-tool: palette failed: ${String(err)}`)
    }
    if (result.status === 'ok') {
      palettes.set(path, result)
      if (palettes.size > PALETTE_CACHE) palettes.delete(palettes.keys().next().value!)
    }
    return result
  }

  core.ipc.handle('palette', async (payload: unknown): Promise<PaletteResult> => {
    const path = (payload as { path?: unknown } | null)?.path
    if (!isAttachmentPath(path)) return { status: 'failed' }
    return paletteOf(path)
  })

  // Enter on the palette row: open the tool, which receives the attachment.
  core.ipc.handle(
    'palette:open',
    async (): Promise<{ toolId: string; query: string }> => ({ toolId: EXT_ID, query: '' }),
    { expose: 'public' }
  )

  // ── Omnibar provider ────────────────────────────────────────────────────────

  async function imageItem(image: QueryAttachment): Promise<ProviderItem> {
    const result = await paletteOf(image.path)
    const subtitle =
      result.status === 'ok'
        ? result.colors
            .slice(0, PROVIDER_SWATCHES)
            .map((c) => c.hex)
            .join(' · ')
        : result.status === 'missing'
          ? t('provider.required', { program: result.missing.program })
          : t('provider.paletteHint')
    return {
      id: `${EXT_ID}:palette`,
      title: t('provider.palette'),
      subtitle,
      icon: 'contrast',
      confidence: 0.8,
      execute: { channel: 'palette:open', payload: {} },
    }
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: ProviderItem[] }> => {
      const p = (payload ?? {}) as Partial<ProviderEvalPayload>
      if (p.glance) return { items: [] }
      const image = p.attachments?.find((a) => a?.kind === 'image' && isAttachmentPath(a.path))
      if (image) return { items: [await imageItem(image)] }
      const text = String(p.text ?? '').trim()
      if (!text || text.length > 200 || !isConfident(text)) return { items: [] }
      const settings = await readSettings()
      const query = parseQuery(text, settings)
      const opts = { hexCase: settings.hexCase }
      const base = { icon: 'contrast', confidence: 0.9, openTool: EXT_ID, toolQuery: text }
      if (query.kind === 'color') {
        const c = query.color
        return {
          items: [
            {
              id: `${EXT_ID}:color`,
              title: formatColor(c, 'hex', opts),
              subtitle: `${formatColor(c, 'rgb')} · ${formatColor(c, 'oklch')}`,
              value: formatColor(c, settings.defaultFormat, opts),
              ...base,
            },
          ],
        }
      }
      if (query.kind === 'pair') {
        const ratio = contrastRatio(query.fg, query.bg)
        return {
          items: [
            {
              id: `${EXT_ID}:pair`,
              title: t('provider.pair', {
                ratio: ratioText(ratio),
                verdict: contrastVerdict(ratio, t),
              }),
              subtitle: `${formatColor(query.fg, 'hex', opts)} · ${formatColor(query.bg, 'hex', opts)}`,
              value: ratioText(ratio),
              ...base,
            },
          ],
        }
      }
      return { items: [] }
    },
    { expose: 'public' }
  )
}

export function register(core: CoreContext): void {
  createColorTool(core, { env: { ...process.env } })
}
