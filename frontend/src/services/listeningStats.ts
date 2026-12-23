/**
 * 收听统计计算（「我的听歌」页用）。
 *
 * 与界面分开，一是便于测试，二是历史迁到 IndexedDB 后保留窗口大幅变长
 * （上限 2 万条），统计口径与时间范围需要能明确表达。
 */

import { isPlay, isQualifiedListeningEvent, type ListeningEvent } from '@/services/listeningHistory'
import type { Song } from '@/api/types'
import { t } from '@/i18n'

/** 统计时间范围：最近 N 天，或全部历史 */
export type StatsRange = 7 | 30 | 180 | 'all'

/** 按月画的图最多这么多根柱；更早的只算进总数 */
const MAX_MONTHLY_BUCKETS = 12

export interface RankedEntry {
  key: string
  title: string
  subtitle?: string
  count: number
  /** 这一项里最近听的那首：封面、跳转、播放都从它取 */
  song: Song
}

export interface TimeBucket {
  start: number
  /** 一根柱代表一天还是一个月 */
  unit: 'day' | 'month'
  seconds: number
}

export interface ListeningStats {
  /** 达到 scrobble 阈值的有效播放次数 */
  plays: number
  /** 实际收听秒数，包含被跳过的部分（这段时间确实被花掉了） */
  listenedSeconds: number
  uniqueSongs: number
  uniqueArtists: number
  uniqueAlbums: number
  /** 完整听完的占比（0–1），分母为范围内全部收听事件 */
  completionRate: number
  /** 刚开头就被跳过的占比（0–1） */
  skipRate: number
  /** 有有效播放的天数 */
  activeDays: number
  /** 按活跃天平均的收听秒数（不是按范围天数平均，避免长期不听把均值摊平） */
  dailyAverageSeconds: number
  /** 重复收听占比：有效播放中非首次听到该曲目的比例 */
  repeatRate: number
  topSongs: RankedEntry[]
  topArtists: RankedEntry[]
  topAlbums: RankedEntry[]
  /** 收听时长按时间分桶：7 / 30 天按天，更长的按月 */
  timeline: TimeBucket[]
  /** 24 项，按本地小时统计的有效播放次数 */
  hourly: number[]
  /** 收听最集中的本地小时；无数据时为 null */
  peakHour: number | null
}

/** 本地零点，作为按天分桶的边界（用 UTC 零点会把当天的播放记到前一天） */
export function startOfLocalDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** 某个范围从什么时候算起；'all' 没有起点 */
export function rangeStart(range: StatsRange, now = Date.now()): number {
  if (range === 'all') return -Infinity
  const day = new Date(startOfLocalDay(now))
  // 按日历退，不按毫秒退：跨夏令时那天只有 23 或 25 小时
  day.setDate(day.getDate() - (range - 1))
  return day.getTime()
}

/** 事件按时间新到旧读入，先见到的就是最近那次 */
function tally(source: Map<string, { count: number; song: Song }>, key: string, song: Song): void {
  const existing = source.get(key)
  if (existing) existing.count++
  else source.set(key, { count: 1, song })
}

function rank(
  source: Map<string, { count: number; song: Song }>,
  text: (song: Song) => { title: string; subtitle?: string },
  limit: number
): RankedEntry[] {
  return Array.from(source.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, limit)
    .map(([key, item]) => ({ key, ...text(item.song), count: item.count, song: item.song }))
}

function buildTimeline(scoped: ListeningEvent[], range: StatsRange, now: number): TimeBucket[] {
  const buckets: TimeBucket[] = []
  if (range === 7 || range === 30) {
    const first = new Date(rangeStart(range, now))
    for (let i = 0; i < range; i++) {
      buckets.push({ start: new Date(first.getFullYear(), first.getMonth(), first.getDate() + i).getTime(), unit: 'day', seconds: 0 })
    }
  } else {
    const today = new Date(now)
    const earliest = new Date(range === 'all' ? Math.min(...scoped.map(e => e.endedAt)) : rangeStart(range, now))
    const span = (today.getFullYear() - earliest.getFullYear()) * 12 + today.getMonth() - earliest.getMonth() + 1
    const count = Math.min(MAX_MONTHLY_BUCKETS, Math.max(1, span))
    for (let i = count - 1; i >= 0; i--) {
      buckets.push({ start: new Date(today.getFullYear(), today.getMonth() - i, 1).getTime(), unit: 'month', seconds: 0 })
    }
  }
  for (const event of scoped) {
    // 从后往前找：第一根起点不晚于它的柱就是它的
    for (let i = buckets.length - 1; i >= 0; i--) {
      if (event.endedAt < buckets[i].start) continue
      buckets[i].seconds += event.listenedSeconds
      break
    }
  }
  return buckets
}

export function computeListeningStats(
  events: ListeningEvent[],
  range: StatsRange = 7,
  now = Date.now(),
  topLimit = 5
): ListeningStats | null {
  const from = rangeStart(range, now)
  const scoped = events.filter(event => event.endedAt >= from)
  if (!scoped.length) return null

  const qualified = scoped.filter(isQualifiedListeningEvent)

  const songs = new Map<string, { count: number; song: Song }>()
  const artists = new Map<string, { count: number; song: Song }>()
  const albums = new Map<string, { count: number; song: Song }>()
  const activeDays = new Set<number>()
  const hourly = Array.from({ length: 24 }, () => 0)

  for (const event of qualified) {
    tally(songs, `${event.serverId}:${event.song.id}`, event.song)
    tally(artists, event.song.artist || t('artist.unknown'), event.song)
    if (event.song.album) tally(albums, event.song.albumId ?? event.song.album, event.song)

    activeDays.add(startOfLocalDay(event.endedAt))
    hourly[new Date(event.endedAt).getHours()]++
  }

  const listenedSeconds = scoped.reduce((sum, event) => sum + event.listenedSeconds, 0)
  // 口径统一（F15）：isPlay = completed 或达到阈值，拖到结尾也算
  const completed = scoped.filter(isPlay).length
  const skipped = scoped.filter(event => event.outcome === 'skipped').length

  const peakPlays = Math.max(...hourly)
  const peakHour = peakPlays > 0 ? hourly.indexOf(peakPlays) : null

  return {
    plays: qualified.length,
    listenedSeconds,
    uniqueSongs: songs.size,
    uniqueArtists: artists.size,
    uniqueAlbums: albums.size,
    completionRate: completed / scoped.length,
    skipRate: skipped / scoped.length,
    activeDays: activeDays.size,
    dailyAverageSeconds: activeDays.size ? Math.round(listenedSeconds / activeDays.size) : 0,
    repeatRate: qualified.length ? (qualified.length - songs.size) / qualified.length : 0,
    topSongs: rank(songs, song => ({ title: song.title, subtitle: song.artist }), topLimit),
    topArtists: rank(artists, song => ({ title: song.artist || t('artist.unknown') }), topLimit),
    topAlbums: rank(albums, song => ({ title: song.album, subtitle: song.artist }), topLimit),
    timeline: buildTimeline(scoped, range, now),
    hourly,
    peakHour,
  }
}

/** 把 0–1 的比例格式化为整数百分比 */
export function formatRate(rate: number): string {
  return `${Math.round(rate * 100)}%`
}

/** 把小时格式化为易读时段，例如 21 → 21:00–22:00 */
export function formatHourRange(hour: number): string {
  const next = (hour + 1) % 24
  return `${String(hour).padStart(2, '0')}:00–${String(next).padStart(2, '0')}:00`
}
