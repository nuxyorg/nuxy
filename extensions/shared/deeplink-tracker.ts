/**
 * Hands a tool's `committedQuery` (a forwarded `nuxy://` deeplink path) to its
 * controller exactly once per link.
 *
 * - Retries on every `sync` until `apply` reports success (the controller may
 *   still be loading).
 * - A different path while the tool stays mounted is applied too: links can
 *   arrive while the tool is open, so a one-shot boolean is not enough.
 * - When the shell clears the path, `forget` runs so the same link can be
 *   applied again (e.g. a second click on the same magnet).
 *
 * Call `sync(this.committedQuery)` from `updated()` and `connectedCallback()`,
 * and `reset()` from `disconnectedCallback()`.
 */
export interface DeeplinkTarget {
  /** Applies the path; `false` means "not handled yet, retry on the next sync". */
  apply: (path: string) => boolean | Promise<boolean>
  /** Clears the controller's own idempotency for the last path. */
  forget?: () => void
}

export class DeeplinkTracker {
  private applied: string | null = null

  constructor(private readonly target: () => DeeplinkTarget | null) {}

  sync(path: string | null | undefined): void {
    const t = this.target()
    if (!t) return
    const next = path ?? ''
    if (!next) {
      if (this.applied !== null) {
        this.applied = null
        t.forget?.()
      }
      return
    }
    if (next === this.applied) return

    const result = t.apply(next)
    if (typeof result === 'boolean') {
      if (result) this.applied = next
      return
    }
    void result.then(
      (ok) => {
        if (ok) this.applied = next
      },
      () => {}
    )
  }

  reset(): void {
    this.applied = null
  }
}
