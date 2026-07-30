import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      setOmniBarPortal: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      returnToShell: vi.fn(),
      controlOmniBar: vi.fn(),
    },
    window: { hide: vi.fn() },
    deeplink: { dispatch: vi.fn(async () => ({ ok: true })) },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, computeKeyHints } from '@nuxyorg/core'
import { StremioController } from '../controller.ts'
import enLocale from '../locales/en.json'
import type { MetaResult, EpisodeResult, StreamResult } from '../types.ts'

const enTranslations = flattenTranslations(enLocale)

const MOVIE: MetaResult = {
  id: 'tt1375666',
  type: 'movie',
  name: 'Inception',
  year: '2010',
  poster: '',
}
const SERIES: MetaResult = {
  id: 'tt0944947',
  type: 'series',
  name: 'GoT',
  year: '2011',
  poster: '',
}
const EPISODE: EpisodeResult = {
  id: 'tt0944947:1:1',
  season: 1,
  episode: 1,
  title: 'Winter Is Coming',
  released: '2011-04-17',
  thumbnail: '',
  thumbnailFallback: '',
  overview: '',
}
const EPISODE_2: EpisodeResult = {
  id: 'tt0944947:1:2',
  season: 1,
  episode: 2,
  title: 'The Kingsroad',
  released: '2011-04-24',
  thumbnail: '',
  thumbnailFallback: '',
  overview: '',
}
const EPISODE_S2: EpisodeResult = {
  id: 'tt0944947:2:1',
  season: 2,
  episode: 1,
  title: 'The North Remembers',
  released: '2012-04-01',
  thumbnail: '',
  thumbnailFallback: '',
  overview: '',
}
const TORRENT_STREAM: StreamResult = {
  id: 'hash1',
  kind: 'torrent',
  name: 'Comet 1080p',
  description: 'file.mkv',
  infoHash: 'hash1',
  magnet: 'magnet:?xt=urn:btih:hash1&dn=file',
}
const DEBRID_STREAM: StreamResult = {
  id: 'https://x/1',
  kind: 'debrid',
  name: '[RD+] 2160p',
  description: 'file.mkv',
  url: 'https://x/1',
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('StremioController', () => {
  let getter: (() => ReturnType<StremioController['getKeyActions']>) | null = null
  let streamsData: StreamResult[] = [TORRENT_STREAM]
  let favoritesData: MetaResult[] = []
  let toggleResult: { favorites: MetaResult[]; isFavorite: boolean } = {
    favorites: [],
    isFavorite: false,
  }

  beforeEach(() => {
    getter = null
    streamsData = [TORRENT_STREAM]
    favoritesData = []
    toggleResult = { favorites: [], isFavorite: false }
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockReset()
    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      switch (channel) {
        case 'getExtensionTranslations':
          return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
        case 'getActionSettings':
          return {
            success: true,
            data: {
              enterActionPriority: ['torrentClient', 'playStream', 'copyMagnet', 'copyLink'],
            },
          }
        case 'getStatus':
          return { success: true, data: { state: 'ready' } }
        case 'getSeriesEpisodes':
          return { success: true, data: [EPISODE] }
        case 'getStreams':
          return { success: true, data: streamsData }
        case 'getFavorites':
          return { success: true, data: favoritesData }
        case 'getRecents':
          return { success: true, data: [] }
        case 'addRecent':
          return { success: true, data: { recents: [] } }
        case 'toggleFavorite':
          return { success: true, data: toggleResult }
        case 'searchMeta':
          return { success: true, data: [SERIES] }
        default:
          return { success: true, data: undefined }
      }
    })
    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function connected(): Promise<StremioController> {
    const c = new StremioController(() => {})
    c.connect()
    await flush() // resolve initial action-settings + torrent-client poll
    return c
  }

  it('drills a movie straight into the streams view', async () => {
    const c = await connected()
    c.store.setState({
      query: 'inception',
      metaQuery: 'inception',
      metas: [MOVIE],
      view: 'meta',
      selectedIndex: 0,
    })

    c.openSelected()
    await flush()

    expect(c.state.view).toBe('streams')
    expect(c.state.streams).toEqual([TORRENT_STREAM])
    // drilling in auto-selects the first result so Enter is immediately usable
    expect(c.state.selectedIndex).toBe(0)
    expect(window.core!.ipc!.invoke).toHaveBeenCalledWith(
      'com.nuxy.stremio',
      'getStreams',
      { type: 'movie', id: 'tt1375666' },
      expect.anything()
    )
    c.disconnect()
  })

  it('drills a series into episodes, then an episode into streams', async () => {
    const c = await connected()
    c.store.setState({
      query: 'got',
      metaQuery: 'got',
      metas: [SERIES],
      view: 'meta',
      selectedIndex: 0,
    })

    c.openSelected()
    await flush()
    expect(c.state.view).toBe('episodes')
    expect(c.state.episodes).toEqual([EPISODE])
    expect(c.state.selectedIndex).toBe(0) // auto-selected

    c.openSelected()
    await flush()
    expect(c.state.view).toBe('streams')
    expect(window.core!.ipc!.invoke).toHaveBeenCalledWith(
      'com.nuxy.stremio',
      'getStreams',
      { type: 'series', id: 'tt0944947:1:1' },
      expect.anything()
    )
    c.disconnect()
  })

  it('Escape returns from streams to meta for a movie', async () => {
    const c = await connected()
    c.store.setState({
      query: 'inception',
      metaQuery: 'inception',
      metas: [MOVIE],
      view: 'meta',
      selectedIndex: 0,
    })
    c.openSelected()
    await flush()

    const back = getter!().find((a) => a.id === 'stremio-back')
    expect(back?.activeOn?.()).toBe(true)
    back?.handler?.()
    expect(c.state.view).toBe('meta')
    expect(c.state.selectedMeta).toBeNull()
    c.disconnect()
  })

  it('back is inactive on the favorites home screen', async () => {
    favoritesData = [MOVIE]
    const c = await connected()
    const back = getter!().find((a) => a.id === 'stremio-back')
    expect(back?.activeOn?.()).toBe(false)
    c.disconnect()
  })

  it('Escape on the meta search screen returns to favorites', async () => {
    favoritesData = [MOVIE]
    const c = await connected()
    c.store.setState({
      query: 'inception',
      metaQuery: 'inception',
      metas: [MOVIE],
      view: 'meta',
      selectedIndex: 0,
    })
    const back = getter!().find((a) => a.id === 'stremio-back')
    expect(back?.activeOn?.()).toBe(true)
    back?.handler?.()
    expect(c.state.query).toBe('')
    expect(c.state.metaQuery).toBe('')
    expect(c.state.metas).toEqual([])
    expect(c.currentMetaList()).toEqual([MOVIE])
    c.disconnect()
  })

  it('on a torrent stream with a ready client, Enter hands off to qBittorrent', async () => {
    const c = await connected()
    c.store.setState({ view: 'streams', streams: [TORRENT_STREAM], selectedIndex: 0 })
    await flush()
    expect(c.state.torrentClientReady).toBe(true)

    const enter = getter!().find((a) => a.id === 'stremio-enter')
    expect(enter?.label).toBe('Add via qBittorrent')
    enter?.handler?.()
    await flush()
    expect(window.core!.deeplink!.dispatch).toHaveBeenCalledWith(
      expect.stringContaining('nuxy://qbittorrent/add?url=')
    )
    c.disconnect()
  })

  it('on a debrid stream, Enter is Open/Play and Shift+Enter is Copy Link', async () => {
    const c = await connected()
    c.store.setState({ view: 'streams', streams: [DEBRID_STREAM], selectedIndex: 0 })

    const actions = getter!()
    expect(actions.find((a) => a.id === 'stremio-enter')?.label).toBe('Open / Play')
    expect(actions.find((a) => a.id === 'stremio-shift-enter')?.label).toBe('Copy Link')

    actions.find((a) => a.id === 'stremio-enter')?.handler?.()
    await flush()
    expect(window.core!.ipc!.invoke).toHaveBeenCalledWith(
      'com.nuxy.stremio',
      'openExternal',
      { url: 'https://x/1' },
      expect.anything()
    )
    c.disconnect()
  })

  it('the meta view delegates arrow navigation to the grid (no controller navigator)', async () => {
    const c = await connected()
    c.store.setState({
      query: 'x',
      metaQuery: 'x',
      metas: [MOVIE, SERIES],
      view: 'meta',
      selectedIndex: 0,
    })
    expect(getter!().find((a) => a.id === 'stremio-navigate')).toBeUndefined()
    c.disconnect()
  })

  it('list views keep a controller navigator that clamps within the filtered list', async () => {
    const c = await connected()
    c.store.setState({
      view: 'streams',
      streams: [TORRENT_STREAM, DEBRID_STREAM],
      selectedIndex: -1,
    })
    const nav = getter!().find((a) => a.id === 'stremio-navigate')!
    const down = nav.children!.find((child) => child.id === 'stremio-navigate-pos')!

    down.handler?.()
    down.handler?.()
    down.handler?.()
    expect(c.state.selectedIndex).toBe(1)
    c.disconnect()
  })

  it('filters streams by kind and quality', async () => {
    const c = await connected()
    c.store.setState({
      view: 'streams',
      streams: [TORRENT_STREAM, DEBRID_STREAM],
      selectedIndex: 0,
    })
    expect(c.filteredStreams).toHaveLength(2)

    c.cycleStreamKindFilter()
    expect(c.filteredStreams).toEqual([TORRENT_STREAM])

    c.cycleStreamKindFilter()
    expect(c.filteredStreams).toEqual([DEBRID_STREAM])

    c.cycleStreamKindFilter()
    c.cycleStreamQualityFilter()
    expect(c.filteredStreams).toEqual([TORRENT_STREAM])
    c.disconnect()
  })

  it('offers a new title search from episodes when the filter matches nothing', async () => {
    const c = await connected()
    c.store.setState({
      view: 'episodes',
      metaQuery: 'got',
      episodes: [EPISODE],
      selectedMeta: SERIES,
      selectedIndex: 0,
    })
    c.setQuery('breaking bad')
    expect(c.episodesOffersNewSearch()).toBe(true)

    const enter = getter!().find((a) => a.id === 'stremio-enter')!
    enter.handler?.()
    await flush()
    expect(c.state.view).toBe('meta')
    expect(c.state.query).toBe('breaking bad')
    c.disconnect()
  })

  it('changes season with left and right while browsing episodes', async () => {
    const c = await connected()
    c.store.setState({
      view: 'streams',
      streams: [TORRENT_STREAM],
      selectedIndex: 0,
    })
    c.store.setState({
      chromeFocus: 'toolbar',
      toolbarFocusIndex: 0,
    })
    window.core?.shell?.refreshShellActions()

    const actions = getter!()
    const nav = actions.find((a) => a.id === 'stremio-toolbar-navigate')
    expect(nav).toBeTruthy()
    const right = nav!.children!.find((child) => child.id === 'stremio-toolbar-navigate-pos')!
    right.handler?.()
    expect(c.state.toolbarFocusIndex).toBe(1)

    const enter = actions.find((a) => a.id === 'stremio-chrome-enter')!
    enter.handler?.()
    expect(c.state.streamQualityFilter).toBe('1080p')
    c.disconnect()
  })

  it('shows navigation in the footer but keeps secondary actions in Ctrl+K only', async () => {
    const c = await connected()
    c.store.setState({
      view: 'streams',
      streams: [TORRENT_STREAM],
      selectedIndex: 0,
      chromeFocus: 'content',
    })
    window.core?.shell?.refreshShellActions()

    const actions = getter!()
    const footerIds = computeKeyHints(actions).map((a) => a.id)
    expect(footerIds).toContain('stremio-enter')
    expect(footerIds).toContain('stremio-navigate')
    expect(footerIds).not.toContain('stremio-favorite')
    expect(footerIds).not.toContain('stremio-chrome-up')

    for (const id of ['stremio-favorite', 'stremio-chrome-up', 'stremio-chrome-down']) {
      const action = actions.find((a) => a.id === id)
      expect(action?.showInMenu).toBe(true)
      expect(action?.hint).toBeUndefined()
    }

    const navigate = actions.find((a) => a.id === 'stremio-navigate')
    expect(navigate?.showInMenu).toBeUndefined()
    expect(navigate?.hint).toBe('↑↓')
    c.disconnect()
  })

  it('changes season with left and right while browsing episodes', async () => {
    const c = await connected()
    c.store.setState({
      view: 'episodes',
      episodes: [EPISODE, EPISODE_2, EPISODE_S2],
      selectedMeta: SERIES,
      selectedSeason: null,
      selectedIndex: 0,
      chromeFocus: 'content',
    })

    const nav = getter!().find((a) => a.id === 'stremio-episodes-navigate')!
    const right = nav.children!.find((child) => child.id === 'stremio-episodes-navigate-right')!
    right.handler?.()
    expect(c.state.selectedSeason).toBe(1)
    expect(c.filteredEpisodes).toEqual([EPISODE, EPISODE_2])

    right.handler?.()
    expect(c.state.selectedSeason).toBe(2)
    expect(c.filteredEpisodes).toEqual([EPISODE_S2])

    const left = nav.children!.find((child) => child.id === 'stremio-episodes-navigate-left')!
    left.handler?.()
    expect(c.state.selectedSeason).toBe(1)
    c.disconnect()
  })

  it('filters episodes locally in the episodes view instead of running a meta search', async () => {
    const c = await connected()
    c.store.setState({
      view: 'episodes',
      metaQuery: 'got',
      episodes: [EPISODE, EPISODE_2],
      selectedIndex: 0,
    })

    c.setQuery('winter')

    expect(c.state.view).toBe('episodes')
    expect(c.state.metaQuery).toBe('got')
    expect(c.filteredEpisodes).toEqual([EPISODE])
    expect(c.state.selectedIndex).toBe(-1)
    expect(window.core!.ipc!.invoke).not.toHaveBeenCalledWith(
      'com.nuxy.stremio',
      'searchMeta',
      expect.anything(),
      expect.anything()
    )
    c.disconnect()
  })

  it('shows Enter hint in the omnibar portal while search is pending', async () => {
    const c = await connected()
    c.setOmniPortalHost(document.createElement('div'))
    c.setQuery('got')
    expect(window.core!.shell!.setOmniBarPortal).toHaveBeenCalled()
    c.disconnect()
  })

  it('debounces meta search and runs immediately on Enter', async () => {
    const c = await connected()
    c.setQuery('got')

    expect(c.isSearchPending()).toBe(true)
    expect(window.core!.ipc!.invoke).not.toHaveBeenCalledWith(
      'com.nuxy.stremio',
      'searchMeta',
      expect.anything(),
      expect.anything()
    )

    await new Promise((r) => setTimeout(r, 450))
    expect(c.state.metaQuery).toBe('got')
    expect(c.state.metas).toEqual([SERIES])

    vi.mocked(window.core!.ipc!.invoke).mockClear()
    c.setQuery('matrix')
    const enter = getter!().find((a) => a.id === 'stremio-enter')!
    enter.handler?.()
    await flush()

    expect(window.core!.ipc!.invoke).toHaveBeenCalledWith(
      'com.nuxy.stremio',
      'searchMeta',
      { query: 'matrix' },
      expect.anything()
    )
    c.disconnect()
  })

  describe('favorites', () => {
    it('loads favorites on connect and shows them on the home screen', async () => {
      favoritesData = [MOVIE]
      const c = await connected()
      expect(c.state.favorites).toEqual([MOVIE])
      // query is empty → the meta list is the favorites list
      expect(c.currentMetaList()).toEqual([MOVIE])
      c.disconnect()
    })

    it('Ctrl+F toggles the selected title and updates favorites', async () => {
      const c = await connected()
      c.store.setState({
        query: 'inception',
        metaQuery: 'inception',
        metas: [MOVIE],
        view: 'meta',
        selectedIndex: 0,
      })
      toggleResult = { favorites: [MOVIE], isFavorite: true }

      const fav = getter!().find((a) => a.id === 'stremio-favorite')!
      expect(fav.label).toBe('Favorite')
      expect(fav.activeOn?.()).toBe(true)
      fav.handler?.()
      await flush()

      expect(window.core!.ipc!.invoke).toHaveBeenCalledWith(
        'com.nuxy.stremio',
        'toggleFavorite',
        { meta: MOVIE },
        expect.anything()
      )
      expect(c.state.favorites).toEqual([MOVIE])
      // label flips once the item is favorited
      expect(getter!().find((a) => a.id === 'stremio-favorite')?.label).toBe('Unfavorite')
      c.disconnect()
    })

    it('favorite action is inactive when nothing is selected', async () => {
      const c = await connected()
      c.store.setState({
        query: 'inception',
        metaQuery: 'inception',
        metas: [MOVIE],
        view: 'meta',
        selectedIndex: -1,
      })
      expect(
        getter!()
          .find((a) => a.id === 'stremio-favorite')
          ?.activeOn?.()
      ).toBe(false)
      c.disconnect()
    })

    it('favorite action is inactive on episodes and streams views', async () => {
      const c = await connected()
      c.store.setState({
        view: 'episodes',
        episodes: [EPISODE],
        selectedMeta: SERIES,
        selectedIndex: 0,
      })
      expect(
        getter!()
          .find((a) => a.id === 'stremio-favorite')
          ?.activeOn?.()
      ).toBe(false)

      c.store.setState({ view: 'streams', streams: [TORRENT_STREAM], selectedIndex: 0 })
      expect(
        getter!()
          .find((a) => a.id === 'stremio-favorite')
          ?.activeOn?.()
      ).toBe(false)
      c.disconnect()
    })

    it('Escape from episodes restores the prior meta search instead of favorites', async () => {
      favoritesData = [MOVIE, SERIES]
      const c = await connected()
      c.store.setState({
        query: '',
        metaQuery: 'got',
        metas: [SERIES],
        favorites: [MOVIE, SERIES],
        view: 'episodes',
        episodes: [EPISODE],
        selectedMeta: SERIES,
        selectedIndex: 0,
      })

      c.goBack()

      expect(c.state.view).toBe('meta')
      expect(c.state.query).toBe('got')
      expect(c.state.metaQuery).toBe('got')
      expect(c.currentMetaList()).toEqual([SERIES])
      expect(c.favoriteTarget()).toEqual(SERIES)
      c.disconnect()
    })
  })
})
