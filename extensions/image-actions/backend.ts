/* cspell:ignore tesseract tessdata nosd ntur kaydet kopyala KOPY yazi metin Resimler gsbubb AQID FTRTY Amore ollama */
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload, QueryAttachment } from '@nuxyorg/core'
import {
  buildTesseractArgs,
  ocrPackages,
  parseLangSetting,
  parseTesseractLangs,
  resolveOcrLangs,
  splitParagraphs,
} from './utils/ocr.ts'
import { rankImageActions, type ImageAction } from './utils/rank.ts'
import { savePath, saveDir, uniquePath } from './utils/save.ts'
import { extOf, isAttachmentPath, toDataUrl } from './utils/attachment.ts'
import { LENS_HOME_URL, uploadToLens } from './utils/lens.ts'
import type {
  AskPayload,
  CopyTextPayload,
  HideResult,
  ImageEvalItem,
  ImagePayload,
  InstallPayload,
  LensResult,
  OcrResult,
  OpenToolResult,
  SaveResult,
} from './types.ts'

const EXT_ID = 'com.nuxy.image-actions'
const OLLAMA_ID = 'com.nuxy.ollama'
const PACKAGES_ID = 'com.nuxy.packages'
const LANGS_CACHE_MS = 10_000
const OCR_MAX_BUFFER = 16 * 1024 * 1024
const OCR_PACKAGE = /^tesseract(-data-[a-z_]+)?$/

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  ico: 'image/x-icon',
}

const ICONS: Record<ImageAction, string> = {
  ocr: 'scan-text',
  lens: 'lens',
  copy: 'copy',
  save: 'download',
  ask: 'ai',
}

interface OcrPlan {
  use: string[]
  missing: string[]
  packages: string[]
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'image-actions' })
  core.registry.registerProvider({ name: 'image-actions' })

  const t = (key: string, vars?: Record<string, string | number>): string => core.i18n.t(key, vars)

  let langsCache: { at: number; installed: string[] | null } | null = null

  /** Installed tesseract languages; null when tesseract itself is missing. */
  async function installedLangs(): Promise<string[] | null> {
    if (langsCache && Date.now() - langsCache.at < LANGS_CACHE_MS) return langsCache.installed
    let installed: string[] | null
    try {
      const res = await core.shell.exec('tesseract', ['--list-langs'])
      installed = parseTesseractLangs(`${res.stdout}\n${res.stderr ?? ''}`)
    } catch {
      installed = null
    }
    langsCache = { at: Date.now(), installed }
    return installed
  }

  async function ocrPlan(): Promise<OcrPlan> {
    const wanted = parseLangSetting(await core.settings.read<string>('ocrLanguages'))
    const installed = await installedLangs()
    const { use, missing } = resolveOcrLangs(installed ?? [], wanted)
    return {
      use: installed ? use : [],
      missing,
      packages: ocrPackages(missing, installed === null),
    }
  }

  function imagePath(payload: unknown): string {
    const path = (payload as Partial<ImagePayload> | null | undefined)?.path
    if (!isAttachmentPath(path)) throw new Error('Not an omnibar attachment')
    return path
  }

  function mimeOf(payload: unknown, path: string): string {
    const mime = (payload as Partial<ImagePayload> | null | undefined)?.mime
    if (typeof mime === 'string' && /^image\/[a-z0-9.+-]+$/i.test(mime)) return mime
    return MIME_BY_EXT[extOf(path)] ?? 'image/png'
  }

  async function readDataUrl(path: string, mime: string): Promise<string> {
    return toDataUrl(await core.fs.readFileBinary(path), mime)
  }

  async function picturesDir(): Promise<string> {
    const home = core.fs.homedir()
    try {
      const res = await core.shell.exec('xdg-user-dir', ['PICTURES'])
      const dir = res.stdout.trim()
      if (res.code === 0 && dir.startsWith('/') && dir !== home) return dir
    } catch {
      // xdg-user-dir not installed
    }
    return `${home}/Pictures`
  }

  async function reveal(dir: string): Promise<void> {
    try {
      const res = await core.shell.exec('gio', ['open', dir])
      if (res.code === 0) return
    } catch {
      // gio missing: fall back to xdg-open
    }
    await core.shell.open(dir).catch((err) => core.logger.warn('reveal failed', err))
  }

  function evalItem(
    action: ImageAction,
    image: QueryAttachment,
    plan: OcrPlan,
    rest: string
  ): ImageEvalItem {
    const payload = { path: image.path, mime: image.mime }
    const base = { id: EXT_ID, icon: ICONS[action], confidence: 0 }
    switch (action) {
      case 'ocr':
        return plan.use.length > 0
          ? {
              ...base,
              title: t('actions.ocr'),
              subtitle: t('provider.ocrSubtitle', { langs: plan.use.join('+') }),
              execute: { channel: 'ocr:open', payload: {} },
            }
          : {
              ...base,
              icon: 'package',
              title: t('actions.installOcr'),
              subtitle: t('provider.installSubtitle', { packages: plan.packages.join(' ') }),
              execute: { channel: 'ocr:install', payload: { packages: plan.packages } },
            }
      case 'lens':
        return {
          ...base,
          title: t('actions.lens'),
          subtitle: t('provider.lensSubtitle'),
          execute: { channel: 'lens', payload },
        }
      case 'copy':
        return {
          ...base,
          title: t('actions.copy'),
          subtitle: t('provider.copySubtitle'),
          execute: { channel: 'copy', payload },
        }
      case 'save':
        return {
          ...base,
          title: t('actions.save'),
          subtitle: t('provider.saveSubtitle'),
          execute: { channel: 'save', payload: { path: image.path } },
        }
      case 'ask':
        return {
          ...base,
          title: t('actions.ask'),
          subtitle: rest || t('provider.askSubtitle'),
          execute: { channel: 'ask', payload: { text: rest } },
        }
    }
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: ImageEvalItem[] }> => {
      const p = (payload ?? {}) as Partial<ProviderEvalPayload>
      const image = p.attachments?.find((a) => a?.kind === 'image' && isAttachmentPath(a.path))
      if (!image) return { items: [] }
      const ranked = rankImageActions(p.text ?? '')
      const plan = await ocrPlan()
      // The shell sorts a section by confidence; keep the ranked order.
      const items = ranked.order.map((action, idx) => ({
        ...evalItem(action, image, plan, ranked.rest),
        confidence: Math.max(0.1, (ranked.matched ? 0.95 : 0.8) - idx * 0.05),
      }))
      if (plan.use.length > 0 && plan.missing.length > 0) {
        // Some wanted languages work, the rest can be installed.
        items.push({
          ...evalItem('ocr', image, { ...plan, use: [] }, ranked.rest),
          confidence: 0.1,
        })
      }
      return { items }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'ocr:open',
    async (): Promise<OpenToolResult> => ({ toolId: EXT_ID, query: '' }),
    { expose: 'public' }
  )

  core.ipc.handle(
    'ocr:install',
    async (payload: unknown): Promise<OpenToolResult> => {
      const packages = (payload as Partial<InstallPayload> | null | undefined)?.packages
      if (
        !Array.isArray(packages) ||
        packages.length === 0 ||
        !packages.every((p) => typeof p === 'string' && OCR_PACKAGE.test(p))
      ) {
        throw new Error('Invalid OCR package list')
      }
      // Comma-separated: the Package Manager lists every package, not an AND search.
      return { toolId: PACKAGES_ID, query: packages.join(', ') }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'ask',
    async (payload: unknown): Promise<OpenToolResult> => {
      const text = (payload as AskPayload | null | undefined)?.text
      return { toolId: OLLAMA_ID, query: typeof text === 'string' ? text : '' }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'lens',
    async (payload: unknown): Promise<LensResult> => {
      const path = imagePath(payload)
      const mime = mimeOf(payload, path)
      const bytes = await core.fs.readFileBinary(path)
      const url = await uploadToLens(fetch, bytes, mime, core.i18n.locale)
      if (url) {
        await core.shell.open(url)
        return { hide: true, fallback: false }
      }
      core.logger.warn('Google Lens upload failed; falling back to clipboard + lens.google.com')
      await core.clipboard.writeImage(toDataUrl(bytes, mime))
      await core.shell.open(LENS_HOME_URL)
      return { hide: true, fallback: true }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'copy',
    async (payload: unknown): Promise<HideResult> => {
      const path = imagePath(payload)
      await core.clipboard.writeImage(await readDataUrl(path, mimeOf(payload, path)))
      return { hide: true }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'save',
    async (payload: unknown): Promise<SaveResult> => {
      const path = imagePath(payload)
      const pictures = await picturesDir()
      const dir = saveDir(pictures)
      await core.fs.mkdir(dir, { recursive: true })
      const dest = await uniquePath(savePath(pictures, new Date(), extOf(path)), (p) =>
        core.fs.fileExists(p)
      )
      await core.fs.writeFile(dest, await core.fs.readFileBinary(path))
      core.logger.info(`image-actions: saved ${dest}`)
      await reveal(dir)
      return { hide: true, path: dest }
    },
    { expose: 'public' }
  )

  // Private: only the OCR tool calls these.
  core.ipc.handle('ocr', async (payload: unknown): Promise<OcrResult> => {
    const path = imagePath(payload)
    const plan = await ocrPlan()
    if (plan.use.length === 0) return { status: 'missing', packages: plan.packages }
    const res = await core.shell.exec('tesseract', buildTesseractArgs(path, plan.use), {
      maxBuffer: OCR_MAX_BUFFER,
    })
    if (res.code !== 0) {
      return { status: 'error', message: res.stderr?.trim() || `tesseract exited with ${res.code}` }
    }
    return {
      status: 'ok',
      text: res.stdout,
      paragraphs: splitParagraphs(res.stdout),
      langs: plan.use,
    }
  })

  core.ipc.handle('copyText', async (payload: unknown): Promise<void> => {
    const text = (payload as Partial<CopyTextPayload> | null | undefined)?.text
    if (typeof text !== 'string') throw new Error('text must be a string')
    await core.clipboard.writeText(text)
  })
}
