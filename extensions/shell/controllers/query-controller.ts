import type { ReactiveController, ReactiveControllerHost, QueryAttachment } from '@nuxyorg/core'
import { MAX_ATTACHMENTS } from '../utils/attachments.ts'

const NO_ATTACHMENTS: QueryAttachment[] = []

interface QueryState {
  query: string
  savedQuery: string
  /** Omnibar attachments (pasted/dropped images), shown as chips left of the input. */
  attachments: QueryAttachment[]
  /** Backspace on empty text selects the last chip; a second Backspace removes it. */
  attachmentSelected: boolean
}

interface StoreLike {
  getState(): QueryState
  setState(patch: Partial<QueryState>): void
}

export class QueryController implements ReactiveController {
  private _local: QueryState = {
    query: '',
    savedQuery: '',
    attachments: [],
    attachmentSelected: false,
  }

  private get _store(): StoreLike | undefined {
    return (this.host as unknown as { store?: StoreLike }).store
  }

  private _get(): QueryState {
    const store = this._store
    if (!store) return this._local
    const s = store.getState()
    return {
      query: s.query,
      savedQuery: s.savedQuery,
      attachments: s.attachments ?? NO_ATTACHMENTS,
      attachmentSelected: Boolean(s.attachmentSelected),
    }
  }

  private _set(patch: Partial<QueryState>): void {
    const store = this._store
    if (store) {
      store.setState(patch)
    } else {
      this._local = { ...this._local, ...patch }
      this.host.requestUpdate()
    }
  }

  get query(): string {
    return this._get().query
  }

  get savedQuery(): string {
    return this._get().savedQuery
  }

  get attachments(): QueryAttachment[] {
    return this._get().attachments
  }

  get attachmentSelected(): boolean {
    return this._get().attachmentSelected
  }

  constructor(private readonly host: ReactiveControllerHost) {
    host.addController(this)
  }

  hostConnected(): void {}

  setQuery(val: string): void {
    this._set({ query: val })
  }

  setSavedQuery(val: string): void {
    this._set({ savedQuery: val })
  }

  handleChange(val: string): void {
    this._set({ query: val, savedQuery: val })
  }

  /** Clears text and attachments (shell reset, returning from a tool, window hide). */
  reset(): void {
    this._set({ query: '', savedQuery: '', attachments: [], attachmentSelected: false })
  }

  /** Adds an attachment (deduped by sha1; the oldest is dropped past `MAX_ATTACHMENTS`). */
  addAttachment(attachment: QueryAttachment): void {
    const rest = this.attachments.filter((a) => a.sha1 !== attachment.sha1)
    this._set({
      attachments: [...rest, attachment].slice(-MAX_ATTACHMENTS),
      attachmentSelected: false,
    })
  }

  removeLastAttachment(): void {
    this._set({ attachments: this.attachments.slice(0, -1), attachmentSelected: false })
  }

  clearAttachments(): void {
    this._set({ attachments: [], attachmentSelected: false })
  }

  setAttachmentSelected(selected: boolean): void {
    const next = selected && this.attachments.length > 0
    if (next === this.attachmentSelected) return
    this._set({ attachmentSelected: next })
  }
}
