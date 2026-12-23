/**
 * 曲库 · 歌曲：全部歌曲，按拼音排，右侧字母可以滑着跳，随打随筛。
 *
 * 整份列表一次取全（useWholeLibrary）：只有前 100 首时既没法按字母跳，
 * 「播放全部」放的也不是全部。
 */

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Play, Shuffle } from '@phosphor-icons/react'
import { useAllSongs, WHOLE_LIBRARY_CAP } from '@/hooks/useWholeLibrary'
import { useLibrarySource } from '@/hooks/useLibrarySource'
import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/common/ErrorState'
import { IndexRail } from '@/components/common/IndexRail'
import { SongRowsSkeleton } from '@/components/common/SongRowsSkeleton'
import { HeaderButton, LibraryHeader } from '@/components/library/LibraryHeader'
import { LibraryTools, useLibraryFilter } from '@/components/library/LibraryTools'
import { SongList, type SongListHandle } from '@/components/music/SongList'
import { isQualifiedListeningEvent, readListeningEvents } from '@/services/listeningHistory'
import { addedDatesAreUsable, viewSongs, type SongSort } from '@/services/libraryIndex'
import { useLibraryViewStore } from '@/store/libraryViewStore'
import { useServerStore } from '@/store/serverStore'
import type { Song } from '@/api/types'
import { playAllInOrder, playAllShuffled } from '@/utils/playActions'
import { relativeDays } from '@/utils/relativeDays'
import { useT } from '@/i18n'

const NO_SONGS: Song[] = []

export default function Library() {
  const { t } = useT()
  const navigate = useNavigate()
  /**
   * 旧版把 tab 存在 `?tab=`，用户的历史记录与书签里还留着
   * `/library?tab=albums`。这两格现在有了自己的页面，老链接直接送过去，
   * 而不是悄悄落回「歌曲」让人以为书签坏了。replace：这是一次纠正，
   * 不该在返回栈里留一格。
   */
  const [params] = useSearchParams()
  const tabParam = params.get('tab')
  useEffect(() => {
    if (tabParam === 'albums') navigate('/albums', { replace: true })
    else if (tabParam === 'artists') navigate('/artists', { replace: true })
  }, [tabParam, navigate])

  const { source, canBrowse, serverId } = useLibrarySource()
  const activeServerId = useServerStore(s => s.activeServerId)
  const { data, isPending, isError, refetch, loaded } = useAllSongs(serverId, { enabled: canBrowse })
  const songs = data ?? NO_SONGS
  const { query, setQuery, match } = useLibraryFilter()

  /* 听过几次：服务器记的和这台设备记的取大的那个（有的服务器不给次数） */
  const playsOf = useMemo(() => {
    const local = new Map<string, number>()
    for (const event of readListeningEvents(serverId ?? activeServerId ?? undefined)) {
      if (isQualifiedListeningEvent(event)) local.set(event.song.id, (local.get(event.song.id) ?? 0) + 1)
    }
    return (song: Song) => Math.max(song.playCount ?? 0, local.get(song.id) ?? 0)
  }, [serverId, activeServerId])

  const datesUsable = useMemo(() => addedDatesAreUsable(songs.map(s => s.addedAt)), [songs])
  const { songSort, setView } = useLibraryViewStore()
  const sort: SongSort = songSort && (songSort !== 'added' || datesUsable)
    ? songSort
    : datesUsable ? 'added' : 'artist'
  /* 几千行重排要几十毫秒，让菜单先收起来、打字先跟手 */
  const deferredSort = useDeferredValue(sort)
  const view = useMemo(
    () => viewSongs(songs, deferredSort, match, playsOf),
    [songs, deferredSort, match, playsOf]
  )
  const headings = useMemo(() => new Map(view.stops.map(s => [s.index, s.letter])), [view])
  const metaOf = useCallback((song: Song) => {
    if (deferredSort === 'plays') return t('stats.playCount', { count: playsOf(song) })
    if (deferredSort === 'added') return relativeDays(song.addedAt) ?? undefined
    return undefined
  }, [deferredSort, playsOf, t])

  const listRef = useRef<SongListHandle>(null)
  const [letter, setLetter] = useState<string>()
  const onTopIndexChange = useCallback((index: number) => {
    setLetter(view.stops.filter(s => s.index <= index).at(-1)?.letter)
  }, [view])
  const jump = useCallback((to: string) => {
    const stop = view.stops.find(s => s.letter === to)
    if (stop) listRef.current?.scrollToIndex(stop.index)
  }, [view])

  if (!canBrowse) {
    return (
      <div className="pt-2 regular:pt-4">
        <LibraryHeader segment="songs" />
        <div className="mt-8">
          <EmptyState mascot="maodou-wave"
            ruled
            title={t('sources.noBrowseTitle')}
            description={t('sources.noBrowseDesc')}
            action={{ label: t('nav.playlists'), onClick: () => navigate('/playlists') }}
          />
        </div>
      </div>
    )
  }

  const count = match ? view.songs.length
    : songs.length >= WHOLE_LIBRARY_CAP ? `${songs.length}+` : songs.length
  const options: Array<{ value: SongSort; label: string }> = [
    ...(datesUsable ? [{ value: 'added' as const, label: t('library.sortAdded') }] : []),
    { value: 'artist', label: t('library.sortArtist') },
    { value: 'title', label: t('library.sortTitle') },
    { value: 'plays', label: t('library.sortPlays') },
  ]

  return (
    <div className="pt-2 regular:pt-4">
      <LibraryHeader
        segment="songs"
        source={source}
        count={songs.length ? t('library.songsCount', { count }) : undefined}
        actions={songs.length > 0 && (
          /* 放的就是下面这张列表：筛过就只放筛出来的 */
          <>
            <HeaderButton
              icon={<Play size={18} weight="fill" />}
              label={t('player.playAll')}
              disabled={!view.songs.length}
              onClick={() => playAllInOrder(view.songs)}
            />
            <HeaderButton
              variant="secondary"
              icon={<Shuffle size={18} />}
              label={t(match ? 'player.shuffle' : 'player.shuffleAll')}
              disabled={!view.songs.length}
              onClick={() => playAllShuffled(view.songs)}
            />
          </>
        )}
      />
      {songs.length > 0 && (
        <LibraryTools query={query} onQuery={setQuery} sort={sort} options={options} onSort={value => setView({ songSort: value })} />
      )}

      <div className="mt-5">
        {songs.length > 0 ? (
          view.songs.length > 0 ? (
            <div className="flex gap-5">
              <div className="min-w-0 flex-1">
                <SongList
                  songs={view.songs}
                  showIndex={false}
                  headings={headings}
                  metaOf={metaOf}
                  listRef={listRef}
                  onTopIndexChange={onTopIndexChange}
                />
              </div>
              <IndexRail letters={view.stops.map(s => s.letter)} activeLetter={letter} onJump={jump} className="-mr-2" />
            </div>
          ) : (
            <EmptyState ruled title={t('library.noMatchTitle')} description={t('library.noMatchDesc')} />
          )
        ) : isError ? (
          /* 出错和「曲库是空的」是两件事：不说明、不给重试，用户只会以为歌没了 */
          <ErrorState retry={() => { void refetch() }} />
        ) : isPending ? (
          <>
            {loaded > 0 && (
              <p className="num mb-3 text-[14px] text-ink-3" role="status">{t('library.reading', { count: loaded })}</p>
            )}
            <SongRowsSkeleton rows={10} />
          </>
        ) : (
          <EmptyState ruled title={t('library.emptyTitle')} description={t('library.emptyDesc')} />
        )}
      </div>
    </div>
  )
}
