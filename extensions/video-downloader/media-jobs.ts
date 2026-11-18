// cspell:words muxes muxing matroska
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { SpawnHandle } from '@nuxyorg/core'
import {
  buildConfigFile,
  buildCookiesFile,
  buildMediaSteps,
  outputBaseName,
  outputContainer,
  partKind,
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

/** A file of a job shown in Download Manager as a linked part (see `trackFile`). */
interface JobPart {
  jobId: string
  path: string
  label: string
  bytes: number
  total: number | null
  done: boolean
  registered: boolean
}

interface MediaJob {
  id: string
  req: MediaRequest
  steps: MediaStep[]
  stepIndex: number
  handle: SpawnHandle | null
  secrets: SecretFiles
  /** Merge inputs of a separate-audio job, by role. */
  parts: { video?: string; audio?: string; main?: string }
  /** Downloaded page subtitle per `subtitleUrls` index (null = failed). */
  subtitleFiles: Array<string | null>
  outputPath: string | null
  /** Every file the job downloads; shown as parts once there is more than one. */
  files: JobPart[]
  /** Non-subtitle files seen so far (video first, then audio). */
  formatFiles: number
  current: JobPart | null
  /** Download Manager calls, kept in order. */
  dmQueue: Promise<unknown>
  state: 'running' | 'paused' | 'cancelled' | 'finished'
  controllerExtId: string
}

export interface MediaJobDeps {
  ytdlp: string
  ffmpeg: string | null
  dir: string
  extraArgs: string[]
}

const EMBED_RE = /^\[(?:EmbedSubtitle|FixupM3u8|Metadata)]/
const SUBTITLE_WRITE_RE = /\[info] Writing video subtitles to:\s+(.+)/

const fileNameOf = (path: string) => path.split('/').pop() ?? path

/**
 * Runs `downloadMedia` jobs: yt-dlp steps, an optional ffmpeg merge and page
 * subtitle mux. Download Manager shows one output item; while a job has more
 * than one file, each file is a linked part that is removed once merged.
 */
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
      req,
      steps,
      stepIndex: 0,
      handle: null,
      secrets,
      parts: {},
      subtitleFiles: [],
      outputPath: null,
      files: [],
      formatFiles: 0,
      current: null,
      dmQueue: Promise.resolve(),
      state: 'running',
      controllerExtId: DOWNLOAD_MANAGER_ID,
    }
    this.jobs.set(job.id, job)

    // The extension is known once yt-dlp merges (or we do); a single file keeps its own.
    const merges = !audioOnly && (!!req.audioUrl || (req.formatId?.includes('+') ?? false))
    try {
      await this.core.extensions.invoke(DOWNLOAD_MANAGER_ID, 'registerExternal', {
        extensionId: EXT_ID,
        jobId: job.id,
        url: req.url,
        fileName: merges ? `${base}.${outputContainer(req)}` : base,
        filePath: null,
        totalBytes: null,
        thumbnail: req.thumbnail ?? null,
        groupId: job.id,
        role: 'output',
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
    this.removeParts(job)
    await this.removeFiles([
      job.parts.video,
      job.parts.audio,
      job.parts.main,
      job.outputPath,
      ...job.files.map((f) => f.path),
    ])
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

  /** Queues a Download Manager call after the earlier ones of the job (fire and forget). */
  private dm(job: MediaJob, channel: string, fields: Record<string, unknown>): void {
    job.dmQueue = job.dmQueue
      .then(() =>
        this.core.extensions.invoke(DOWNLOAD_MANAGER_ID, channel, {
          extensionId: EXT_ID,
          ...fields,
        })
      )
      .catch(() => {})
  }

  private update(job: MediaJob, fields: Record<string, unknown>): void {
    this.dm(job, 'updateExternal', { jobId: job.id, ...fields })
  }

  // ── Linked parts ────────────────────────────────────────────────────────────

  private partLabel(job: MediaJob, path: string, step: MediaStep | undefined): string {
    const t = this.core.i18n.t
    const named = (kind: string, name?: string) =>
      name ? `${t(`parts.${kind}`)} · ${name}` : t(`parts.${kind}`)
    const labels = job.req.partLabels ?? {}
    if (step?.kind === 'download' && step.role === 'subtitle') {
      const sub = job.req.subtitleUrls?.[step.index]
      return named('subtitle', sub?.name ?? sub?.lang ?? `#${step.index + 1}`)
    }
    if (step?.kind === 'download' && (step.role === 'video' || step.role === 'audio')) {
      return named(step.role)
    }
    const { kind, key } = partKind(path, job.req, job.formatFiles)
    if (kind === 'subtitle') return named(kind, labels[key] ?? key)
    // Only format ids (`.f<id>.`) say which stream it is; a bare extension does not.
    const hasId = /\.f[^./]+\.[^./]+$/.test(fileNameOf(path))
    return named(kind, hasId ? (labels[key] ?? key) : undefined)
  }

  private registerPart(job: MediaJob, part: JobPart): void {
    part.registered = true
    this.dm(job, 'registerExternal', {
      jobId: part.jobId,
      url: job.req.url,
      fileName: fileNameOf(part.path),
      filePath: part.path,
      totalBytes: part.total,
      groupId: job.id,
      role: 'part',
      label: part.label,
    })
    if (part.done) this.dm(job, 'updateExternal', { jobId: part.jobId, status: 'completed' })
  }

  private finishPart(job: MediaJob, part: JobPart | null): void {
    if (!part || part.done) return
    part.done = true
    if (part.total !== null) part.bytes = part.total
    if (part.registered) {
      this.dm(job, 'updateExternal', {
        jobId: part.jobId,
        status: 'completed',
        speedBps: 0,
        bytesDownloaded: part.bytes,
      })
    }
  }

  /** A file the current step writes: new ones become parts once the job has two. */
  private trackFile(job: MediaJob, path: string, step: MediaStep): void {
    const known = job.files.find((f) => f.path === path)
    if (known) {
      job.current = known
      return
    }
    this.finishPart(job, job.current)
    const isSubtitle =
      (step.kind === 'download' && step.role === 'subtitle') ||
      partKind(path, job.req, job.formatFiles).kind === 'subtitle'
    const part: JobPart = {
      jobId: `${job.id}:p${job.files.length + 1}`,
      path,
      label: this.partLabel(job, path, step),
      bytes: 0,
      total: null,
      done: false,
      registered: false,
    }
    if (!isSubtitle) job.formatFiles += 1
    job.files.push(part)
    job.current = part
    if (job.files.length === 2) job.files.forEach((f) => this.registerPart(job, f))
    else if (job.files.length > 2) this.registerPart(job, part)
  }

  /** Removes the job's parts from Download Manager (merged, failed or cancelled). */
  private removeParts(job: MediaJob): void {
    for (const part of job.files) {
      if (part.registered) this.dm(job, 'removeExternal', { jobId: part.jobId })
      part.registered = false
    }
  }

  private progress(job: MediaJob, pct: number, total: number | null, speed: number): void {
    const part = job.current
    if (part) {
      if (total !== null) part.total = total
      if (part.total !== null) part.bytes = Math.round((pct / 100) * part.total)
      if (part.registered) {
        this.dm(job, 'updateExternal', {
          jobId: part.jobId,
          status: 'downloading',
          bytesDownloaded: part.bytes,
          totalBytes: part.total,
          speedBps: speed,
        })
      }
    }
    // The output adds the parts up, so it never restarts at 0 for the next part.
    const bytes = job.files.reduce((sum, f) => sum + (f.done ? (f.total ?? f.bytes) : f.bytes), 0)
    const totals = job.files.reduce((sum, f) => sum + (f.total ?? (f.done ? f.bytes : 0)), 0)
    this.update(job, {
      status: 'downloading',
      bytesDownloaded: part ? bytes : 0,
      totalBytes: totals > 0 ? totals : null,
      speedBps: speed,
      filePath: job.outputPath,
    })
  }

  private async finish(job: MediaJob, ok: boolean, error?: string): Promise<void> {
    job.state = 'finished'
    this.jobs.delete(job.id)
    await job.secrets.cleanup()
    // Merged (or gone): their files no longer exist, so the parts leave the list.
    this.removeParts(job)
    this.update(job, {
      status: ok ? 'completed' : 'failed',
      speedBps: 0,
      phase: null,
      filePath: job.outputPath,
      ...(ok ? {} : { error }),
    })
    if (!ok) this.core.logger.warn(`Media download failed: ${error}`)
  }

  private next(job: MediaJob, deps: MediaJobDeps): void {
    job.stepIndex += 1
    this.runStep(job, deps)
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
    if (step.kind === 'mux-subs') {
      this.runMuxSubs(job, step.subtitles, deps)
      return
    }

    const handle = this.core.shell.spawn(deps.ytdlp, step.args)
    job.handle = handle
    let stepFile: string | null = null
    handle.onData((chunk) => {
      for (const line of chunk.split('\n')) {
        const merged = MERGED_RE.exec(line)?.[1]
        if (merged || EMBED_RE.test(line)) {
          this.finishPart(job, job.current)
          if (merged) job.outputPath = merged.trim()
          this.update(job, { phase: 'merging', speedBps: 0, filePath: job.outputPath })
          continue
        }
        const already = ALREADY_DOWNLOADED_RE.exec(line)?.[1]
        const path = (
          DESTINATION_RE.exec(line)?.[1] ??
          SUBTITLE_WRITE_RE.exec(line)?.[1] ??
          already
        )?.trim()
        if (path) {
          this.trackFile(job, path, step)
          stepFile = path
          if (already) this.finishPart(job, job.current)
          if (step.role === 'video' || step.role === 'audio') job.parts[step.role] = path
          if (step.role === 'main' && partKind(path, job.req, 0).kind !== 'subtitle') {
            job.parts.main = path
            job.outputPath = path
          }
          continue
        }
        const m = PROGRESS_RE.exec(line)
        if (!m) continue
        const total = m[2] ? unitToBytes(parseFloat(m[2]), m[3]) : null
        this.progress(job, parseFloat(m[1]), total, m[4] ? unitToBytes(parseFloat(m[4]), m[5]) : 0)
      }
    })
    handle.onClose((code) => {
      if (job.handle !== handle || job.state !== 'running') return
      job.handle = null
      if (step.role === 'subtitle') {
        // A page subtitle that fails is left out; the video is still worth having.
        if (code === 0 && stepFile) {
          this.finishPart(job, job.current)
          job.subtitleFiles[step.index] = stepFile
        } else {
          this.core.logger.warn(`Page subtitle ${step.index + 1} failed (code ${code}); skipped`)
          job.subtitleFiles[step.index] = null
          const failed = job.files.find((f) => f.path === stepFile)
          if (failed?.registered) this.dm(job, 'removeExternal', { jobId: failed.jobId })
          if (failed) job.files = job.files.filter((f) => f !== failed)
          void this.removeFiles([stepFile])
        }
        job.current = null
        this.next(job, deps)
        return
      }
      if (code !== 0) {
        void this.removeFiles([job.parts.video, job.parts.audio]).then(() =>
          this.finish(job, false, `yt-dlp exited with code ${code}`)
        )
        return
      }
      this.finishPart(job, job.current)
      job.current = null
      this.next(job, deps)
    })
  }

  private runMerge(job: MediaJob, output: string, deps: MediaJobDeps): void {
    const { video, audio } = job.parts
    if (!deps.ffmpeg || !video || !audio) {
      void this.finish(job, false, 'merge inputs missing')
      return
    }
    job.outputPath = output
    this.update(job, { status: 'downloading', phase: 'merging', speedBps: 0, filePath: output })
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
          this.next(job, deps)
        } else {
          await this.finish(job, false, `ffmpeg exited with code ${code}`)
        }
      })()
    })
  }

  /**
   * Muxes the downloaded page subtitles into the output: video and audio of
   * the output, then the page subtitles (so their metadata indexes are known),
   * then subtitles yt-dlp already embedded. Written next to it, then renamed.
   */
  private runMuxSubs(
    job: MediaJob,
    meta: Array<{ lang?: string; name?: string }>,
    deps: MediaJobDeps
  ): void {
    const output = job.outputPath
    const subs = job.subtitleFiles
      .map((path, i) => (path ? { path, ...meta[i] } : null))
      .filter((s): s is { path: string; lang?: string; name?: string } => s !== null)
    if (!output || subs.length === 0) {
      this.next(job, deps)
      return
    }
    if (!deps.ffmpeg) {
      void this.finish(job, false, 'ffmpeg is needed for page subtitles')
      return
    }
    const tmp = `${output}.muxing`
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      output,
      ...subs.flatMap((s) => ['-i', s.path]),
      '-map',
      '0:v',
      '-map',
      '0:a?',
      ...subs.flatMap((_, i) => ['-map', `${i + 1}:0`]),
      '-map',
      '0:s?',
      '-c',
      'copy',
      ...subs.flatMap((s, i) => [
        ...(s.lang ? [`-metadata:s:s:${i}`, `language=${s.lang}`] : []),
        ...(s.name ? [`-metadata:s:s:${i}`, `title=${s.name}`] : []),
      ]),
      '-f',
      'matroska',
      tmp,
    ]
    this.update(job, { status: 'downloading', phase: 'merging', speedBps: 0, filePath: output })
    const handle = this.core.shell.spawn(deps.ffmpeg, args)
    job.handle = handle
    handle.onClose((code) => {
      if (job.handle !== handle || job.state !== 'running') return
      job.handle = null
      void (async () => {
        if (code === 0) {
          await this.core.fs.rename(tmp, output)
          await this.removeFiles(subs.map((s) => s.path))
          this.next(job, deps)
        } else {
          await this.removeFiles([tmp])
          await this.finish(job, false, `ffmpeg exited with code ${code}`)
        }
      })()
    })
  }
}
