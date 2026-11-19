import { describe, it, expect, vi, beforeEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      setShellResetPaused: vi.fn(),
    },
    window: {
      setBlurSuppressed: vi.fn(),
      setBlurSuppressedSync: vi.fn().mockResolvedValue({ suppressed: true }),
      clearBlurSuppressed: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import type { Note } from '../types.ts'
import { NotesController } from '../controller.ts'
import { flattenTranslations } from '@nuxyorg/core'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

function mockTranslations(): void {
  vi.mocked(window.core!.ipc!.invoke).mockImplementation(async (_extId, channel) => {
    if (channel === 'getExtensionTranslations') {
      return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
    }
    return { success: true, data: undefined }
  })
}

function makeNote(id: string): Note {
  return { id, title: id, body: '', createdAt: 0, updatedAt: 0 } as Note
}

describe('NotesController.setEditMode', () => {
  let setBlurSuppressedMock: ReturnType<typeof vi.fn>
  let setBlurSuppressedSyncMock: ReturnType<typeof vi.fn>
  let setShellResetPausedMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setBlurSuppressedMock = window.core!.window!.setBlurSuppressed as ReturnType<typeof vi.fn>
    setBlurSuppressedSyncMock = window.core!.window!.setBlurSuppressedSync as ReturnType<
      typeof vi.fn
    >
    setShellResetPausedMock = window.core!.shell!.setShellResetPaused as ReturnType<typeof vi.fn>
    setBlurSuppressedMock.mockReset()
    setBlurSuppressedSyncMock.mockReset().mockResolvedValue({ suppressed: true })
    setShellResetPausedMock.mockReset()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
  })

  it('suppresses blur hide while editing', async () => {
    const controller = new NotesController(() => {})
    controller.setEditMode(true)
    await Promise.resolve()
    expect(setBlurSuppressedSyncMock).toHaveBeenCalledWith(true, 'tool')
    expect(setShellResetPausedMock).toHaveBeenCalledWith(true)
  })

  it('restores blur hide after leaving edit mode', async () => {
    const controller = new NotesController(() => {})
    controller.setEditMode(true)
    await Promise.resolve()
    controller.setEditMode(false)
    await Promise.resolve()
    expect(setBlurSuppressedMock).toHaveBeenLastCalledWith(false, 'tool')
    expect(setShellResetPausedMock).toHaveBeenLastCalledWith(false)
  })

  it('clears tool blur suppression on disconnect', async () => {
    const controller = new NotesController(() => {})
    controller.setEditMode(true)
    await Promise.resolve()
    setBlurSuppressedMock.mockClear()
    setShellResetPausedMock.mockClear()
    controller.disconnect()
    expect(setBlurSuppressedMock).toHaveBeenCalledWith(false, 'tool')
    expect(setShellResetPausedMock).toHaveBeenCalledWith(false)
  })
})

describe('NotesController.handleDelete', () => {
  let invokeMock: ReturnType<typeof vi.fn>
  let controlOmniBarMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    invokeMock = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    controlOmniBarMock = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    invokeMock.mockReset()
    controlOmniBarMock.mockReset()
  })

  function setupInvoke(remaining: Note[]): void {
    invokeMock.mockImplementation(async (_ext: string, channel: string) => {
      if (channel === 'notes:delete') return { success: true, data: undefined }
      if (channel === 'notes:list') return { success: true, data: remaining }
      return { success: true, data: [] }
    })
  }

  it('keeps the same index selected (now pointing at the next note) after deleting a middle item', async () => {
    setupInvoke([makeNote('a'), makeNote('c')])

    const controller = new NotesController(() => {})
    controller.store.setState({
      notes: [makeNote('a'), makeNote('b'), makeNote('c')],
      filteredNotes: [makeNote('a'), makeNote('b'), makeNote('c')],
      selectedIndex: 1,
      selected: makeNote('b'),
    })

    await controller.handleDelete()

    expect(controller.state.selectedIndex).toBe(1)
    expect(controller.state.selected?.id).toBe('c')
    expect(controlOmniBarMock).not.toHaveBeenCalled()
  })

  it('keeps index 0 selected after deleting the first item', async () => {
    setupInvoke([makeNote('b'), makeNote('c')])

    const controller = new NotesController(() => {})
    controller.store.setState({
      notes: [makeNote('a'), makeNote('b'), makeNote('c')],
      filteredNotes: [makeNote('a'), makeNote('b'), makeNote('c')],
      selectedIndex: 0,
      selected: makeNote('a'),
    })

    await controller.handleDelete()

    expect(controller.state.selectedIndex).toBe(0)
    expect(controller.state.selected?.id).toBe('b')
    expect(controlOmniBarMock).not.toHaveBeenCalled()
  })

  it('selects the new last item when the deleted note was the last one', async () => {
    setupInvoke([makeNote('a'), makeNote('b')])

    const controller = new NotesController(() => {})
    controller.store.setState({
      notes: [makeNote('a'), makeNote('b'), makeNote('c')],
      filteredNotes: [makeNote('a'), makeNote('b'), makeNote('c')],
      selectedIndex: 2,
      selected: makeNote('c'),
    })

    await controller.handleDelete()

    expect(controller.state.selectedIndex).toBe(1)
    expect(controller.state.selected?.id).toBe('b')
    expect(controlOmniBarMock).not.toHaveBeenCalled()
  })

  it('focuses the omnibar when deleting the only remaining item', async () => {
    setupInvoke([])

    const controller = new NotesController(() => {})
    controller.store.setState({
      notes: [makeNote('a')],
      filteredNotes: [makeNote('a')],
      selectedIndex: 0,
      selected: makeNote('a'),
    })

    await controller.handleDelete()

    expect(controller.state.selectedIndex).toBe(-1)
    expect(controller.state.selected).toBeNull()
    expect(controlOmniBarMock).toHaveBeenCalledWith('show')
  })
})

describe('NotesController delete key action', () => {
  it('requires holding Delete to delete a note', async () => {
    mockTranslations()
    let getter:
      | (() => Array<{
          key: string
          trigger?: string
          holdMs?: number
          label?: string
          hint?: string
          holdCancelToast?: string
          activeOn?: () => boolean
        }>)
      | null = null

    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })

    const controller = new NotesController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    controller.store.setState({
      filteredNotes: [makeNote('a')],
      selectedIndex: 0,
      editMode: false,
    })

    const deleteAction = getter!().find((a) => a.key === 'Delete')
    expect(deleteAction?.trigger).toBe('hold')
    expect(deleteAction?.hint).toBe('Del')
    expect(deleteAction?.label).toBe('Delete Note')
    expect(deleteAction?.holdCancelToast).toBeUndefined()
    expect(deleteAction?.activeOn?.()).toBe(true)

    controller.disconnect()
  })
})

describe('NotesController unified menu actions', () => {
  let getter: (() => ReturnType<NotesController['getKeyActions']>) | null = null

  beforeEach(() => {
    getter = null
    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })
  })

  it('New has a real Ctrl+N footer shortcut and is not duplicated in the menu', () => {
    const controller = new NotesController(() => {})
    controller.connect()

    const newAction = getter!().find((a) => a.id === 'notes-new')
    expect(newAction).toMatchObject({ key: 'n', modifiers: ['ctrl'], hint: '⌃N' })
    expect(newAction?.showInMenu).toBeUndefined()

    controller.disconnect()
  })

  it('exposes Ctrl+R to toggle recording only when a note is selected — menu-only, no footer chip', () => {
    const controller = new NotesController(() => {})
    controller.connect()

    expect(getter!().find((a) => a.id === 'notes-record')?.showInMenu).toBe(false)

    controller.store.setState({ selected: makeNote('a') })
    const record = getter!().find((a) => a.id === 'notes-record')
    expect(record).toMatchObject({ key: 'r', modifiers: ['ctrl'], showInMenu: true })
    expect(record?.hint).toBeUndefined()

    controller.disconnect()
  })

  it('Save and Delete only have a footer chip, never duplicated in the menu', () => {
    const controller = new NotesController(() => {})
    controller.connect()
    controller.store.setState({
      filteredNotes: [makeNote('a')],
      selectedIndex: 0,
      selected: makeNote('a'),
    })

    controller.setEditMode(true)
    const save = getter!().find((a) => a.id === 'notes-save')
    expect(save).toMatchObject({ key: 's', modifiers: ['ctrl'], hint: '⌃S' })
    expect(save?.showInMenu).toBeUndefined()

    controller.setEditMode(false)
    const del = getter!().find((a) => a.id === 'notes-delete')
    expect(del).toMatchObject({ key: 'Delete', hint: 'Del' })
    expect(del?.showInMenu).toBeUndefined()

    controller.disconnect()
  })
})
