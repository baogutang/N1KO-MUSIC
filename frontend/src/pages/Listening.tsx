/**
 * 我的听歌：听了多久、听得最多的、最近放过的、什么时候听、口味画像。
 *
 * 以前是「最近播放」「听歌统计」「本期」三个入口，数据是同一份收听记录，
 * 找东西得先猜它在哪一页。现在一页从上到下说完：范围只管统计，最近放过的不受它影响。
 * 口径见 services/listeningStats 与 services/listeningHighlights。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Play, Trash } from '@phosphor-icons/react'
import type { Song } from '@/api/types'
import { findAdapterFor } from '@/api'
import { useHistoryScope } from '@/store/serverStore'
import { HISTORY_UPDATED_EVENT } from '@/services/storageKeys'
import { clearListeningEvents, readListeningEvents, type ListeningEvent } from '@/services/listeningHistory'
import {
  computeListeningStats, formatHourRange, formatRate,
  type ListeningStats, type RankedEntry, type StatsRange, type TimeBucket,
} from '@/services/listeningStats'
import { buildHighlights } from '@/services/listeningHighlights'
import { startRadio } from '@/services/radio'
import { keepPlayable } from '@/services/songFiles'
import { fileKey, liveMissingKeys, useMissingFilesStore } from '@/store/missingFilesStore'
import { SongList } from '@/components/music/SongList'
import { TasteProfile } from '@/components/music/TasteProfile'
import { EmptyState } from '@/components/common/EmptyState'
import { ImageWithFallback } from '@/components/common/ImageWithFallback'
import { SegmentedPill } from '@/components/settings/primitives'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDurationNatural } from '@/utils/formatters'
import { playAllInOrder } from '@/utils/playActions'
import { detailPath } from '@/utils/detailPath'
import { spaceCJK } from '@/utils/cjkTypography'
import { getLocale, useT } from '@/i18n'
import { cn } from '@/lib/utils'

/** 最近放过的先摆这么多，点「更早的记录」再一页一页往下接 */
const RECENT_PREVIEW = 12
/** 保留上限有 2 万条，一次全画会卡死 */
const PAGE_SIZE = 150
const TOP_SONGS = 9
const TOP_OTHERS = 5
/** 打开页面时向服务器核对文件的歌数上限：眼前看得到的这些 */
const CHECK_LIMIT = 40

const RANGES: Array<{ value: StatsRange; labelKey: string }> = [
  { value: 7, labelKey: 'stats.range7' },
  { value: 30, labelKey: 'stats.range30' },
  { value: 180, labelKey: 'stats.range180' },
  { value: 'all', labelKey: 'stats.rangeAll' },
]

/** 选过的范围在这次运行里记着：点进一张专辑再返回，还是刚才那个范围 */
let lastRange: StatsRange = 30

function useListeningEvents(scope: string[]) {
  const [events, setEvents] = useState<ListeningEvent[]>(() => readListeningEvents(scope))
  useEffect(() => {
    const refresh = () => setEvents(readListeningEvents(scope))
    refresh()
    const onUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ serverId?: string }>).detail
      // 范围内任何一个音源写入都要刷新：只认主库的话，在网易云听完一首这一页不会动
      if (!detail?.serverId || scope.includes(detail.serverId)) refresh()
    }
    window.addEventListener(HISTORY_UPDATED_EVENT, onUpdate)
    return () => window.removeEventListener(HISTORY_UPDATED_EVENT, onUpdate)
  }, [scope])
  return [events, setEvents] as const
}

/** 展开到第几条：按历史条目记，点进别处再返回不用重新翻 */
function useVisibleCount(scope: string[]) {
  const locationKey = useLocation().key
  const [count, setCount] = useState<number>(() => {
    const saved = window.history.state?.mspHistoryDepth as { key?: string; count?: number } | undefined
    return saved?.key === locationKey && saved.count && saved.count > RECENT_PREVIEW ? saved.count : RECENT_PREVIEW
  })
  // 换服务器才收回去；挂载那次不算，否则刚恢复的深度当场被冲掉
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    setCount(RECENT_PREVIEW)
  }, [scope])
  useEffect(() => {
    try {
      window.history.replaceState({
        ...window.history.state,
        mspHistoryDepth: { key: locationKey, count },
      }, '')
    } catch { /* 记不下就算了，返回时从头显示 */ }
  }, [locationKey, count])
  const more = useCallback(() => setCount(c => (c < PAGE_SIZE ? PAGE_SIZE : c + PAGE_SIZE)), [])
  return [count, more] as const
}

const timeOfDay = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 「12 小时 30 分钟」拆成大数字 + 小单位；句子仍由词条给，这里只按数字切开 */
function Figure({ text, unitClassName }: { text: string; unitClassName: string }) {
  return (
    <>
      {text.split(/(\d+)/).map((part, i) => {
        if (/^\d+$/.test(part)) return <span key={i}>{part}</span>
        const unit = part.trim()
        return unit && (
          <span key={i} className={cn('mx-1 font-ui tracking-normal text-ink-3', unitClassName)}>{unit}</span>
        )
      })}
    </>
  )
}

function bucketLabel(bucket: TimeBucket, total: number): string {
  const date = new Date(bucket.start)
  if (bucket.unit === 'month') return new Intl.DateTimeFormat(getLocale(), { month: 'short' }).format(date)
  if (total <= 7) return new Intl.DateTimeFormat(getLocale(), { weekday: 'short' }).format(date)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

/** 每天 / 每月听了多久：最多的那根写出数字，其余指上去才出 */
function TimelineBars({ timeline }: { timeline: TimeBucket[] }) {
  const { t } = useT()
  const max = Math.max(...timeline.map(b => b.seconds), 1)
  const dense = timeline.length > 12
  const spoken = timeline.filter(b => b.seconds > 0)
    .map(b => t('stats.barTime', { label: bucketLabel(b, 99), time: formatDurationNatural(b.seconds) }))
    .join(t('common.listSeparator'))
  return (
    <div className="flex items-end gap-1 pt-7 regular:gap-1.5" role="img" aria-label={spoken}>
      {timeline.map((bucket, i) => {
        const isPeak = bucket.seconds === max
        const label = bucketLabel(bucket, timeline.length)
        // 逐日标签挤在一起时，从最后一天往回每隔 7 天标一个
        const showLabel = !dense || (timeline.length - 1 - i) % 7 === 0
        const nearEnd = i > timeline.length * 0.8
        const nearStart = i < timeline.length * 0.2
        return (
          <div key={bucket.start} className="group relative flex min-w-0 flex-1 flex-col items-center"
            title={t('stats.barTime', { label, time: formatDurationNatural(bucket.seconds) })}
          >
            <div className="relative flex h-28 w-full max-w-[36px] items-end">
              <div
                className={cn('w-full rounded-t-[6px] rounded-b-[2px]', isPeak ? 'bg-leaf' : 'bg-leaf/30')}
                style={{ height: `max(3px, ${(bucket.seconds / max) * 100}%)` }}
              />
              {bucket.seconds > 0 && (
                <span
                  className={cn(
                    'num pointer-events-none absolute whitespace-nowrap pb-1.5 text-[12px] font-semibold',
                    nearEnd ? 'right-0' : nearStart ? 'left-0' : 'left-1/2 -translate-x-1/2',
                    isPeak ? 'text-leaf' : 'text-ink-2 opacity-0 transition-opacity duration-2 group-hover:opacity-100'
                  )}
                  style={{ bottom: `${(bucket.seconds / max) * 100}%` }}
                >
                  {formatDurationNatural(bucket.seconds)}
                </span>
              )}
            </div>
            <span className={cn('num mt-2 h-4 whitespace-nowrap text-[12px] text-ink-3', dense && i === timeline.length - 1 && 'self-end')}>{showLabel ? label : ''}</span>
          </div>
        )
      })}
    </div>
  )
}

/** 一天里什么时候听 */
function HourBars({ stats }: { stats: ListeningStats }) {
  const { t } = useT()
  const max = Math.max(...stats.hourly, 1)
  return (
    <div className="flex items-end gap-1">
      {stats.hourly.map((plays, hour) => (
        <div key={hour} className="flex min-w-0 flex-1 flex-col items-center">
          <div
            className="flex h-20 w-full max-w-[14px] items-end"
            title={t('stats.barTooltip', { label: formatHourRange(hour), count: plays })}
          >
            <div
              className={cn('w-full rounded-t-[4px] rounded-b-[2px]', plays > 0 && hour === stats.peakHour ? 'bg-leaf' : 'bg-leaf/30')}
              style={{ height: `max(2px, ${(plays / max) * 100}%)` }}
            />
          </div>
          <span className="num mt-2 h-4 text-[12px] text-ink-3">
            {hour % 6 === 0 ? String(hour).padStart(2, '0') : ''}
          </span>
        </div>
      ))}
    </div>
  )
}

/** 常听的歌手 / 专辑：点得进去的一列 */
function RankedList({ kind, title, items }: { kind: 'artists' | 'albums'; title: string; items: RankedEntry[] }) {
  const { t } = useT()
  const navigate = useNavigate()
  if (!items.length) return null
  return (
    <section className="min-w-0">
      <div className="section-head"><h2>{title}</h2></div>
      <ul className="-mx-3">
        {items.map(item => {
          const { song } = item
          const path = detailPath(kind, kind === 'artists' ? song.artistId : song.albumId, song.serverId)
          const cover = kind === 'albums' && song.coverArt
            ? findAdapterFor(song.serverId)?.getCoverUrl(song.coverArt, 64) ?? undefined
            : undefined
          return (
            <li key={item.key}>
              <button type="button" className="song-row w-full text-left" disabled={!path} onClick={() => navigate(path)}>
                <span className={cn('cover-frame h-11 w-11 flex-none', kind === 'artists' ? 'rounded-full' : 'rounded-[9px]')}>
                  <ImageWithFallback
                    src={cover}
                    alt=""
                    fallbackType={kind === 'artists' ? 'artist' : 'album'}
                    className="h-full w-full object-cover"
                    customCoverParams={kind === 'artists'
                      ? { type: 'artist', artist: item.title }
                      : { type: 'album', artist: song.artist, album: song.album }}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-ink">{spaceCJK(item.title)}</span>
                  {item.subtitle && <span className="mt-0.5 block truncate text-[13.5px] text-ink-3">{spaceCJK(item.subtitle)}</span>}
                </span>
                <span className="num flex-none text-[13px] text-ink-3">{t('stats.playCount', { count: item.count })}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Fact({ value, label, detail }: { value: React.ReactNode; label: string; detail?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-ink-3">{label}</dt>
      <dd className="mt-1 truncate text-[17px] font-semibold text-ink">{value}</dd>
      {detail && <dd className="num mt-0.5 text-[13px] text-ink-3">{detail}</dd>}
    </div>
  )
}

export default function ListeningPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const scope = useHistoryScope()
  const [events, setEvents] = useListeningEvents(scope)
  const [visibleCount, showMore] = useVisibleCount(scope)
  const [range, setRange] = useState<StatsRange>(lastRange)
  const [confirmClear, setConfirmClear] = useState(false)

  const stats = useMemo(() => computeListeningStats(events, range, Date.now(), TOP_SONGS), [events, range])
  const { highlights, newArtists } = useMemo(() => buildHighlights(events, range), [events, range])
  const topSongs = useMemo(() => stats?.topSongs.map(item => item.song) ?? [], [stats])
  const topNote = useCallback(
    (_: Song, i: number) => stats && t('stats.playCount', { count: stats.topSongs[i]?.count ?? 0 }) || undefined,
    [stats, t]
  )

  const visible = useMemo(() => events.slice(0, visibleCount), [events, visibleCount])
  const recentSongs = useMemo(() => visible.map(event => event.song), [visible])
  const recentTime = useCallback((_: Song, i: number) => visible[i] && timeOfDay(visible[i].endedAt), [visible])
  const recentNote = useCallback(
    (_: Song, i: number) => (visible[i]?.outcome === 'skipped' ? t('history.skipped') : undefined),
    [visible, t]
  )
  const dayHeadings = useMemo(() => {
    const today = new Date()
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).toDateString()
    const headings = new Map<number, string>()
    let previous = ''
    visible.forEach((event, i) => {
      const date = new Date(event.endedAt)
      const day = date.toDateString()
      if (day === previous) return
      previous = day
      headings.set(i, day === today.toDateString() ? t('history.today')
        : day === yesterday ? t('history.yesterday')
          : date.getFullYear() === today.getFullYear()
            ? t('history.monthDay', { month: date.getMonth() + 1, day: date.getDate() })
            : new Intl.DateTimeFormat(getLocale(), { dateStyle: 'long' }).format(date))
    })
    return headings
  }, [visible, t])

  // 眼前这些歌的文件还在不在：问明白的记进缺失名单，行里据此变灰并写明原因
  useEffect(() => {
    const seen = new Map([...topSongs, ...recentSongs].map(song => [fileKey(song), song]))
    void keepPlayable([...seen.values()].slice(0, CHECK_LIMIT), song => song)
  }, [topSongs, recentSongs])

  const missing = useMissingFilesStore(s => s.missing)
  const playableTop = useMemo(() => {
    const gone = liveMissingKeys(missing)
    return topSongs.filter(song => !gone.has(fileKey(song)))
  }, [topSongs, missing])

  function handleClear() {
    // 列表读的是全部已连接的源，只清主库的话，插件源的记录下一首播完又回来
    for (const serverId of scope) clearListeningEvents(serverId)
    setEvents([])
    setConfirmClear(false)
  }

  const [peakBefore, peakAfter] = t('stats.peakHour').split('{hour}')

  return (
    <div className="pt-2 regular:pt-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-[-0.03em] text-ink regular:text-[44px]">
          {t('nav.listening')}
        </h1>
        {events.length > 0 && (
          <SegmentedPill
            semantics="pressed"
            label={t('stats.rangeLabel')}
            value={String(range)}
            onChange={next => {
              const picked = RANGES.find(r => String(r.value) === next)
              if (picked) { lastRange = picked.value; setRange(picked.value) }
            }}
            options={RANGES.map(r => ({ value: String(r.value), label: t(r.labelKey) }))}
          />
        )}
      </header>

      {events.length === 0 ? (
        <EmptyState
          mascot="maodou-listen"
          title={t('empty.history.title')}
          description={t('empty.history.description')}
        />
      ) : (
        <>
          {stats ? (
            <>
              <section className="mt-8 grid gap-x-12 gap-y-6 regular:grid-cols-[auto_minmax(0,1fr)] regular:items-end">
                <div className="min-w-0">
                  <p className="font-figure text-[60px] leading-none text-ink regular:text-[80px]">
                    <Figure text={formatDurationNatural(stats.listenedSeconds)} unitClassName="text-[19px] font-semibold regular:text-[22px]" />
                  </p>
                  <p className="num mt-4 text-[15px] text-ink-2">
                    {t('listening.summary', {
                      plays: stats.plays, songs: stats.uniqueSongs, artists: stats.uniqueArtists, days: stats.activeDays,
                    })}
                  </p>
                </div>
                <TimelineBars timeline={stats.timeline} />
              </section>

              {topSongs.length > 0 && (
                <section>
                  <div className="section-head">
                    <h2>{t('listening.topSongs')}</h2>
                    {playableTop.length > 0 && (
                      <button className="more -my-3 inline-flex items-center gap-1.5 py-3" onClick={() => playAllInOrder(playableTop)}>
                        <Play size={13} weight="fill" />
                        {t('player.playAll')}
                      </button>
                    )}
                  </div>
                  <SongList
                    songs={topSongs}
                    showIndex={false}
                    selectable={false}
                    compact
                    noteOf={topNote}
                    className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-x-4"
                  />
                </section>
              )}
            </>
          ) : (
            <EmptyState
              mascot="maodou-listen"
              title={t('empty.stats.title')}
              description={t('empty.stats.description')}
              className="py-10"
            />
          )}

          <section aria-labelledby="listening-recent">
            <div className="section-head">
              <h2 id="listening-recent">{t('listening.recent')}</h2>
              <button className="more -my-3 inline-flex items-center gap-1.5 py-3" onClick={() => setConfirmClear(true)}>
                <Trash size={14} />
                {t('history.clear')}
              </button>
            </div>
            <SongList
              songs={recentSongs}
              showIndex={false}
              selectable={false}
              headings={dayHeadings}
              metaOf={recentTime}
              noteOf={recentNote}
            />
            {visible.length < events.length && (
              <div className="mt-6 flex justify-center">
                <Button variant="secondary" onClick={showMore}>
                  {t('history.loadMore')}
                </Button>
              </div>
            )}
          </section>

          {stats && (
            <>
              <div className="grid gap-x-12 regular:grid-cols-2">
                <RankedList kind="artists" title={t('listening.topArtists')} items={stats.topArtists.slice(0, TOP_OTHERS)} />
                <RankedList kind="albums" title={t('listening.topAlbums')} items={stats.topAlbums.slice(0, TOP_OTHERS)} />
              </div>

              <section>
                <div className="section-head"><h2>{t('listening.habits')}</h2></div>
                <div className="grid gap-x-12 gap-y-8 regular:grid-cols-2">
                  <div>
                    {stats.peakHour !== null && (
                      <p className="mb-5 text-[15px] text-ink-2">
                        {peakBefore}
                        <span className="num font-semibold text-leaf">{formatHourRange(stats.peakHour)}</span>
                        {peakAfter}
                      </p>
                    )}
                    <HourBars stats={stats} />
                  </div>
                  <dl className="grid grid-cols-2 content-start gap-x-6 gap-y-5">
                    {highlights.map(h => (
                      <Fact key={h.label} label={h.label} value={spaceCJK(h.value)} detail={h.detail} />
                    ))}
                    <Fact label={t('stats.dailyAverage')} value={formatDurationNatural(stats.dailyAverageSeconds)} />
                    <Fact label={t('stats.repeatRate')} value={formatRate(stats.repeatRate)} />
                    <Fact label={t('stats.completionRate')} value={formatRate(stats.completionRate)} />
                    <Fact label={t('stats.skipRate')} value={formatRate(stats.skipRate)} />
                  </dl>
                </div>
              </section>

              {newArtists.length > 0 && (
                <section>
                  <div className="section-head">
                    <h2>{t('listening.newArtists')}</h2>
                    {newArtists[0].song.artistId && (
                      <button
                        className="more -my-3 py-3"
                        onClick={() => {
                          const { name, song } = newArtists[0]
                          void startRadio({ kind: 'artist', id: song.artistId, name, serverId: song.serverId })
                        }}
                      >
                        {t('listening.radio', { name: newArtists[0].name })}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {newArtists.map(({ key, name, song }) => (
                      <button
                        key={key}
                        disabled={!song.artistId}
                        onClick={() => navigate(detailPath('artists', song.artistId, song.serverId))}
                        className="press-pop inline-flex min-h-11 items-center rounded-pill bg-fill px-4 text-[15px] font-semibold text-ink-2 hover:bg-fill-2 hover:text-ink"
                      >
                        {spaceCJK(name)}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

          {/* 上面是「你听了什么」，这一栏是推荐据此认为你喜欢什么，而且当场能改 */}
          <TasteProfile />
        </>
      )}

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('history.clearConfirmTitle')}</DialogTitle>
            <DialogDescription>{t('history.clearConfirmDescription')}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setConfirmClear(false)}>{t('action.cancel')}</Button>
            <Button variant="destructive" onClick={handleClear}>{t('action.clear')}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
