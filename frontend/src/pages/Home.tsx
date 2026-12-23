/**
 * 首页
 * 上次停下的那首歌（一按就接着放）｜今天听什么（推荐并在这里，可换一批）｜
 * 最近添加（加入日期可信时）或你常听的歌｜很久没听了｜常听的歌手｜
 * 听到一半的长音频｜服务器上此刻在放｜多源区块
 */

import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { AlbumCoverCard } from '@/components/music/AlbumShelf'
import { CoverShelf } from '@/components/common/CoverCard'
import { RediscoveryShelf } from '@/components/music/RediscoveryShelf'
import { ContinueShelf } from '@/components/music/ContinueShelf'
import { NowPlayingOnServer } from '@/components/music/NowPlayingOnServer'
import { FrequentArtists } from '@/components/home/FrequentArtists'
import { FrequentSongs } from '@/components/home/FrequentSongs'
import { ResumeHero } from '@/components/home/ResumeHero'
import { TodaySongs } from '@/components/home/TodaySongs'
import {
  SourceCollections,
  SourceRecommendSheetsRail,
  SourceTopListsRail,
} from '@/components/sources/SourceShelves'
import { TvHero } from '@/components/tv/TvHero'
import { useRecentAlbums } from '@/hooks/useServerQueries'
import { pickFeaturedAlbum } from '@/services/recommendationEngine'
import { recentlyAddedIsMeaningful } from '@/services/homeShelves'
import { findAdapterFor } from '@/api'
import { formatDurationNatural } from '@/utils/formatters'
import type { Album } from '@/api/types'
import { useT } from '@/i18n'
import { useTvMode } from '@/lib/tv'

export default function HomePage() {
  const tv = useTvMode()
  const { data: recentAlbums, isLoading } = useRecentAlbums(20)

  return (
    <div className="pt-2 regular:pt-4">
      {tv ? <TvHomeHero albums={recentAlbums ?? []} /> : <ResumeHero />}
      <TodaySongs />
      {isLoading ? null : recentlyAddedIsMeaningful(recentAlbums ?? [])
        ? <RecentlyAdded albums={recentAlbums ?? []} />
        : <FrequentSongs />}
      <RediscoveryShelf />
      <FrequentArtists />

      {/* 长音轨的断点、服务器上此刻在放（多用户服务器才出现）：没内容就整块不渲染 */}
      <ContinueShelf />
      <NowPlayingOnServer />

      {/* 多源区块：各源歌单入口 / 榜单 / 推荐歌单，只有一个源时都不出现 */}
      <SourceCollections />
      <SourceTopListsRail />
      <SourceRecommendSheetsRail />
    </div>
  )
}

function RecentlyAdded({ albums }: { albums: Album[] }) {
  const { t } = useT()
  return (
    <section aria-labelledby="home-recent">
      <div className="section-head">
        <h2 id="home-recent">{t('section.recentlyAdded')}</h2>
        <Link className="more -my-3 py-3" to="/albums">{t('home.allAlbums')}</Link>
      </div>
      <CoverShelf>
        {albums.slice(0, 14).map(album => (
          <AlbumCoverCard
            key={album.id}
            album={album}
            details={[
              album.songCount ? t('song.trackCount', { count: album.songCount }) : '',
              album.year ? String(album.year) : '',
            ].filter(Boolean)}
          />
        ))}
      </CoverShelf>
    </section>
  )
}

/** 电视：在放的歌，或者还没放歌时的一张专辑（按天轮换）；焦点一进来就在「继续播放」上 */
function TvHomeHero({ albums }: { albums: Album[] }) {
  const { t } = useT()
  const album = useMemo(() => pickFeaturedAlbum(albums), [albums])
  const coverUrl = album?.coverArt
    ? (findAdapterFor(album.serverId)?.getCoverUrl(album.coverArt, 600) ?? undefined)
    : undefined
  const meta = album
    ? [
        album.songCount ? t('song.trackCount', { count: album.songCount }) : '',
        album.duration ? formatDurationNatural(album.duration) : '',
        album.year ? String(album.year) : '',
        album.genre ?? '',
      ].filter(Boolean)
    : []
  return <TvHero album={album ?? undefined} albumCoverUrl={coverUrl} albumMeta={meta} />
}
