/**
 * 今天听什么：各音源的每日推荐和按本地收听习惯挑的歌合成一份，每位歌手先只放一首。
 * 想换就在这里点「换一批」；完整的一份（60 首、可按来源筛）在推荐页。
 */

import { useMemo } from 'react'
import { ArrowsClockwise, Play } from '@phosphor-icons/react'
import { Link } from 'react-router-dom'
import { SongList } from '@/components/music/SongList'
import { SourceBadge } from '@/components/sources/SourceBadge'
import { GroupStateRows, useRetrySourceGroup } from '@/components/sources/SourceShelves'
import { interleaveRecommendations } from '@/hooks/useSourceQueries'
import { useMergedRecommendations } from '@/hooks/useMergedRecommendations'
import { onePerArtist } from '@/services/homeShelves'
import { playAllInOrder } from '@/utils/playActions'
import { useTvMode } from '@/lib/tv'
import { cn } from '@/lib/utils'
import { useT } from '@/i18n'

const POOL = 60
const SHOWN = 12
/** 遥控器一格一格往下走，十几首歌之后才轮到书架太远了 */
const SHOWN_TV = 6

export function TodaySongs() {
  const { t } = useT()
  const tv = useTvMode()
  const retry = useRetrySourceGroup()
  const { grouped, newBatch, failed, loading, auth, isFetching } = useMergedRecommendations(POOL)
  const songs = useMemo(
    () => onePerArtist(interleaveRecommendations(grouped, POOL), tv ? SHOWN_TV : SHOWN),
    [grouped, tv]
  )

  // 一个源都没成、也没有要说明的失败/过期时才整节不渲染
  if (!songs.length && !failed.length && !loading.length && !auth.length) return null
  const mixed = grouped.length > 1

  return (
    <section aria-labelledby="home-today">
      <div className="section-head flex-wrap">
        <h2 id="home-today" className="flex-none">{t('sources.dailyMix')}</h2>
        <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-1 regular:ml-auto regular:w-auto regular:justify-end">
          {mixed && grouped.map(g => g.serverId && <SourceBadge key={g.serverId} serverId={g.serverId} withName />)}
          <button className="more -my-3 inline-flex items-center gap-1.5 py-3 disabled:opacity-60" onClick={newBatch} disabled={isFetching}>
            <ArrowsClockwise size={15} weight="bold" className={cn(isFetching && 'animate-spin motion-reduce:animate-none')} />
            {t('action.newBatch')}
          </button>
          <button className="more -my-3 inline-flex items-center gap-1.5 py-3" onClick={() => playAllInOrder(songs, 0)}>
            <Play size={14} weight="fill" />
            {t('player.playAll')}
          </button>
          <Link className="more -my-3 py-3" to="/recommendations">{t('action.viewAll')}</Link>
        </div>
      </div>
      <SongList
        songs={songs}
        showIndex={false}
        selectable={false}
        compact
        sourceBadge={mixed}
        className={tv ? undefined : 'grid gap-x-4 grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))]'}
      />
      <GroupStateRows failed={failed} loading={loading} auth={auth} showLoading={!songs.length} retry={retry} family="recommend-songs" />
    </section>
  )
}
