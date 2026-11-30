/** Coalesce bursts into one call after `ms` quiet-or-leading window. */
export function createThrottle<T>(
  ms: number,
  fn: (value: T) => void,
  schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = setTimeout,
  clear: (id: ReturnType<typeof setTimeout>) => void = clearTimeout
): { push: (value: T) => void; flush: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: T | null = null
  let hasPending = false

  const fire = (): void => {
    timer = null
    if (!hasPending) return
    const value = pending as T
    pending = null
    hasPending = false
    fn(value)
  }

  return {
    push(value: T) {
      pending = value
      hasPending = true
      if (timer != null) return
      timer = schedule(fire, ms)
    },
    flush() {
      if (timer != null) {
        clear(timer)
        timer = null
      }
      fire()
    },
    cancel() {
      if (timer != null) {
        clear(timer)
        timer = null
      }
      pending = null
      hasPending = false
    },
  }
}
