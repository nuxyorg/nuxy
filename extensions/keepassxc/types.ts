import type { IpcChannelMap } from '@nuxyorg/extension-sdk'

/** One database entry, from `ls -R -f`. Never carries a secret. */
export interface Entry {
  /** Full path, as the cli takes it (`Group/Sub/Title`). */
  path: string
  title: string
  /** Group path without the title, `''` at the root. */
  group: string
}

export type LockState = 'locked' | 'unlocking' | 'unlocked'

/** Why the last unlock did not open the database. */
export type UnlockError = 'cancelled' | 'missing' | 'failed' | 'noDatabase' | 'wayland'

export interface Status {
  state: LockState
  /** Configured database path (`~` expanded). */
  database: string
  error: UnlockError | null
}

export interface ListResult extends Status {
  entries: Entry[]
  /** Entries in the database, before the query filter. */
  total: number
}

/** UserName / URL only: the password never leaves the backend. */
export interface EntryDetails {
  path: string
  username: string
  url: string
}

export type CopyField = 'password' | 'username' | 'totp'

export type CopyResult =
  | { ok: true; clearAfterSec: number }
  | { ok: false; reason: 'locked' | 'empty' | 'clipboard' | 'failed' }

export interface IpcChannels extends IpcChannelMap {
  status: { input: void; output: Status }
  unlock: { input: void; output: Status }
  lock: { input: void; output: Status }
  list: { input: { query: string; refresh?: boolean }; output: ListResult }
  details: { input: { path: string }; output: EntryDetails | null }
  copy: { input: { path: string; field: CopyField }; output: CopyResult }
  openUrl: { input: { path: string }; output: boolean }
}
