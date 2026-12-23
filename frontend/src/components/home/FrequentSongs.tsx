/** 你常听的歌：一排封面，点一下就放。全部来自本地收听记录，先核对文件还在不在。 */

import { useQuery } from '@tanstack/react-query'
import { Play } from '@phosphor-icons/react'
import { CoverCard, CoverShelf } from '@/components/common/CoverCard'
import { AlbumShelf, SongCover } from '@/components/music/AlbumShelf'
import { useHistoryScope } from '@/store/serverStore'
import { readListeningEvents } from '@/services/listeningHistory'
import { frequentSongs } from '@/services/homeShelves'
import { keepPlayable } from '@/services/songFiles'
import { playAllInOrder, playListFrom } from '@/utils/playActions'
import { spaceCJK } from '@/utils/cjkTypography'
import { useT } from '@/i18n'

const SHOWN = 14
/** 多挑几首来核对，文件没了的剔掉还够数 */
const CANDIDATES = 24

export function FrequentSongs() {
  const { t } = useT()
  const historyScope = useHistoryScope()
  const { data: entries, isPending } = useQuery({
    queryKey: ['frequent-songs', ...historyScope],
    queryFn: () => keepPlayable(frequentSongs(readListeningEvents(historyScope), CANDIDATES), e => e.song, SHOWN),
    staleTime: 10 * 60 * 1000,
    networkMode: 'always',
  })

  if (isPending) return null
  // 这台设备上还没有收听记录：用服务器记的最常播放专辑顶上
  if (!entries?.length) return <AlbumShelf type="frequent" label={t('section.mostPlayed')} limit={12} />

  const songs = entries.map(e => e.song)
  return (
    <section aria-labelledby="home-frequent">
      <div className="section-head">
        <h2 id="home-frequent">{t('home.frequentSongs')}</h2>
        <button className="more -my-3 inline-flex items-center gap-1.5 py-3" onClick={() => playAllInOrder(songs, 0)}>
          <Play size={14} weight="fill" />
          {t('player.playAll')}
        </button>
      </div>
      <CoverShelf>
        {entries.map((entry, index) => (
          <CoverCard
            key={entry.key}
            aria-label={t('album.playLabel', { name: entry.song.title })}
            onClick={() => playListFrom(songs, index)}
            tile={<SongCover song={entry.song} size={300} />}
            title={spaceCJK(entry.song.title)}
            meta={spaceCJK(entry.song.artist) || t('artist.unknown')}
          />
        ))}
      </CoverShelf>
    </section>
  )
}
