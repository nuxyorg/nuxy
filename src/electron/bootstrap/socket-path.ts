import fs from 'fs'
import path from 'path'

const SOCKET_NAME = 'nuxy.sock'

/**
 * Control socket location: `NUXY_SOCKET_PATH`, else `$XDG_RUNTIME_DIR/nuxy.sock`
 * (a per-user, 0700 directory on systemd systems), else `<tmpdir>/nuxy.sock`.
 * `/tmp` is shared by every user, so another user could create the path first
 * and keep Nuxy from binding it. `nuxy.sh`, `install.sh`,
 * `scripts/nuxy-torrent-open.mjs` and the GNOME island extension resolve the
 * path the same way.
 */
export function resolveSocketPath(env: NodeJS.ProcessEnv, tmpdir: string): string {
  if (env.NUXY_SOCKET_PATH) return env.NUXY_SOCKET_PATH
  const runtimeDir = env.XDG_RUNTIME_DIR
  if (runtimeDir && path.isAbsolute(runtimeDir)) return path.join(runtimeDir, SOCKET_NAME)
  return path.join(tmpdir, SOCKET_NAME)
}

/**
 * Owner-only access (0600): on Linux, connecting to a UNIX socket needs write
 * permission on it, so no other user can send commands. Returns false (and
 * leaves the socket as created) when chmod fails.
 */
export function restrictSocketPermissions(socketPath: string): boolean {
  try {
    fs.chmodSync(socketPath, 0o600)
    return true
  } catch {
    return false
  }
}
