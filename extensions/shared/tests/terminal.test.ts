import { describe, it, expect, vi } from 'vitest'
import {
  AUTO_TERMINALS,
  buildTerminalCommand,
  NUXY_LOGO,
  openInTerminal,
  sanitizeTerminalTitle,
  TERMINAL_DETECT_SCRIPT,
  terminalScript,
  type TerminalHost,
} from '../terminal.ts'

describe('buildTerminalCommand', () => {
  const argv = ['sh', '-c', 'echo hi']

  it('uses -e for common terminals', () => {
    expect(buildTerminalCommand('alacritty', argv)).toEqual({
      cmd: 'alacritty',
      args: ['-e', 'sh', '-c', 'echo hi'],
    })
    expect(buildTerminalCommand('ghostty', argv).args[0]).toBe('-e')
  })

  it('uses -- for gnome-terminal and ptyxis', () => {
    expect(buildTerminalCommand('gnome-terminal', argv).args).toEqual(['--', 'sh', '-c', 'echo hi'])
    expect(buildTerminalCommand('ptyxis', argv).args[0]).toBe('--')
  })

  it('passes the command positionally for kitty, foot and xdg-terminal-exec', () => {
    expect(buildTerminalCommand('kitty', argv).args).toEqual(argv)
    expect(buildTerminalCommand('foot', argv).args).toEqual(argv)
    expect(buildTerminalCommand('xdg-terminal-exec', argv).args).toEqual(argv)
  })

  it('uses "start --" for wezterm', () => {
    expect(buildTerminalCommand('wezterm', argv).args).toEqual(['start', '--', ...argv])
  })

  it('resolves terminals given as absolute paths by basename', () => {
    expect(buildTerminalCommand('/usr/bin/kitty', argv)).toEqual({
      cmd: '/usr/bin/kitty',
      args: argv,
    })
  })
})

describe('TERMINAL_DETECT_SCRIPT', () => {
  it('prefers $TERMINAL, then the auto list in order', () => {
    expect(TERMINAL_DETECT_SCRIPT).toContain('"$TERMINAL"')
    expect(TERMINAL_DETECT_SCRIPT.indexOf('xdg-terminal-exec')).toBeLessThan(
      TERMINAL_DETECT_SCRIPT.indexOf('alacritty')
    )
    for (const t of AUTO_TERMINALS) expect(TERMINAL_DETECT_SCRIPT).toContain(t)
  })
})

describe('terminalScript', () => {
  it('takes the title as $1 and the prompt as $2', () => {
    expect(terminalScript('flatpak update')).toMatch(/^title=\$1; prompt=\$2; shift 2; /)
  })

  it('prints the Nuxy logo and the title before running the command (before any sudo prompt)', () => {
    const script = terminalScript('sudo pacman -Syu')
    const logo = script.indexOf(NUXY_LOGO)
    const title = script.lastIndexOf('"$title"')
    const command = script.indexOf('sudo pacman -Syu')
    expect(logo).toBeGreaterThan(0)
    expect(title).toBeGreaterThan(logo)
    expect(command).toBeGreaterThan(title)
  })

  it('sets the terminal window title', () => {
    expect(terminalScript('true')).toContain('printf \'\\033]0;Nuxy: %s\\007\' "$title"')
  })

  it('passes targets positionally after --, never interpolated', () => {
    expect(terminalScript('sudo pacman -Rs', { targets: true })).toContain(
      'sudo pacman -Rs -- "$@"'
    )
    expect(terminalScript('flatpak update')).not.toContain('"$@"')
  })

  it('waits for Enter and keeps the command exit status', () => {
    const script = terminalScript('true')
    expect(script).toContain('status=$?')
    expect(script).toContain('printf \'%s\' "$prompt"; read -r _; exit $status')
  })

  it('the logo has no characters that break a single-quoted shell string', () => {
    expect(NUXY_LOGO).not.toMatch(/['\\%]/)
  })
})

describe('sanitizeTerminalTitle', () => {
  it('strips control characters (escape sequences from .desktop Name=)', () => {
    expect(sanitizeTerminalTitle('Evil\u001b]0;pwned\u0007 App\n')).toBe('Evil]0;pwned App')
  })
})

describe('openInTerminal', () => {
  function host(terminalSetting: string | null, detected = 'kitty\n'): TerminalHost {
    return {
      settings: { read: vi.fn(async () => terminalSetting) as TerminalHost['settings']['read'] },
      shell: {
        exec: vi.fn(async () => ({ stdout: detected, stderr: '', code: detected ? 0 : 1 })),
        spawn: vi.fn(() => ({ onClose: vi.fn(), onData: vi.fn() })) as never,
      },
      logger: { warn: vi.fn() },
    }
  }

  it('spawns the configured terminal with title, prompt and targets as positional args', async () => {
    const h = host('alacritty')
    await openInTerminal(h, {
      script: 'SCRIPT',
      title: 'Removing mpv',
      prompt: 'Press Enter',
      targets: ['mpv'],
      noTerminalMessage: 'none',
      logTag: 'test',
    })
    expect(h.shell.exec).not.toHaveBeenCalled()
    expect(h.shell.spawn).toHaveBeenCalledWith('alacritty', [
      '-e',
      'sh',
      '-c',
      'SCRIPT',
      'sh',
      'Removing mpv',
      'Press Enter',
      'mpv',
    ])
  })

  it('auto-detects the terminal and sanitizes the title', async () => {
    const h = host('auto')
    await openInTerminal(h, {
      script: 'S',
      title: 'a\u001bb',
      prompt: 'p',
      noTerminalMessage: 'none',
      logTag: 'test',
    })
    expect(h.shell.spawn).toHaveBeenCalledWith('kitty', ['sh', '-c', 'S', 'sh', 'ab', 'p'])
  })

  it('throws the given message when no terminal is found', async () => {
    const h = host(null, '')
    await expect(
      openInTerminal(h, {
        script: 'S',
        title: 't',
        prompt: 'p',
        noTerminalMessage: 'No terminal',
        logTag: 'test',
      })
    ).rejects.toThrow('No terminal')
  })
})
