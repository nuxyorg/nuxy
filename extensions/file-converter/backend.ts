import type { CoreContext } from '@nuxyorg/extension-sdk'
import {
  detectFamily,
  extOf,
  findTargetForPaths,
  isImageBatch,
  isMultiBatch,
  missingPackages,
  targetsForPaths,
  type ConvertBinary,
} from './utils/formats.ts'
import { buildConvertPlan } from './utils/convert.ts'
import {
  parsePathFromText,
  parsePathsFromText,
  pickExistingPaths,
} from './utils/resolve-clipboard.ts'
import { basenameOf, dirnameOf, uniquePath } from './utils/save.ts'
import { buildPreview, buildThumbUrl } from './utils/preview.ts'
import type {
  ConvertPayload,
  ConvertResult,
  CopyResultPayload,
  FilePreview,
  InputInfo,
  ResolveResult,
} from './types.ts'

async function withPreview(
  core: CoreContext,
  paths: string[],
  fromClipboardImage: boolean,
  t: (key: string, vars?: Record<string, string | number>) => string
): Promise<ResolveResult> {
  const input = await buildInputInfo(core, paths, fromClipboardImage, t)
  let preview: FilePreview | undefined
  try {
    preview = await buildPreview(core, input.path)
  } catch (err) {
    core.logger.warn(`file-converter: preview failed: ${String(err)}`)
  }
  return { status: 'ok', input, preview }
}

const CONVERT_TIMEOUT_MS = 120_000
const WHICH_CACHE_MS = 60_000

const whichCache = new Map<string, { at: number; path: string | null }>()

/** Cleared on each `register` so tests start fresh. */
export function clearWhichCache(): void {
  whichCache.clear()
}

async function which(core: CoreContext, name: string): Promise<string | null> {
  const cached = whichCache.get(name)
  if (cached && Date.now() - cached.at < WHICH_CACHE_MS) return cached.path
  let path: string | null = null
  try {
    const { code, stdout } = await core.shell.exec('which', [name])
    const trimmed = stdout.trim()
    if (code === 0 && trimmed) path = trimmed
  } catch {
    path = null
  }
  whichCache.set(name, { at: Date.now(), path })
  return path
}

function runSpawn(
  core: CoreContext,
  cmd: string,
  args: string[],
  timeoutMs: number
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    let stderr = ''
    let done = false
    const handle = core.shell.spawn(cmd, args)
    const finish = (code: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, stderr })
    }
    const timer = setTimeout(() => {
      finish(null)
      handle.kill('SIGKILL')
    }, timeoutMs)
    handle.onData((chunk) => {
      stderr += chunk
    })
    handle.onClose(finish)
  })
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const m = /^data:([^;,]+)?(;base64)?,([\s\S]+)$/i.exec(dataUrl)
  if (!m || !m[2]) throw new Error('Clipboard image is not a base64 data URL')
  return Uint8Array.from(Buffer.from(m[3], 'base64'))
}

async function downloadsDir(core: CoreContext): Promise<string> {
  const home = core.fs.homedir()
  try {
    const res = await core.shell.exec('xdg-user-dir', ['DOWNLOAD'])
    const dir = res.stdout.trim()
    if (res.code === 0 && dir.startsWith('/') && dir !== home) return dir
  } catch {
    // xdg-user-dir missing
  }
  return `${home.replace(/\/+$/, '')}/Downloads`
}

async function buildInputInfo(
  core: CoreContext,
  pathsIn: string[],
  fromClipboardImage: boolean,
  t: (key: string, vars?: Record<string, string | number>) => string
): Promise<InputInfo> {
  const paths = pathsIn.filter(Boolean)
  const path = paths[0]!
  let size: number | null = null
  let total = 0
  for (const p of paths) {
    try {
      const st = await core.fs.stat(p)
      if (typeof st.size === 'number') total += st.size
    } catch {
      // skip
    }
  }
  size = paths.length ? total : null

  const thumbs: string[] = []
  if (paths.every((p) => detectFamily(p) === 'image')) {
    for (const p of paths.slice(0, 40)) {
      thumbs.push(await buildThumbUrl(core, p))
    }
  }

  const multi = isMultiBatch(paths)
  const images = isImageBatch(paths)
  return {
    path,
    paths,
    thumbs,
    name: multi
      ? images
        ? t('batch.images', { count: paths.length })
        : t('batch.files', { count: paths.length })
      : basenameOf(path),
    family: images ? 'image' : multi ? 'unknown' : detectFamily(path),
    ext: multi ? '' : extOf(path),
    size,
    fromClipboardImage,
    targets: targetsForPaths(paths),
  }
}

async function resolveMagickProgram(core: CoreContext): Promise<string | null> {
  return (await which(core, 'magick')) ?? (await which(core, 'convert'))
}

async function resolveBinary(core: CoreContext, binary: ConvertBinary): Promise<string | null> {
  if (!binary) return null
  if (binary === 'magick') return resolveMagickProgram(core)
  if (binary === 'pdftoppm') return which(core, 'pdftoppm')
  if (binary === 'zip') return which(core, 'zip')
  return which(core, 'ffmpeg')
}

function outputStem(inputPath: string): string {
  const base = basenameOf(inputPath)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

export function register(core: CoreContext): void {
  clearWhichCache()
  core.registry.registerTool({ name: 'file-converter' })

  const t = (key: string, vars?: Record<string, string | number>): string => core.i18n.t(key, vars)

  core.ipc.handle(
    'resolveClipboard',
    async (): Promise<ResolveResult> => {
      try {
        const files = await core.clipboard.readFiles()
        const existingFiles = await pickExistingPaths(files, (p) => core.fs.fileExists(p))
        if (existingFiles.length > 0) {
          return withPreview(core, existingFiles, false, t)
        }

        const text = (await core.clipboard.readText()) ?? ''
        const many = parsePathsFromText(text, core.fs.homedir())
        if (many.length > 1) {
          const existing = await pickExistingPaths(many, (p) => core.fs.fileExists(p))
          if (existing.length === 0) {
            return { status: 'missing-file', error: t('error.missingFile', { path: many[0]! }) }
          }
          return withPreview(core, existing, false, t)
        }
        const fromText = parsePathFromText(text, core.fs.homedir())
        if (fromText) {
          if (!(await core.fs.fileExists(fromText))) {
            return { status: 'missing-file', error: t('error.missingFile', { path: fromText }) }
          }
          return withPreview(core, [fromText], false, t)
        }

        const dataUrl = await core.clipboard.readImage()
        if (dataUrl) {
          const bytes = dataUrlToBytes(dataUrl)
          const dir = await core.fs.mkdtemp('nuxy-fc-')
          const path = `${dir}/clipboard.png`
          await core.fs.writeFile(path, bytes)
          return withPreview(core, [path], true, t)
        }

        return { status: 'empty', error: t('error.emptyClipboard') }
      } catch (err) {
        core.logger.warn(`file-converter: resolve failed: ${String(err)}`)
        return { status: 'error', error: String(err) }
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'inspect',
    async (payload: unknown): Promise<ResolveResult> => {
      const path = (payload as { path?: unknown } | null)?.path
      if (typeof path !== 'string' || !path.startsWith('/')) {
        return { status: 'error', error: t('error.badPath') }
      }
      if (!(await core.fs.fileExists(path))) {
        return { status: 'missing-file', error: t('error.missingFile', { path }) }
      }
      return withPreview(core, [path], false, t)
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'preview',
    async (payload: unknown): Promise<FilePreview | null> => {
      const path = (payload as { path?: unknown } | null)?.path
      if (typeof path !== 'string' || !path.startsWith('/')) return null
      if (!(await core.fs.fileExists(path))) return null
      try {
        return await buildPreview(core, path)
      } catch (err) {
        core.logger.warn(`file-converter: preview failed: ${String(err)}`)
        return null
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'convert',
    async (payload: unknown): Promise<ConvertResult> => {
      const body = payload as Partial<ConvertPayload> | null
      const path = body?.path
      const targetId = body?.targetId
      const pathsRaw = Array.isArray(body?.paths)
        ? body!.paths!.filter((p): p is string => typeof p === 'string' && p.length > 0)
        : null
      if (typeof path !== 'string' || typeof targetId !== 'string') {
        return { status: 'error', error: t('error.badPayload') }
      }

      const paths = pathsRaw && pathsRaw.length > 0 ? pathsRaw : [path]
      for (const p of paths) {
        if (!(await core.fs.fileExists(p))) {
          return { status: 'error', error: t('error.missingFile', { path: p }) }
        }
      }

      const target = findTargetForPaths(paths, targetId)
      if (!target || !target.binary) {
        return { status: 'unsupported', error: t('error.unsupported') }
      }

      const program = await resolveBinary(core, target.binary)
      if (!program) {
        return {
          status: 'missing',
          missing: { program: target.binary, packages: missingPackages(target.binary) },
        }
      }

      const family = detectFamily(path)
      const outDir = body?.fromClipboardImage
        ? await downloadsDir(core)
        : dirnameOf(path) || (await downloadsDir(core))

      try {
        await core.fs.mkdir(outDir, { recursive: true })
      } catch {
        // may already exist
      }

      // ── N→N: convert each file ────────────────────────────────────────────
      if (target.mode === 'each') {
        const outputs: string[] = []
        for (const src of paths) {
          const desired = `${outDir}/${outputStem(src)}.${target.ext}`
          const outputPath = await uniquePath(desired, (p) => core.fs.fileExists(p))
          const srcFamily = detectFamily(src)
          const plan = buildConvertPlan(src, outputPath, srcFamily, target.ext, target.binary)
          let { code, stderr } = await runSpawn(core, program, plan.args, CONVERT_TIMEOUT_MS)
          let finalPath = plan.outputPath
          if (code !== 0 && target.binary === 'magick' && srcFamily === 'image') {
            const ffmpeg = await which(core, 'ffmpeg')
            if (ffmpeg) {
              const fb = buildConvertPlan(src, outputPath, srcFamily, target.ext, 'ffmpeg')
              const again = await runSpawn(core, ffmpeg, fb.args, CONVERT_TIMEOUT_MS)
              code = again.code
              stderr = again.stderr
              finalPath = fb.outputPath
            }
          }
          if (code !== 0) {
            return {
              status: 'error',
              error: t('error.convertFailed', {
                message: (stderr || `exit ${code}`).slice(0, 200),
              }),
            }
          }
          if (!(await core.fs.fileExists(finalPath))) {
            return { status: 'error', error: t('error.noOutput') }
          }
          outputs.push(finalPath)
        }
        let preview: FilePreview | undefined
        try {
          preview = await buildPreview(core, outputs[0]!)
        } catch {
          preview = undefined
        }
        return { status: 'ok', outputPath: outputs[0], outputPaths: outputs, preview }
      }

      // ── Archive / combine / single ───────────────────────────────────────
      const combine = target.mode === 'combine' && isImageBatch(paths)
      const archive = target.mode === 'archive'
      const stem = archive ? 'archive' : combine ? 'images' : outputStem(path)
      const desired = `${outDir}/${stem}.${target.ext}`
      const outputPath = await uniquePath(desired, (p) => core.fs.fileExists(p))

      const plan = buildConvertPlan(
        path,
        outputPath,
        family,
        target.ext,
        target.binary,
        undefined,
        archive || combine ? paths : undefined
      )

      let { code, stderr } = await runSpawn(core, program, plan.args, CONVERT_TIMEOUT_MS)
      let finalPath = plan.outputPath

      if (code !== 0 && target.binary === 'magick' && family === 'image' && !combine) {
        const ffmpeg = await which(core, 'ffmpeg')
        if (ffmpeg) {
          const fb = buildConvertPlan(path, outputPath, family, target.ext, 'ffmpeg')
          const again = await runSpawn(core, ffmpeg, fb.args, CONVERT_TIMEOUT_MS)
          code = again.code
          stderr = again.stderr
          finalPath = fb.outputPath
        }
      }

      if (code !== 0) {
        return {
          status: 'error',
          error: t('error.convertFailed', {
            message: (stderr || `exit ${code}`).slice(0, 200),
          }),
        }
      }

      if (!(await core.fs.fileExists(finalPath))) {
        return { status: 'error', error: t('error.noOutput') }
      }
      let preview: FilePreview | undefined
      if (!archive) {
        try {
          preview = await buildPreview(core, finalPath)
        } catch {
          preview = undefined
        }
      }
      return { status: 'ok', outputPath: finalPath, preview }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'reveal',
    async (payload: unknown): Promise<{ ok: boolean }> => {
      const path = (payload as { path?: unknown } | null)?.path
      if (typeof path !== 'string') return { ok: false }
      const dir = dirnameOf(path) || path
      try {
        await core.shell.open(dir)
        return { ok: true }
      } catch (err) {
        core.logger.warn(`file-converter: reveal failed: ${String(err)}`)
        return { ok: false }
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'copyResult',
    async (payload: unknown): Promise<{ ok: boolean }> => {
      const body = payload as Partial<CopyResultPayload> | null
      const path = body?.path
      const mode = body?.mode
      if (typeof path !== 'string' || !mode) return { ok: false }
      try {
        if (mode === 'path') {
          await core.clipboard.writeText(path)
        } else if (mode === 'files') {
          await core.clipboard.writeFiles([path])
        } else if (mode === 'image') {
          const bytes = await core.fs.readFileBinary(path)
          const b64 = Buffer.from(bytes).toString('base64')
          const ext = extOf(path)
          const mime =
            ext === 'jpg' || ext === 'jpeg'
              ? 'image/jpeg'
              : ext === 'webp'
                ? 'image/webp'
                : ext === 'gif'
                  ? 'image/gif'
                  : 'image/png'
          await core.clipboard.writeImage(`data:${mime};base64,${b64}`)
        } else {
          return { ok: false }
        }
        return { ok: true }
      } catch (err) {
        core.logger.warn(`file-converter: copy failed: ${String(err)}`)
        return { ok: false }
      }
    },
    { expose: 'public' }
  )
}
