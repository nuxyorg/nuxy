import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { SpawnHandle } from '@nuxyorg/core'
import {
  buildConfigFile,
  buildCookiesFile,
  buildMediaSteps,
  outputBaseName,
  sanitizeBaseName,
  wantsAudioOnly,
  type MediaRequest,
  type MediaStep,
} from './utils/media-plan.ts'
import { pickFreeBase } from './utils/unique-name.ts'

const EXT_ID = 'com.nuxy.video-downloader'
const DOWNLOAD_MANAGER_ID = 'com.nuxy.download-manager'
const SECRET_MODE = 0o600

const PROGRESS_RE =
  /\[download]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+)(Ki|Mi|Gi)B)?(?:\s+at\s+([\d.]+)(Ki|Mi|Gi)B\/s)?/
const DESTINATION_RE = /\[download] Destination:\s+(.+)/
const ALREADY_DOWNLOADED_RE = /\[download]\s+(.+?)\s+has already been downloaded/
const MERGED_RE = /\[(?:Merger|ffmpeg)] Merging formats into\s+"(.+?)"/

function unitToBytes(value: number, unit: string): number {
  const multiplier = unit === 'Gi' ? 1024 ** 3 : unit === 'Mi' ? 1024 ** 2 : 1024
  return value * multiplier
}

/** Temp dir (0700) holding the secret files of one yt-dlp run; removed by `cleanup`. */
export interface SecretFiles {
  configPath: string
  cookiesPath: string | null
  cleanup: () => Promise<void>
}

/**
 * Writes the request context (headers, referer, user agent, cookies) into
 * `0600` files in a fresh `0700` temp dir, so yt-dlp gets it through
 * `--config-locations` / `--cookies` and never through argv.
 */
export async function writeSecretFiles(
  core: CoreContext,
  req: Pick<
    MediaRequest,
    'referer' | 'origin' | 'userAgent' | 'headers' | 'cookies' | 'cookieDomain'
  >
): Promise<SecretFiles> {
  const dir = await core.fs.mkdtemp('nuxy-vd-')
  const files: string[] = []
  const cleanup = async () => {
    for (const file of files) await core.fs.rm(file).catch(() => {})
    await core.fs.rmdir(dir).catch(() => {})
  }
  try {
    const configPath = `${dir}/yt-dlp.conf`
    await core.fs.writeFile(configPath, buildConfigFile(req), { mode: SECRET_MODE })
    files.push(configPath)
    let cookiesPath: string | null = null
    if (req.cookies && req.cookieDomain) {
      cookiesPath = `${dir}/cookies.txt`
      await core.fs.writeFile(cookiesPath, buildCookiesFile(req.cookies, req.cookieDomain), {
        mode: SECRET_MODE,
      })
      files.push(cookiesPath)
    }
    return { configPath, cookiesPath, cleanup }
  } catch (err) {
    await cleanup()
    throw err
  }
}

/** Base name for a request without `fileName`: the last URL path segment, minus its extension. */
function nameFromUrl(url: string): string {
  const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''
  return decodeURIComponent(last).replace(/\.[^.]+$/, '') || 'video'
}

interface MediaJob {
  id: string
  steps: MediaStep[]
  stepIndex: number
  handle: SpawnHandle | null
  secrets: SecretFiles
  /** Part files of a separate-audio job, by role. */
  parts: { video?: string; audio?: string; main?: string }
  outputPath: string | null
  /** Bytes of finished download steps; the current step adds to it. */
  doneBytes: number
  currentTotal: number | null
  state: 'running' | 'paused' | 'cancelled' | 'finished'
  controllerExtId: string
}

export interface MediaJobDeps {
  ytdlp: string
  ffmpeg: string | null
  dir: string
  extraArgs: string[]
}

/** Runs `downloadMedia` jobs: one or more yt-dlp steps, an optional ffmpeg merge. */
export class MediaJobs {
  private readonly jobs = new Map<string, MediaJob>()

  constructor(private readonly core: CoreContext) {}

  get(jobId: string): MediaJob | undefined {
    return this.jobs.get(jobId)
  }

  async start(req: MediaRequest, deps: MediaJobDeps): Promise<{ jobId: string }> {
    const audioOnly = wantsAudioOnly(req)
    const existing = (await this.core.fs.readDir(deps.dir).catch(() => [])).map((e) => e.name)
    const base = pickFreeBase(
      outputBaseName(sanitizeBaseName(req.fileName ?? nameFromUrl(req.url)), audioOnly),
      existing
    )
    const secrets = await writeSecretFiles(this.core, req)
    const steps = buildMediaSteps(req, {
      dir: deps.dir,
      base,
      configPath: secrets.configPath,
      cookiesPath: secrets.cookiesPath,
      extraArgs: deps.extraArgs,
    })

    const job: MediaJob = {
      id: crypto.randomUUID(),
      steps,
      stepIndex: 0,
      handle: null,
      secrets,
      parts: {},
      outputPath: null,
      doneBytes: 0,
      currentTotal: null,
      state: 'running',
      controllerExtId: DOWNLOAD_MANAGER_ID,
    }
    this.jobs.set(job.id, job)

    try {
      await this.core.extensions.invoke(DOWNLOAD_MANAGER_ID, 'registerExternal', {
        extensionId: EXT_ID,
        jobId: job.id,
        url: req.url,
        fileName: req.audioUrl ? `${base}.mp4` : base,
        filePath: null,
        totalBytes: null,
        thumbnail: null,
      })
    } catch (err) {
      // Nothing started yet: drop the job and its secret files.
      this.jobs.delete(job.id)
      await secrets.cleanup()
      throw err
    }
    this.core.logger.info(
      `Queued media download from ${new URL(req.url).host} (${steps.length} step(s))`
    )
    this.runStep(job, deps)
    return { jobId: job.id }
  }

  pause(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job || job.state !== 'running') return
    job.state = 'paused'
    job.handle?.kill('SIGTERM')
  }

  resume(jobId: string, deps: MediaJobDeps): void {
    const job = this.jobs.get(jobId)
    if (!job || job.state !== 'paused') return
    job.state = 'running'
    this.runStep(job, deps)
  }

  async cancel(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId)
    if (!job) return
    job.state = 'cancelled'
    job.handle?.kill('SIGTERM')
    this.jobs.delete(jobId)
    await this.removeFiles([job.parts.video, job.parts.audio, job.parts.main, job.outputPath])
    await job.secrets.cleanup()
  }

  private async removeFiles(paths: Array<string | null | undefined>): Promise<void> {
    for (const p of new Set(paths)) {
      if (!p) continue
      for (const file of [p, `${p}.part`]) {
        if (await this.core.fs.fileExists(file).catch(() => false)) {
          await this.core.fs.rm(file).catch(() => {})
        }
      }
    }
  }

  private update(job: MediaJob, fields: Record<string, unknown>): void {
    void this.core.extensions.invoke(DOWNLOAD_MANAGER_ID, 'updateExternal', {
      extensionId: EXT_ID,
      jobId: job.id,
      ...fields,
    })
  }

  private async finish(job: MediaJob, ok: boolean, error?: string): Promise<void> {
    job.state = 'finished'
    this.jobs.delete(job.id)
    await job.secrets.cleanup()
    this.update(job, {
      status: ok ? 'completed' : 'failed',
      speedBps: 0,
      filePath: job.outputPath,
      ...(ok ? {} : { error }),
    })
    if (!ok) this.core.logger.warn(`Media download failed: ${error}`)
  }

  private runStep(job: MediaJob, deps: MediaJobDeps): void {
    const step = job.steps[job.stepIndex]
    if (!step) {
      void this.finish(job, true)
      return
    }
    if (step.kind === 'merge') {
      this.runMerge(job, step.output, deps)
      return
    }

    const handle = this.core.shell.spawn(deps.ytdlp, step.args)
    job.handle = handle
    job.currentTotal = null
    handle.onData((chunk) => {
      for (const line of chunk.split('\n')) {
        const path =
          DESTINATION_RE.exec(line)?.[1] ??
          ALREADY_DOWNLOADED_RE.exec(line)?.[1] ??
          MERGED_RE.exec(line)?.[1]
        if (path) {
          job.parts[step.role] = path.trim()
          if (step.role === 'main') job.outputPath = path.trim()
        }
        const m = PROGRESS_RE.exec(line)
        if (!m) continue
        const total = m[2] ? unitToBytes(parseFloat(m[2]), m[3]) : null
        if (total !== null) job.currentTotal = total
        const current = total !== null ? Math.round((parseFloat(m[1]) / 100) * total) : 0
        const plannedTotal = job.currentTotal !== null ? job.doneBytes + job.currentTotal : null
        this.update(job, {
          status: 'downloading',
          bytesDownloaded: job.doneBytes + current,
          totalBytes: plannedTotal,
          speedBps: m[4] ? unitToBytes(parseFloat(m[4]), m[5]) : 0,
          filePath: job.outputPath,
        })
      }
    })
    handle.onClose((code) => {
      if (job.handle !== handle || job.state !== 'running') return
      job.handle = null
      if (code !== 0) {
        void this.removeFiles([job.parts.video, job.parts.audio]).then(() =>
          this.finish(job, false, `yt-dlp exited with code ${code}`)
        )
        return
      }
      job.doneBytes += job.currentTotal ?? 0
      job.stepIndex += 1
      this.runStep(job, deps)
    })
  }

  private runMerge(job: MediaJob, output: string, deps: MediaJobDeps): void {
    const { video, audio } = job.parts
    if (!deps.ffmpeg || !video || !audio) {
      void this.finish(job, false, 'merge inputs missing')
      return
    }
    job.outputPath = output
    this.update(job, { status: 'downloading', speedBps: 0, filePath: output })
    // Only local part files the job itself produced are given to ffmpeg.
    const handle = this.core.shell.spawn(deps.ffmpeg, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      video,
      '-i',
      audio,
      '-c',
      'copy',
      output,
    ])
    job.handle = handle
    handle.onClose((code) => {
      if (job.handle !== handle || job.state !== 'running') return
      job.handle = null
      void (async () => {
        if (code === 0) {
          await this.removeFiles([video, audio])
          await this.finish(job, true)
        } else {
          await this.finish(job, false, `ffmpeg exited with code ${code}`)
        }
      })()
    })
  }
}
