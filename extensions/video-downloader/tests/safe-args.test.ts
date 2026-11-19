import { describe, it, expect } from 'vitest'
import { checkExtraArgs } from '../utils/safe-args.ts'

describe('checkExtraArgs', () => {
  it('accepts no arguments', () => {
    expect(checkExtraArgs([])).toEqual({ ok: true })
  })

  it('accepts common network, retry and playlist options', () => {
    const args = [
      '-4',
      '--no-playlist',
      '--proxy',
      'socks5://127.0.0.1:9050',
      '--cookies-from-browser',
      'firefox',
      '-N',
      '4',
      '--limit-rate',
      '2M',
      '--retries',
      '10',
      '--add-header',
      'X-Test:1',
      '--extractor-args',
      'youtube:player_client=web',
      '--impersonate',
      'chrome',
    ]
    expect(checkExtraArgs(args)).toEqual({ ok: true })
  })

  it('accepts the --option=value form of an allowed option', () => {
    expect(checkExtraArgs(['--proxy=http://p:8080', '--retries=3'])).toEqual({ ok: true })
  })

  it('rejects options that run commands, load config or code, or choose where files go', () => {
    for (const bad of [
      ['--exec', 'sh -c id'],
      ['--exec-before-download', 'id'],
      ['--config-locations', '/tmp/evil.conf'],
      ['--netrc-cmd', 'id'],
      ['--plugin-dirs', '/tmp'],
      ['--batch-file', '/etc/passwd'],
      ['-a', '/etc/passwd'],
      ['--load-info-json', '/tmp/x.json'],
      ['-o', '/home/u/.bashrc'],
      ['--output', '/x'],
      ['-P', '/tmp'],
      ['--paths', '/tmp'],
      ['--cookies', '/home/u/.ssh/id_rsa'],
      ['--downloader', 'evil'],
      ['--external-downloader-args', 'x'],
      ['--postprocessor-args', 'x'],
      ['--ffmpeg-location', '/tmp/evil'],
      ['--print-to-file', 'x', '/tmp/x'],
      ['--update-to', 'nightly'],
      ['--exec=id'],
    ]) {
      expect(checkExtraArgs(bad)).toEqual({ ok: false, arg: bad[0].split('=')[0] })
    }
  })

  it('rejects options that break progress parsing', () => {
    for (const bad of ['-q', '--quiet', '--no-progress', '--progress-template', '--no-newline']) {
      expect(checkExtraArgs([bad])).toEqual({ ok: false, arg: bad })
    }
  })

  it('rejects unknown options (allowlist, not denylist)', () => {
    expect(checkExtraArgs(['--some-new-option'])).toEqual({
      ok: false,
      arg: '--some-new-option',
    })
  })

  it('rejects stray values and --, which yt-dlp would take as extra URLs', () => {
    expect(checkExtraArgs(['https://evil.example/x'])).toEqual({
      ok: false,
      arg: 'https://evil.example/x',
    })
    expect(checkExtraArgs(['--', 'file:///etc/passwd'])).toEqual({ ok: false, arg: '--' })
  })

  it('rejects an option that needs a value but has none', () => {
    expect(checkExtraArgs(['--proxy'])).toEqual({ ok: false, arg: '--proxy' })
  })

  it('rejects a value that looks like an option (no option hiding behind another)', () => {
    expect(checkExtraArgs(['--proxy', '--exec'])).toEqual({ ok: false, arg: '--proxy' })
  })

  it('does not let a flag smuggle a value with =', () => {
    expect(checkExtraArgs(['--no-playlist=x'])).toEqual({ ok: false, arg: '--no-playlist' })
  })
})
