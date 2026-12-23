/** 常听的歌手：一排圆头像。按收听记录排；还没有记录时按画像给的顺序（专辑多的在前）。 */

import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { CoverShelf } from '@/components/common/CoverCard'
import { ArtistCard } from '@/components/music/ArtistCard'
import { useArtists } from '@/hooks/useServerQueries'
import { usePersonalizedRecommendations } from '@/hooks/usePersonalizedRecommendations'
import { useHistoryScope } from '@/store/serverStore'
import { readListeningEvents } from '@/services/listeningHistory'
import { rankArtistsByAffinity } from '@/services/recommendationEngine'
import { computeListeningStats } from '@/services/listeningStats'
import { artistKey } from '@/utils/songIdentity'
import { useT } from '@/i18n'

const SHOWN = 12

export function FrequentArtists() {
  const { t } = useT()
  const historyScope = useHistoryScope()
  const { profile } = usePersonalizedRecommendations(20)
  const { data: artists } = useArtists()
  const ranked = useMemo(() => {
    const heard = new Map(
      (computeListeningStats(readListeningEvents(historyScope), 'all', Date.now(), Infinity)?.topArtists ?? [])
        .map(entry => [artistKey(entry.title), entry])
    )
    // 「G.E.M.邓紫棋」和「G.E.M. 邓紫棋」是同一个人，只摆一次
    const seen = new Set<string>()
    return rankArtistsByAffinity(artists ?? [], profile)
      .filter(artist => {
        const key = artistKey(artist.name)
        return !seen.has(key) && !!seen.add(key)
      })
      .slice(0, SHOWN)
      .map(artist => ({ artist, heard: heard.get(artistKey(artist.name)) }))
  }, [artists, profile, historyScope])

  if (!ranked.length) return null
  return (
    <section aria-labelledby="home-artists">
      <div className="section-head">
        <h2 id="home-artists">{t('home.frequentArtists')}</h2>
        <Link className="more -my-3 py-3" to="/artists">{t('home.allArtists')}</Link>
      </div>
      <CoverShelf className="[&>*]:!w-[112px] regular:[&>*]:!w-[124px]">
        {ranked.map(({ artist, heard }) => (
          <ArtistCard
            key={artist.id}
            artist={artist}
            {...(heard ? { meta: t('home.artistPlays', { count: heard.count }), coverSong: heard.song } : {})}
          />
        ))}
      </CoverShelf>
    </section>
  )
}
