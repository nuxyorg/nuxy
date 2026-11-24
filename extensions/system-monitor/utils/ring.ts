/** Fixed-size history of the last `size` values (oldest dropped). */
export class Ring {
  private buf: Array<number | null> = []

  private readonly size: number

  constructor(size = 60) {
    this.size = size
  }

  push(value: number | null): void {
    this.buf.push(value)
    if (this.buf.length > this.size) this.buf.splice(0, this.buf.length - this.size)
  }

  /** Oldest first. */
  values(): Array<number | null> {
    return this.buf.slice()
  }

  clear(): void {
    this.buf = []
  }
}
