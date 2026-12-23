/**
 * 曲库 · 专辑：封面墙，能按名称、歌手、年份排。
 *
 * 两件事让它看起来像一柜唱片而不是一堆单曲：服务器拆成几条的同一张合成一张；
 * 只有一首歌的专辑太多时先收起来，一个开关就能全摆出来。
 */

import { useMemo } from 'react'
import { useAllAlbums } from '@/hooks/useWholeLibrary'
import { useLibrarySource } from '@/hooks/useLibrarySource'
import { AlbumCard } from '@/components/music/AlbumCard'
import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/common/ErrorState'
import { LetterWall } from '@/components/library/LetterWall'
import { LibraryHeader } from '@/components/library/LibraryHeader'
import { LibraryTools, useLibraryFilter } from '@/components/library/LibraryTools'
import { WallSkeleton } from '@/components/library/WallSkeleton'
import { Toggle } from '@/components/settings/primitives'
import {
  addedDatesAreUsable, mergeAlbums, viewAlbums, type AlbumGroup, type AlbumSort,
} from '@/services/libraryIndex'
import { useLibraryViewStore } from '@/store/libraryViewStore'
import { useT } from '@/i18n'

const COLUMN = 148
/** 只有一首歌的专辑超过这个比例，默认先收起来 */
const TOO_MANY_SINGLES = 0.3

const groupKey = (group: AlbumGroup) => group.key

export default function AlbumsPage() {
  const { t } = useT()
  const { source, canBrowse, serverId } = useLibrarySource()
  const { data, isPending, isError, refetch } = useAllAlbums(serverId, { enabled: canBrowse })
  const { query, setQuery, match } = useLibraryFilter()
  const { albumSort, showSingles, setView } = useLibraryViewStore()

  const groups = useMemo(() => mergeAlbums(data ?? []), [data])
  const fuller = useMemo(() => groups.filter(g => g.songCount !== 1), [groups])
  const singles = groups.length - fuller.length
  const withSingles = showSingles ?? (singles <= groups.length * TOO_MANY_SINGLES || !fuller.length)
  // 打字找的时候不藏：名字打对了却说没有，比多出几张更糟
  const shown = withSingles || match ? groups : fuller

  const datesUsable = useMemo(() => addedDatesAreUsable(groups.map(g => g.album.addedAt)), [groups])
  const sort: AlbumSort = albumSort && (albumSort !== 'added' || datesUsable)
    ? albumSort
    : datesUsable ? 'added' : 'name'
  const sections = useMemo(() => viewAlbums(shown, sort, match), [shown, sort, match])
  // 收起来的那些另有开关写着张数，这里只数摆出来的
  const count = sections.reduce((sum, s) => sum + s.items.length, 0)

  const options: Array<{ value: AlbumSort; label: string }> = [
    ...(datesUsable ? [{ value: 'added' as const, label: t('library.sortAdded') }] : []),
    { value: 'name', label: t('library.sortName') },
    { value: 'artist', label: t('library.sortArtist') },
    { value: 'year', label: t('library.sortYear') },
  ]

  return (
    <div className="pt-2 regular:pt-4">
      <LibraryHeader
        segment="albums"
        source={source}
        count={groups.length ? t('library.albumsCount', { count }) : undefined}
      />
      {groups.length > 0 && (
        <LibraryTools query={query} onQuery={setQuery} sort={sort} options={options} onSort={value => setView({ albumSort: value })}>
          {singles > 0 && fuller.length > 0 && !match && (
            /* 开关自己带着名字给读屏听，点旁边的字也能切 */
            <div className="flex min-h-11 items-center gap-2.5">
              <Toggle
                checked={withSingles}
                onChange={checked => setView({ showSingles: checked })}
                label={t('library.showSingles', { count: singles })}
              />
              <span aria-hidden="true" className="num cursor-pointer text-[14px] font-medium text-ink-2" onClick={() => setView({ showSingles: !withSingles })}>
                {t('library.showSingles', { count: singles })}
              </span>
            </div>
          )}
        </LibraryTools>
      )}
      <div className="mt-6">
        {!canBrowse ? (
          <EmptyState mascot="maodou-wave" ruled title={t('sources.noBrowseTitle')} description={t('sources.noBrowseDesc')} />
        ) : groups.length > 0 ? (
          sections.length > 0 ? (
            <LetterWall
              // 换了排法从头画：段落全变了，留着旧的「已经画过」没有意义
              key={sort}
              sections={sections}
              keyOf={groupKey}
              minColumn={COLUMN}
              gapX={20}
              gapY={28}
              caption={52}
              render={group => <AlbumCard album={group.album} />}
            />
          ) : (
            <EmptyState ruled title={t('library.noMatchTitle')} description={t('library.noMatchDesc')} />
          )
        ) : isError ? (
          <ErrorState retry={() => { void refetch() }} />
        ) : isPending ? (
          <WallSkeleton minColumn={COLUMN} />
        ) : (
          <EmptyState ruled title={t('library.emptyTitle')} description={t('library.emptyDesc')} />
        )}
      </div>
    </div>
  )
}
