/**
 * 曲库 · 歌手：按拼音分段的圆头像墙，右侧字母可以滑着跳。
 * 合唱的歌会让服务器多出「A,B」这样的歌手，两个人都单独在列表里时不再占一格。
 */

import { useMemo } from 'react'
import type { Artist } from '@/api/types'
import { useArtists } from '@/hooks/useServerQueries'
import { useAllSongs } from '@/hooks/useWholeLibrary'
import { useLibrarySource } from '@/hooks/useLibrarySource'
import { ArtistCard } from '@/components/music/ArtistCard'
import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/common/ErrorState'
import { LetterWall } from '@/components/library/LetterWall'
import { LibraryHeader } from '@/components/library/LibraryHeader'
import { LibraryTools, useLibraryFilter } from '@/components/library/LibraryTools'
import { WallSkeleton } from '@/components/library/WallSkeleton'
import { realArtists, songsPerArtist, viewArtists } from '@/services/libraryIndex'
import { artistKey } from '@/utils/songIdentity'
import { useT } from '@/i18n'

/** 圆头像比专辑封面窄：窄屏（右边还有字母）也能排三列 */
const COLUMN = 96

const artistId = (artist: Artist) => artist.id

export default function ArtistsPage() {
  const { t } = useT()
  const { source, canBrowse, serverId } = useLibrarySource()
  const { data, isPending, isError, refetch } = useArtists(serverId, { enabled: canBrowse })
  const { data: songs } = useAllSongs(serverId, { enabled: canBrowse })
  const { query, setQuery, match } = useLibraryFilter()

  const artists = useMemo(() => realArtists(data ?? []), [data])
  const perArtist = useMemo(() => songsPerArtist(songs ?? []), [songs])
  const sections = useMemo(() => viewArtists(artists, match), [artists, match])
  const count = sections.reduce((sum, s) => sum + s.items.length, 0)

  return (
    <div className="pt-2 regular:pt-4">
      <LibraryHeader
        segment="artists"
        source={source}
        count={artists.length ? t('library.artistsCount', { count }) : undefined}
      />
      {artists.length > 0 && <LibraryTools query={query} onQuery={setQuery} />}
      <div className="mt-6">
        {!canBrowse ? (
          <EmptyState mascot="maodou-wave" ruled title={t('sources.noBrowseTitle')} description={t('sources.noBrowseDesc')} />
        ) : artists.length > 0 ? (
          sections.length > 0 ? (
            <LetterWall
              sections={sections}
              keyOf={artistId}
              minColumn={COLUMN}
              gapX={16}
              gapY={24}
              caption={52}
              render={artist => {
                const mine = perArtist.get(artistKey(artist.name))
                return (
                  <ArtistCard
                    artist={artist}
                    meta={mine ? t('song.count', { count: mine.count }) : undefined}
                    coverSong={mine?.song}
                  />
                )
              }}
            />
          ) : (
            <EmptyState ruled title={t('library.noMatchTitle')} description={t('library.noMatchDesc')} />
          )
        ) : isError ? (
          /* 没读到和「一位歌手也没有」是两件事 */
          <ErrorState retry={() => { void refetch() }} />
        ) : isPending ? (
          <WallSkeleton minColumn={COLUMN} round />
        ) : (
          <EmptyState ruled title={t('library.emptyTitle')} description={t('library.emptyDesc')} />
        )}
      </div>
    </div>
  )
}
