/** A command and its argv, run without a shell (`core.shell.exec(cmd, args)`). */
export interface Command {
  cmd: string
  args: string[]
}
