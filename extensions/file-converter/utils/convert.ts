import type { MediaFamily } from './formats.ts'

export interface ConvertPlan {
  /** Program to spawn (`magick`, `convert`, `ffmpeg`, `pdftoppm`, `zip`). */
  program: string
  args: string[]
  /**
   * Path the converter writes. For pdftoppm this is the prefix + ext
   * (`out.png`); the caller must pass the prefix without the extension in args.
   */
  outputPath: string
}

/** `zip -j -q out.zip -- a b c` (junk paths, quiet). */
export function buildZipArgs(inputPaths: string[], outputPath: string): string[] {
  return ['-j', '-q', outputPath, '--', ...inputPaths]
}

/** ImageMagick: `magick input output` (or legacy `convert`). */
export function buildMagickArgs(inputPath: string, outputPath: string): string[] {
  return [inputPath, outputPath]
}

/**
 * ImageMagick multi-page: `magick a.png b.png out.pdf` (or animated GIF / TIFF).
 * Delay is used for animated GIF (~50 = 500 ms per frame).
 */
export function buildMagickCombineArgs(
  inputPaths: string[],
  outputPath: string,
  targetExt: string
): string[] {
  if (targetExt === 'gif') {
    return [...inputPaths, '-delay', '50', '-loop', '0', outputPath]
  }
  return [...inputPaths, outputPath]
}

/** ffmpeg remux/transcode into `outputPath`. */
export function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  family: Extract<MediaFamily, 'image' | 'audio' | 'video'>,
  targetExt: string
): string[] {
  const base = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath]

  if (family === 'video' && targetExt === 'gif') {
    return [...base, '-vf', 'fps=10,scale=480:-1:flags=lanczos', '-t', '8', outputPath]
  }

  if (family === 'audio') {
    if (targetExt === 'mp3') return [...base, '-codec:a', 'libmp3lame', '-q:a', '2', outputPath]
    if (targetExt === 'aac' || targetExt === 'm4a') {
      return [...base, '-codec:a', 'aac', '-b:a', '192k', outputPath]
    }
    if (targetExt === 'ogg') return [...base, '-codec:a', 'libvorbis', '-q:a', '5', outputPath]
    if (targetExt === 'wav') return [...base, '-codec:a', 'pcm_s16le', outputPath]
    if (targetExt === 'flac') return [...base, '-codec:a', 'flac', outputPath]
  }

  if (family === 'video') {
    if (targetExt === 'mp4') {
      return [
        ...base,
        '-codec:v',
        'libx264',
        '-codec:a',
        'aac',
        '-movflags',
        '+faststart',
        outputPath,
      ]
    }
    if (targetExt === 'webm') {
      return [...base, '-codec:v', 'libvpx-vp9', '-codec:a', 'libopus', outputPath]
    }
    if (targetExt === 'mkv') return [...base, '-codec', 'copy', outputPath]
  }

  // Image via ffmpeg (fallback when magick is missing)
  if (family === 'image') {
    return [...base, outputPath]
  }

  return [...base, outputPath]
}

/**
 * pdftoppm writes `<prefix>.png` (or `.jpg`). Returns args plus the final file path.
 * Page 1 only for MVP.
 */
export function buildPdftoppmPlan(
  inputPath: string,
  outputPrefix: string,
  targetExt: 'png' | 'jpg'
): ConvertPlan {
  const fmt = targetExt === 'jpg' ? 'jpeg' : 'png'
  const args = [
    `-${fmt === 'jpeg' ? 'jpeg' : 'png'}`,
    '-singlefile',
    '-f',
    '1',
    '-l',
    '1',
    '-r',
    '150',
    inputPath,
    outputPrefix,
  ]
  return {
    program: 'pdftoppm',
    args,
    outputPath: `${outputPrefix}.${targetExt === 'jpg' ? 'jpg' : 'png'}`,
  }
}

export function buildConvertPlan(
  inputPath: string,
  outputPath: string,
  family: MediaFamily,
  targetExt: string,
  binary: 'magick' | 'ffmpeg' | 'pdftoppm' | 'zip',
  programName?: string,
  inputPaths?: string[]
): ConvertPlan {
  if (binary === 'zip') {
    const files = inputPaths && inputPaths.length > 0 ? inputPaths : [inputPath]
    return {
      program: programName ?? 'zip',
      args: buildZipArgs(files, outputPath),
      outputPath,
    }
  }

  if (binary === 'magick') {
    const many = inputPaths && inputPaths.length >= 2 ? inputPaths : null
    return {
      program: programName ?? 'magick',
      args: many
        ? buildMagickCombineArgs(many, outputPath, targetExt)
        : buildMagickArgs(inputPath, outputPath),
      outputPath,
    }
  }

  if (binary === 'pdftoppm') {
    const ext = targetExt === 'jpg' || targetExt === 'jpeg' ? 'jpg' : 'png'
    // outputPath is the desired final file; derive prefix by stripping extension
    const prefix = outputPath.replace(/\.(png|jpe?g)$/i, '')
    return buildPdftoppmPlan(inputPath, prefix, ext)
  }

  const avFamily = family === 'audio' || family === 'video' || family === 'image' ? family : 'video'
  return {
    program: programName ?? 'ffmpeg',
    args: buildFfmpegArgs(inputPath, outputPath, avFamily, targetExt),
    outputPath,
  }
}
