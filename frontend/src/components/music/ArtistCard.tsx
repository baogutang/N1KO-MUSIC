/**
 * 歌手卡片组件
 * 圆形头像（歌手语境惯例，全站统一）+ 居中的歌手名 + 专辑数，外壳是 CoverCard。
 * 用 memo 包住：歌手墙一次摆上千位，过滤框每敲一下分组都重建，
 * 而每张卡的 props（artist 对象）是稳定的，没必要跟着全部重渲染。
 */

import { memo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ImageWithFallback } from '@/components/common/ImageWithFallback'
import { CoverCard } from '@/components/common/CoverCard'
import { SongCover } from '@/components/music/AlbumShelf'
import { findAdapterFor } from '@/api'
import type { Artist, Song } from '@/api/types'
import { spaceCJK } from '@/utils/cjkTypography'
import { useT } from '@/i18n'
import { detailPath } from '@/utils/detailPath'

interface ArtistCardProps {
  artist: Artist
  /** 名字下面那行；不给就写专辑数 */
  meta?: string
  /** 服务器没有这位歌手的照片时，用这首歌的封面顶上 */
  coverSong?: Song
  className?: string
}

export const ArtistCard = memo(function ArtistCard({ artist, meta, coverSong, className }: ArtistCardProps) {
  const { t } = useT()
  const navigate = useNavigate()

  const imageUrl = artist.artistImageUrl ||
    (artist.coverArt
      ? (findAdapterFor(artist.serverId)?.getCoverUrl(artist.coverArt, 300) ?? undefined)
      : undefined)

  /* 外壳收敛到 CoverCard（round：歌手语境的圆形头像），居中图注 */
  return (
    <CoverCard
      round
      centered
      className={className}
      aria-label={artist.name}
      onClick={() => navigate(detailPath('artists', artist.id, artist.serverId))}
      tile={
        <ImageWithFallback
          src={imageUrl}
          alt={artist.name}
          fallbackType="artist"
          className="h-full w-full object-cover"
          customCoverParams={{ type: 'artist', artist: artist.name }}
          whenMissing={coverSong ? <SongCover song={coverSong} size={300} /> : undefined}
        />
      }
      title={spaceCJK(artist.name)}
      {...(meta !== undefined || artist.albumCount !== undefined
        ? { meta: <span className="num">{meta ?? t('artist.albumCountShort', { count: artist.albumCount ?? 0 })}</span> }
        : {})}
    />
  )
})
