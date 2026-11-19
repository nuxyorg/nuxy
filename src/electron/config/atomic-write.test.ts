import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import fsPromises from 'fs/promises'
import os from 'os'
import path from 'path'
import { writeFileAtomic } from './atomic-write.js'

describe('writeFileAtomic', () => {
  let dir: string

  beforeEach(async () => {
    dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'nuxy-atomic-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fsPromises.rm(dir, { recursive: true, force: true })
  })

  it('writes the content with the given mode', async () => {
    const file = path.join(dir, 'queue.json')
    await writeFileAtomic(file, '{"a":1}', 0o600)
    expect(await fsPromises.readFile(file, 'utf8')).toBe('{"a":1}')
    if (process.platform !== 'win32') {
      expect((await fsPromises.stat(file)).mode & 0o777).toBe(0o600)
    }
  })

  it('replaces an existing file and tightens its mode', async () => {
    const file = path.join(dir, 'queue.json')
    await fsPromises.writeFile(file, 'old old old old', { mode: 0o644 })
    await writeFileAtomic(file, 'new', 0o600)
    expect(await fsPromises.readFile(file, 'utf8')).toBe('new')
    if (process.platform !== 'win32') {
      expect((await fsPromises.stat(file)).mode & 0o777).toBe(0o600)
    }
  })

  it('leaves no temporary file behind', async () => {
    const file = path.join(dir, 'queue.json')
    await writeFileAtomic(file, 'x', 0o600)
    expect(fs.readdirSync(dir)).toEqual(['queue.json'])
  })

  it('never truncates the existing file: it is replaced by rename', async () => {
    const file = path.join(dir, 'queue.json')
    await fsPromises.writeFile(file, 'old')
    const writeFile = vi.spyOn(fsPromises, 'writeFile')
    const truncate = vi.spyOn(fsPromises, 'truncate')
    const rename = vi.spyOn(fsPromises, 'rename')
    await writeFileAtomic(file, 'new', 0o600)
    expect(writeFile).not.toHaveBeenCalledWith(file, expect.anything(), expect.anything())
    expect(truncate).not.toHaveBeenCalled()
    expect(rename).toHaveBeenCalledWith(expect.stringContaining(`${file}.`), file)
  })

  it('keeps the old content and cleans up when the write fails', async () => {
    const file = path.join(dir, 'queue.json')
    await fsPromises.writeFile(file, 'old')
    vi.spyOn(fsPromises, 'rename').mockRejectedValueOnce(new Error('EXDEV'))
    await expect(writeFileAtomic(file, 'new', 0o600)).rejects.toThrow('EXDEV')
    expect(await fsPromises.readFile(file, 'utf8')).toBe('old')
    expect(fs.readdirSync(dir)).toEqual(['queue.json'])
  })

  it('survives concurrent writes to the same file (last rename wins, file stays whole)', async () => {
    const file = path.join(dir, 'queue.json')
    await Promise.all(
      ['a'.repeat(5000), 'b'.repeat(5000)].map((d) => writeFileAtomic(file, d, 0o600))
    )
    const content = await fsPromises.readFile(file, 'utf8')
    expect(['a'.repeat(5000), 'b'.repeat(5000)]).toContain(content)
    expect(fs.readdirSync(dir)).toEqual(['queue.json'])
  })
})
