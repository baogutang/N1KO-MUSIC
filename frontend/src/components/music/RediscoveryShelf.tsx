/**
 * 很久没听了。
 *
 * 推荐负责「你可能喜欢什么」，这一块负责另一件事：你**已经**喜欢过的东西
 * 正在从手边消失。三种来路混成一份：往年的今天前后听过的、曾经反复听后来很久没碰的、
 * 只听过一次就再没打开的；每首后面写着是哪一种（「3 个月没听了」）。
 * 一首都挑不出来就整块不出现。
 */

import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Play } from '@phosphor-icons/react'
import { SongList } from '@/components/music/SongList'
import { useHistoryScope } from '@/store/serverStore'
import { readListeningEvents } from '@/services/listeningHistory'
import { buildRediscovery, mixRediscovery, type RediscoveryEntry } from '@/services/rediscovery'
import { keepPlayable } from '@/services/songFiles'
import { playAllInOrder } from '@/utils/playActions'
import { useT } from '@/i18n'
import { useTvMode } from '@/lib/tv'

const SHOWN = 6
/** 多挑几首来核对，文件没了的剔掉还够数 */
const CANDIDATES = 18

/**
 * 歌全部来自本地收听记录，文件可能早就不在音乐服务器上了：
 * 逐首核对过再端出来，不让用户点了才发现放不出来。
 */
function loadRediscovery(historyScope: readonly string[]): Promise<RediscoveryEntry[]> {
  const all = buildRediscovery(readListeningEvents(historyScope), Date.now(), CANDIDATES)
  return keepPlayable(mixRediscovery(all, CANDIDATES), entry => entry.song, SHOWN)
}

export function RediscoveryShelf() {
  const { t } = useT()
  const tv = useTvMode()

  /* 口径（阶段 5 / F15）：全源历史——重听的对象不分来源 */
  const historyScope = useHistoryScope()
  const { data: entries } = useQuery({
    queryKey: ['rediscovery', ...historyScope],
    queryFn: () => loadRediscovery(historyScope),
    staleTime: 10 * 60 * 1000,
    // 断网也要能列出来：核对不了的一律放行
    networkMode: 'always',
  })
  const note = useCallback((_: unknown, index: number) => entries?.[index]?.note, [entries])
  if (!entries?.length) return null
  const songs = entries.map(entry => entry.song)

  return (
    <section aria-labelledby="home-rediscovery">
      <div className="section-head">
        <h2 id="home-rediscovery">{t('home.longUnplayed')}</h2>
        <button className="more -my-3 inline-flex items-center gap-1.5 py-3" onClick={() => playAllInOrder(songs, 0)}>
          <Play size={14} weight="fill" />
          {t('player.playAll')}
        </button>
      </div>
      <SongList
        songs={songs}
        showIndex={false}
        selectable={false}
        compact
        noteOf={note}
        className={tv ? undefined : 'grid gap-x-4 grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))]'}
      />
    </section>
  )
}
