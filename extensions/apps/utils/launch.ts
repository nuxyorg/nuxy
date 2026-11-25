/** Launch a desktop app: gtk-launch by id, then gio launch by path. */
export async function launchDesktopApp(
  exec: (cmd: string, args: string[]) => Promise<{ stdout: string; stderr?: string; code: number }>,
  opts: { id: string; desktopPath: string }
): Promise<void> {
  const gtk = await exec('gtk-launch', [opts.id]).catch(() => ({
    stdout: '',
    stderr: 'gtk-launch failed',
    code: 1,
  }))
  if (gtk.code === 0) return

  const gio = await exec('gio', ['launch', opts.desktopPath])
  if (gio.code !== 0) {
    throw new Error(gio.stderr?.trim() || `gio launch exited with code ${gio.code}`)
  }
}
