/** Test-only stand-in for ResizeObserver: records what is observed and exposes the callback. */
export type FakeResizeObserver = {
  callback: ResizeObserverCallback
  observed: Set<Element>
  disconnected: boolean
}

/** Replaces the global ResizeObserver with a recorder; returns every instance created. */
export function installFakeResizeObserver(): FakeResizeObserver[] {
  const observers: FakeResizeObserver[] = []
  globalThis.ResizeObserver = class {
    private state: FakeResizeObserver
    constructor(callback: ResizeObserverCallback) {
      this.state = { callback, observed: new Set(), disconnected: false }
      observers.push(this.state)
    }
    observe(el: Element) {
      this.state.observed.add(el)
    }
    unobserve(el: Element) {
      this.state.observed.delete(el)
    }
    disconnect() {
      this.state.observed.clear()
      this.state.disconnected = true
    }
  } as unknown as typeof ResizeObserver
  return observers
}

/** Fires every live fake observer, as the browser would after a layout change. */
export function triggerResize(observers: FakeResizeObserver[]): void {
  for (const observer of observers) {
    if (!observer.disconnected) observer.callback([], {} as ResizeObserver)
  }
}
