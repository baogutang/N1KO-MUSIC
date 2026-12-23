/**
 * 一次取全的曲库列表（全部歌 / 全部专辑）。
 *
 * 曲库页要按拼音排、按字母跳、随打随筛，分页列表做不到这几件事：
 * 只取回前 100 首时，「Z」那一段根本还不存在。所以整份取回来在本地排，
 * 一页接一页、同一时间只发一个请求；结果落到本机（useOfflineLibraryCache），
 * 下次打开立刻就有。
 */

import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { adapterForSource, hasAdapter, hasAdapterFor } from '@/api'
import type { AlbumDetail, PageResult } from '@/api/types'
import { albumDetailQuery, currentFolderId, queryEnabled, serverKey, useAlbumDetail } from '@/hooks/useServerQueries'
import { copiesOf, joinSongs, mainArtist } from '@/services/libraryIndex'
import { useServerStore } from '@/store/serverStore'

/** 每页取这么多：Subsonic 一次最多给 500 */
const PAGE = 500
/** 最多取这么多条。再大的库整份放进内存和本机缓存都不合适，到这里为止 */
export const WHOLE_LIBRARY_CAP = 20_000
/** 取一次要好几个请求，半小时内回到这一页不重取 */
const STALE_MS = 30 * 60 * 1000

/** 正在取的那份取到第几条了（只有第一次打开时用得上） */
const useProgress = create<Record<string, number>>(() => ({}))

export async function loadAllPages<T extends { id: string }>(
  fetchPage: (offset: number) => Promise<PageResult<T>>,
  onProgress?: (loaded: number) => void
): Promise<T[]> {
  const all: T[] = []
  const seen = new Set<string>()
  let firstPageSize = 0
  while (all.length < WHOLE_LIBRARY_CAP) {
    const { items, total } = await fetchPage(all.length)
    const fresh = items.filter(item => !seen.has(item.id))
    for (const item of fresh) seen.add(item.id)
    all.push(...fresh)
    onProgress?.(all.length)
    firstPageSize ||= items.length
    // 空页，或者服务器不认 offset、又给了一遍同样的
    if (!fresh.length) break
    if (total != null && all.length >= total) break
    // 比第一页短就是最后一页；第一页本来就短时多问一次，防止服务器每页给得比要的少
    if (items.length < firstPageSize) break
  }
  return all
}

function useWholeList<T extends { id: string }>(
  kind: 'songs' | 'albums',
  source: string | undefined,
  options: { enabled?: boolean },
  fetchPage: (offset: number, folderId: string | undefined, signal: AbortSignal) => Promise<PageResult<T>>
) {
  // 指名道姓传了主库也当没传：同一份列表不存两遍
  const activeServerId = useServerStore(s => s.activeServerId)
  const serverId = source === activeServerId ? undefined : source
  const queryKey = [serverId ?? serverKey(), kind, 'all'] as const
  const progressKey = queryKey.join('|')
  const loaded = useProgress(s => s[progressKey]) ?? 0
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadAllPages(
      offset => fetchPage(offset, serverId ? undefined : currentFolderId(), signal),
      n => useProgress.setState({ [progressKey]: n })
    ),
    enabled: queryEnabled(options.enabled, serverId ? hasAdapterFor(serverId) : hasAdapter()),
    staleTime: STALE_MS,
  })
  return { ...query, loaded }
}

/**
 * 全部歌曲。
 * @param options.enabled 传 false 只看有没有现成的（内存或本机缓存里），不为它发请求
 */
export function useAllSongs(serverId?: string, options: { enabled?: boolean } = {}) {
  return useWholeList('songs', serverId, options, (offset, musicFolderId, signal) =>
    adapterForSource(serverId).getSongs({ size: PAGE, offset, musicFolderId, signal }))
}

/** 全部专辑（服务器给的原样，拆成几条的还没合并，见 services/libraryIndex 的 mergeAlbums） */
export function useAllAlbums(serverId?: string, options: { enabled?: boolean } = {}) {
  return useWholeList('albums', serverId, options, (offset, musicFolderId, signal) =>
    adapterForSource(serverId).getAlbums({ size: PAGE, offset, type: 'alphabeticalByName', musicFolderId, signal }))
}

/**
 * 一张专辑的详情。服务器把它拆成了几条时（见 mergeAlbums），其余几条的歌也取来拼上。
 *
 * 知不知道被拆过，靠的是手上现成的全部专辑列表；还没打开过曲库的专辑页就没有这份列表，
 * 那时照服务器给的原样显示，不为这件事多等几个请求。
 */
export function useJoinedAlbum(albumId: string, serverId?: string) {
  const opened = useAlbumDetail(albumId, serverId)
  const { data: albums } = useAllAlbums(serverId, { enabled: false })
  const copies = useMemo(() => copiesOf(albums, albumId), [albums, albumId])
  const others = useQueries({
    queries: copies.filter(c => c.id !== albumId).map(c => albumDetailQuery(c.id, serverId)),
    combine: results => ({
      waiting: results.some(r => r.isLoading),
      details: results.map(r => r.data).filter((d): d is AlbumDetail => d !== undefined),
    }),
  })
  const data = useMemo(() => {
    if (!opened.data || !others.details.length) return opened.data
    return {
      ...opened.data,
      artist: mainArtist(copies[0].artist),
      artistId: copies[0].artistId,
      songs: joinSongs([opened.data, ...others.details].map(d => d.songs)),
    }
  }, [opened.data, others.details, copies])
  return {
    ...opened,
    data,
    isLoading: opened.isLoading || others.waiting,
    /** 由几条拼成的；没拆过是 1 */
    parts: 1 + others.details.length,
  }
}
