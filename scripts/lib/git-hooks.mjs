// Points git at the tracked hooks folder so every clone runs the same
// pre-commit checks (deprecated components + lit-analyzer on staged files).
import { execFileSync } from 'child_process'

export const HOOKS_PATH = '.githooks'

/**
 * What `postinstall` should do with `core.hooksPath`:
 * `set` it, leave it (`ok`), respect a developer's own path (`custom`),
 * or `skip` when not inside a git checkout.
 */
export function hooksPathAction({ isGitRepo, current }) {
  if (!isGitRepo) return 'skip'
  if (current === HOOKS_PATH) return 'ok'
  // Some tools write git's default folder explicitly; that is not a choice to keep.
  if (current && !/(^|\/)\.git\/hooks\/?$/.test(current)) return 'custom'
  return 'set'
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim()
}

/** Reads the repo state at `root`, applies `hooksPathAction`, returns the action taken. */
export function installHooks(root) {
  let isGitRepo = false
  let current = ''
  try {
    isGitRepo = git(root, ['rev-parse', '--is-inside-work-tree']) === 'true'
  } catch {
    isGitRepo = false
  }
  if (isGitRepo) {
    try {
      current = git(root, ['config', '--local', '--get', 'core.hooksPath'])
    } catch {
      current = '' // unset: git exits 1
    }
  }
  const action = hooksPathAction({ isGitRepo, current })
  if (action === 'set') git(root, ['config', '--local', 'core.hooksPath', HOOKS_PATH])
  return action
}
