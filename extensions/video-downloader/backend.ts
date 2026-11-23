import type { CoreContext, IpcInvokeContext } from '@nuxyorg/extension-sdk'
import type { SpawnHandle } from '@nuxyorg/core'
import type {
  DownloadPayload,
  GetFormatsPayload,
  JobIdPayload,
  VideoFormat,
  SubtitleTrack,
  VideoMetadata,
} from './types.ts'
import { isHttpUrl, isVideoUrl } from './utils/video-url.ts'
import { classifyYtdlpError } from './utils/classify-error.ts'
import { PROGRESS_RE } from './utils/progress.ts'
import { assertJobControl } from './utils/job-control.ts'
import { parseExtraArgs } from './utils/parse-args.ts'
import { checkExtraArgs } from './utils/safe-args.ts'
import { resolveThumbnailUrl } from './utils/fetch-thumbnail.ts'
import { FORMAT_ID_RE, validateMediaPayload, type MediaRequest } from './utils/media-plan.ts'
import { MediaJobs, writeSecretFiles, type SecretFiles } from './media-jobs.ts'

const EXT_ID = 'com.nuxy.video-downloader'

/**
 * yt-dlp output template printing only the info fields `getFormats` reads. `-J` would also dump
 * `automatic_captions`, which alone can exceed 10 MB (YouTube auto-translations) and overflow
 * `maxBuffer`. Prints one JSON line per video, so a playlist yields several lines.
 */
export const INFO_TEMPLATE =
  '%(.{title,thumbnail,thumbnails,subtitles,duration,uploader,channel,formats})j'
const DOWNLOAD_MANAGER_ID = 'com.nuxy.download-manager'

const DESTINATION_RE = /\[download] Destination:\s+(.+)/
const ALREADY_DOWNLOADED_RE = /\[download]\s+(.+?)\s+has already been downloaded/
const MERGED_RE = /\[(?:Merger|ffmpeg)] Merging formats into\s+"(.+?)"/

let ytdlpBin: string | null | undefined
let ffmpegBin: string | null | undefined

async function resolveFfmpegBin(core: CoreContext): Promise<string | null> {
  if (ffmpegBin !== undefined) return ffmpegBin
  const { code, stdout } = await core.shell
    .exec('which', ['ffmpeg'])
    .catch(() => ({ code: 1, stdout: '' }))
  ffmpegBin = code === 0 && stdout.trim() ? stdout.trim() : null
  return ffmpegBin
}

/** Whether a request carries context that must reach yt-dlp through secret files. */
function hasRequestContext(req: MediaRequest): boolean {
  return Boolean(
    req.referer || req.origin || req.userAgent || req.cookies || Object.keys(req.headers).length
  )
}

function secretArgs(secrets: SecretFiles | null): string[] {
  if (!secrets) return []
  return [
    '--config-locations',
    secrets.configPath,
    ...(secrets.cookiesPath ? ['--cookies', secrets.cookiesPath] : []),
  ]
}

/** The user's extra yt-dlp arguments; throws if one is not on the allowlist (`safe-args.ts`). */
async function readExtraArgs(core: CoreContext): Promise<string[]> {
  const args = parseExtraArgs(await core.settings.read<string>('extraArgs'))
  const check = checkExtraArgs(args)
  if (!check.ok) throw new Error(core.i18n.t('errors.unsafeArg', { arg: check.arg }))
  return args
}

/**
 * What `resume` needs to restart a job's yt-dlp; kept in storage so it survives an app restart.
 * Extra args are not saved: a restored job reads them from the setting (checked) again.
 */
interface SavedJob {
  jobId: string
  url: string
  formatId: string
  outputTemplate: string
  outputPath: string | null
  controllerExtId: string
}

interface ActiveJob extends Omit<SavedJob, 'jobId'> {
  extraArgs: string[]
  /** The running yt-dlp; null for a job restored from storage until it resumes. */
  handle: SpawnHandle | null
  /** Set by `pause`: the process it kills exits non-zero, which is not a failure. */
  paused?: boolean
}

const JOBS_FILE = 'jobs.json'

const OUTPUT_NAME = '%(title)s.%(ext)s'

/** `<dir>/%(title)s.%(ext)s` → `<dir>`, when `<dir>` is a plain absolute path; else null. */
function outputDirOf(template: string): string | null {
  if (!template.endsWith(`/${OUTPUT_NAME}`)) return null
  const dir = template.slice(0, -OUTPUT_NAME.length - 1)
  const absolute = dir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(dir)
  const plain = !dir.includes('%') && !dir.split(/[\\/]/).includes('..')
  return absolute && plain ? dir : null
}

/**
 * A saved job as `resume` may use it. The file can be edited by anything running as
 * this user, so every field that reaches yt-dlp or `fs.rm` is checked: an http(s) url,
 * a format id (not an option), output into a plain dir under our own file name, an
 * output path inside that dir, and the download manager as controller.
 */
function isSavedJob(value: unknown): value is SavedJob {
  const j = value as SavedJob
  if (
    !j ||
    typeof j.jobId !== 'string' ||
    typeof j.url !== 'string' ||
    !isHttpUrl(j.url) ||
    typeof j.formatId !== 'string' ||
    j.formatId.length > 200 ||
    j.formatId.startsWith('-') ||
    !FORMAT_ID_RE.test(j.formatId) ||
    typeof j.outputTemplate !== 'string' ||
    j.controllerExtId !== DOWNLOAD_MANAGER_ID
  ) {
    return false
  }
  const dir = outputDirOf(j.outputTemplate)
  if (dir === null) return false
  if (j.outputPath === null) return true
  if (typeof j.outputPath !== 'string' || !j.outputPath.startsWith(`${dir}/`)) return false
  const name = j.outputPath.slice(dir.length + 1)
  return name !== '' && !/[\\/]/.test(name) && name !== '..'
}

function unitToBytes(value: number, unit: string): number {
  const mult = unit === 'Gi' ? 1024 * 1024 * 1024 : unit === 'Mi' ? 1024 * 1024 : 1024
  return value * mult
}

function parseProgress(
  chunk: string
): { percent: number; totalBytes: number | null; speedBps: number | null } | null {
  const m = PROGRESS_RE.exec(chunk)
  if (!m) return null
  const percent = parseFloat(m[1])
  const totalBytes = m[2] ? unitToBytes(parseFloat(m[2]), m[3]) : null
  const speedBps = m[4] ? unitToBytes(parseFloat(m[4]), m[5]) : null
  return { percent, totalBytes, speedBps }
}

function resolveDownloadDir(core: CoreContext, rawSetting: string | null | undefined): string {
  const downloadDirSetting = rawSetting?.trim() || '~/Downloads'
  return downloadDirSetting.startsWith('~/')
    ? `${core.fs.homedir()}/${downloadDirSetting.slice(2)}`
    : downloadDirSetting
}

async function resolveYtdlpBin(core: CoreContext): Promise<string | null> {
  if (ytdlpBin !== undefined) return ytdlpBin

  const whichResult = await core.shell.exec('which', ['yt-dlp']).catch((err) => {
    core.logger.warn('Failed to check yt-dlp binary', err)
    return { code: 1, stdout: '' }
  })
  const { code, stdout } = whichResult
  const resolved = code === 0 && stdout.trim() ? stdout.trim() : null
  ytdlpBin = resolved
  return resolved
}

async function checkBinary(core: CoreContext): Promise<boolean> {
  return (await resolveYtdlpBin(core)) !== null
}

export function register(core: CoreContext): void {
  ytdlpBin = undefined
  ffmpegBin = undefined
  core.registry.registerTool({ name: 'video-downloader' })
  core.registry.registerProvider({ name: 'video-downloader' })

  const jobs = new Map<string, ActiveJob>()

  /**
   * Jobs that can still be resumed, by id: running, paused, or killed (an app quit or a
   * failure). Loaded from storage on first use; dropped once a job completes or is cancelled.
   */
  let saved: Promise<Map<string, SavedJob>> | null = null
  let saving: Promise<void> = Promise.resolve()

  function savedJobs(): Promise<Map<string, SavedJob>> {
    saved ??= core.storage
      .read<unknown>(JOBS_FILE)
      .catch(() => null)
      .then(
        (list) =>
          new Map((Array.isArray(list) ? list.filter(isSavedJob) : []).map((j) => [j.jobId, j]))
      )
    return saved
  }

  /** Records (or with `null`, forgets) a job, then writes the list; writes run in order. */
  function saveJob(jobId: string, job: ActiveJob | null): Promise<void> {
    saving = saving.then(async () => {
      const map = await savedJobs()
      if (job) {
        const { url, formatId, outputTemplate, outputPath, controllerExtId } = job
        map.set(jobId, { jobId, url, formatId, outputTemplate, outputPath, controllerExtId })
      } else {
        map.delete(jobId)
      }
      await core.storage.write(JOBS_FILE, Array.from(map.values())).catch((err) => {
        core.logger.warn('Failed to save video jobs', err)
      })
    })
    return saving
  }

  /** The job in memory, or one saved before an app restart (restored as paused). */
  async function findJob(jobId: string): Promise<ActiveJob | null> {
    const live = jobs.get(jobId)
    if (live) return live
    const stored = (await savedJobs()).get(jobId)
    if (!stored) return null
    const { url, formatId, outputTemplate, outputPath, controllerExtId } = stored
    const job: ActiveJob = {
      url,
      formatId,
      outputTemplate,
      extraArgs: await readExtraArgs(core),
      outputPath,
      controllerExtId,
      handle: null,
      paused: true,
    }
    jobs.set(jobId, job)
    return job
  }
  const mediaJobs = new MediaJobs(core)

  async function mediaDeps(needFfmpeg: boolean) {
    const ytdlp = await resolveYtdlpBin(core)
    if (!ytdlp) throw new Error(core.i18n.t('install.notInstalled'))
    const ffmpeg = await resolveFfmpegBin(core)
    if (needFfmpeg && !ffmpeg) throw new Error(core.i18n.t('errors.ffmpegMissing'))
    const dir = resolveDownloadDir(core, await core.settings.read<string>('downloadPath'))
    return { ytdlp, ffmpeg, dir, extraArgs: await readExtraArgs(core) }
  }
  let installed: boolean | null = null

  void checkBinary(core).then((ok) => {
    installed = ok
    if (!ok) core.logger.warn('yt-dlp is not installed. Install it with: pip install yt-dlp')
  })

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: unknown[] }> => {
      const text = (payload as { text?: string } | null | undefined)?.text?.trim() ?? ''
      if (!isHttpUrl(text)) return { items: [] }

      return {
        items: [
          {
            id: EXT_ID,
            title: core.i18n.t('provider.download'),
            subtitle: core.i18n.t('provider.subtitle', { url: text }),
            icon: 'video',
            isTool: true,
            initialQuery: text,
            // Known video hosts are almost certainly meant to be downloaded; any other
            // page may still work via yt-dlp's generic extractor, so rank it lower.
            confidence: isVideoUrl(text) ? 0.95 : 0.6,
          },
        ],
      }
    },
    { expose: 'public' }
  )

  function attachHandlers(jobId: string, job: ActiveJob, handle: SpawnHandle): void {
    handle.onData((chunk) => {
      const before = job.outputPath
      const destMatch = DESTINATION_RE.exec(chunk)
      if (destMatch) job.outputPath = destMatch[1].trim()
      const alreadyMatch = ALREADY_DOWNLOADED_RE.exec(chunk)
      if (alreadyMatch) job.outputPath = alreadyMatch[1].trim()
      const mergerMatch = MERGED_RE.exec(chunk)
      if (mergerMatch) job.outputPath = mergerMatch[1].trim()
      if (job.outputPath !== before) void saveJob(jobId, job)

      const progress = parseProgress(chunk)
      if (!progress) return
      const bytesDownloaded =
        progress.totalBytes !== null
          ? Math.round((progress.percent / 100) * progress.totalBytes)
          : 0
      void core.extensions.invoke(DOWNLOAD_MANAGER_ID, 'updateExternal', {
        extensionId: EXT_ID,
        jobId,
        status: 'downloading',
        bytesDownloaded,
        totalBytes: progress.totalBytes,
        speedBps: progress.speedBps ?? 0,
        filePath: job.outputPath,
      })
    })

    handle.onClose((code) => {
      // A process replaced by `resume`, or killed by `pause`: the job lives on.
      if (job.handle !== handle || job.paused) return
      const status = code === 0 ? 'completed' : 'failed'
      void core.extensions.invoke(DOWNLOAD_MANAGER_ID, 'updateExternal', {
        extensionId: EXT_ID,
        jobId,
        status,
        speedBps: 0,
        filePath: job.outputPath,
        ...(status === 'failed' ? { error: `yt-dlp exited with code ${code}` } : {}),
      })
      jobs.delete(jobId)
      // A failed job stays saved: Retry resumes it with `--continue`.
      if (status === 'completed') void saveJob(jobId, null)
    })
  }

  core.ipc.handle('status', async () => ({
    installed: installed ?? (await checkBinary(core)),
  }))

  core.ipc.handle(
    'getFormats',
    async (payload: unknown): Promise<VideoMetadata> => {
      const checked = validateMediaPayload(payload as GetFormatsPayload)
      if (!checked.ok) throw new Error(core.i18n.t('errors.invalidRequest'))
      const req = checked.value
      const bin = await resolveYtdlpBin(core)
      if (!bin) throw new Error(core.i18n.t('install.notInstalled'))

      const extraArgs = await readExtraArgs(core)
      const secrets = hasRequestContext(req) ? await writeSecretFiles(core, req) : null
      const execArgs = [
        ...secretArgs(secrets),
        '-O',
        INFO_TEMPLATE,
        '--no-download',
        ...extraArgs,
        '--',
        req.url,
      ]

      let stdout: string
      let stderr: string | undefined
      let code: number
      try {
        ;({ stdout, stderr, code } = await core.shell.exec(bin, execArgs, {
          maxBuffer: 10 * 1024 * 1024,
        }))
      } catch (err) {
        const e = err as { code?: string }
        if (e.code === 'ENOENT') {
          throw new Error(core.i18n.t('install.notInstalled'))
        }
        throw err
      } finally {
        await secrets?.cleanup()
      }

      if (code !== 0) {
        // Line 1: localized cause; line 2 (optional): yt-dlp's own message.
        const { kind, detail } = classifyYtdlpError(stderr ?? '')
        const message =
          kind === 'unknown' ? core.i18n.t('errors.fetchFailed') : core.i18n.t(`errors.${kind}`)
        throw new Error(detail ? `${message}\n${detail}` : message)
      }

      const entries = stdout.split('\n').filter((l) => l.trim())
      // Several entries: a playlist, which has no formats of its own.
      if (entries.length > 1) throw new Error(core.i18n.t('errors.noFormats'))

      let parsed: unknown
      try {
        parsed = JSON.parse(entries[0] ?? '')
      } catch {
        throw new Error(core.i18n.t('errors.fetchFailed'))
      }

      if (!parsed || typeof parsed !== 'object') {
        throw new Error(core.i18n.t('errors.fetchFailed'))
      }

      const data = parsed as {
        title?: string
        thumbnail?: string
        thumbnails?: Array<{ url: string }>
        subtitles?: Record<string, Array<{ ext?: string; name?: string; url?: string }> | undefined>
        duration?: number
        uploader?: string
        channel?: string
        formats: Array<{
          format_id: string
          ext: string
          resolution?: string
          width?: number
          height?: number
          filesize?: number | null
          filesize_approx?: number | null
          format_note?: string
          vcodec?: string
          acodec?: string
          fps?: number | null
          tbr?: number | null
        }>
      }

      const title = data.title ?? 'Unknown Video'
      const rawThumbnail =
        data.thumbnail ??
        (data.thumbnails && data.thumbnails.length > 0
          ? data.thumbnails[data.thumbnails.length - 1].url
          : null) ??
        null
      const thumbnail = await resolveThumbnailUrl(core, rawThumbnail, extraArgs)
      const duration = typeof data.duration === 'number' ? data.duration : null
      const uploader = data.uploader ?? data.channel ?? null

      if (!Array.isArray(data.formats)) {
        throw new Error(core.i18n.t('errors.noFormats'))
      }

      const formats = data.formats.map(
        (f): VideoFormat => ({
          formatId: f.format_id,
          ext: f.ext,
          resolution:
            f.resolution ??
            (f.vcodec !== 'none' && f.height ? `${f.width}x${f.height}` : 'audio only'),
          filesize: f.filesize ?? f.filesize_approx ?? null,
          note: f.format_note ?? f.resolution ?? '',
          vcodec: f.vcodec ?? 'none',
          acodec: f.acodec ?? 'none',
          fps: f.fps ?? null,
          tbr: f.tbr ?? null,
        })
      )

      const subtitles: SubtitleTrack[] = Object.entries(data.subtitles ?? {}).flatMap(
        ([lang, list]) =>
          Array.isArray(list) && list.length > 0 && lang !== 'live_chat'
            ? [
                {
                  lang,
                  name: list[0]?.name || lang,
                  ext: list[0]?.ext ?? '',
                  ...(typeof list[0]?.url === 'string' ? { url: list[0].url } : {}),
                },
              ]
            : []
      )

      return { title, thumbnail, duration, uploader, formats, subtitles }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'downloadMedia',
    async (payload: unknown): Promise<{ jobId: string }> => {
      const checked = validateMediaPayload(payload)
      if (!checked.ok) throw new Error(core.i18n.t('errors.invalidRequest'))
      const deps = await mediaDeps(Boolean(checked.value.audioUrl))
      try {
        await core.fs.mkdir(deps.dir, { recursive: true })
      } catch {
        throw new Error(core.i18n.t('errors.downloadFailed'))
      }
      return mediaJobs.start(checked.value, deps)
    },
    { expose: 'public' }
  )

  core.ipc.handle('download', async (payload: unknown): Promise<{ jobId: string }> => {
    const { url, formatId, metadata } = payload as DownloadPayload
    const bin = await resolveYtdlpBin(core)
    if (!bin) throw new Error(core.i18n.t('install.notInstalled'))

    const dir = resolveDownloadDir(core, await core.settings.read<string>('downloadPath'))
    try {
      await core.fs.mkdir(dir, { recursive: true })
    } catch {
      throw new Error(core.i18n.t('errors.downloadFailed'))
    }
    const outputTemplate = `${dir}/%(title)s.%(ext)s`
    const extraArgs = await readExtraArgs(core)
    const spawnArgs = [
      '--newline',
      '--continue',
      '-f',
      formatId,
      '-o',
      outputTemplate,
      ...extraArgs,
      '--',
      url,
    ]

    const jobId = crypto.randomUUID()
    const handle = core.shell.spawn(bin, spawnArgs)

    const job: ActiveJob = {
      url,
      formatId,
      outputTemplate,
      extraArgs,
      handle,
      outputPath: null,
      controllerExtId: DOWNLOAD_MANAGER_ID,
    }
    jobs.set(jobId, job)
    attachHandlers(jobId, job, handle)
    await saveJob(jobId, job)

    await core.extensions.invoke(DOWNLOAD_MANAGER_ID, 'registerExternal', {
      extensionId: EXT_ID,
      jobId,
      url,
      fileName: metadata?.title || 'video',
      filePath: null,
      totalBytes: null,
      thumbnail: metadata?.thumbnail ?? null,
    })

    core.logger.info(`Queued video download from ${new URL(url).host} -> ${dir}`)
    return { jobId }
  })

  core.ipc.handle(
    'pause',
    async (payload: unknown, context?: IpcInvokeContext): Promise<void> => {
      const { jobId } = payload as JobIdPayload
      const media = mediaJobs.get(jobId)
      if (media) {
        assertJobControl(media, EXT_ID, context)
        mediaJobs.pause(jobId)
        return
      }
      const job = jobs.get(jobId)
      if (!job) return
      assertJobControl(job, EXT_ID, context)
      job.paused = true
      job.handle?.kill('SIGTERM')
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'resume',
    async (payload: unknown, context?: IpcInvokeContext): Promise<void> => {
      const { jobId } = payload as JobIdPayload
      const media = mediaJobs.get(jobId)
      if (media) {
        assertJobControl(media, EXT_ID, context)
        mediaJobs.resume(jobId, await mediaDeps(false))
        return
      }
      const job = await findJob(jobId)
      if (!job) throw new Error(core.i18n.t('errors.resumeUnavailable'))
      // Only a paused job: resuming a running one would start a second yt-dlp.
      if (!job.paused) return
      assertJobControl(job, EXT_ID, context)
      const bin = (await resolveYtdlpBin(core)) ?? 'yt-dlp'
      const handle = core.shell.spawn(bin, [
        '--newline',
        '--continue',
        '-f',
        job.formatId,
        '-o',
        job.outputTemplate,
        ...job.extraArgs,
        '--',
        job.url,
      ])
      job.handle = handle
      job.paused = false
      attachHandlers(jobId, job, handle)
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'cancel',
    async (payload: unknown, context?: IpcInvokeContext): Promise<void> => {
      const { jobId } = payload as JobIdPayload
      const media = mediaJobs.get(jobId)
      if (media) {
        assertJobControl(media, EXT_ID, context)
        await mediaJobs.cancel(jobId)
        return
      }
      const job = await findJob(jobId)
      if (!job) return
      assertJobControl(job, EXT_ID, context)
      job.paused = true // its exit is not a failure either
      job.handle?.kill('SIGTERM')
      if (job.outputPath && (await core.fs.fileExists(job.outputPath))) {
        await core.fs.rm(job.outputPath)
      }
      jobs.delete(jobId)
      await saveJob(jobId, null)
    },
    { expose: 'public' }
  )
}
