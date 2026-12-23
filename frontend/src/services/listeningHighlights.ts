/**
 * 「我的听歌」里那几条值得一提的事：最长的一场、单曲重复最多、听得最久的一天、
 * 陪伴最久的歌手，以及这段时间第一次听到的歌手。
 *
 * 只陈述真实数据：没有依据的那一条直接不出现，不编一句凑数。
 */

import type { ListeningEvent } from '@/services/listeningHistory'
import { isQualifiedListeningEvent } from '@/services/listeningHistory'
import { rangeStart, startOfLocalDay, type StatsRange } from '@/services/listeningStats'
import type { Song } from '@/api/types'
import { artistKey } from '@/utils/songIdentity'
import { formatDurationNatural } from '@/utils/formatters'
import { t } from '@/i18n'

/** 两次收听间隔超过这个值就算两次独立的「一场」 */
const SESSION_GAP_MS = 30 * 60_000
/** 一场、一天、一位歌手，不足这么久就不值得单独拿出来说 */
const MIN_SESSION_SECONDS = 20 * 60
const MIN_TOTAL_SECONDS = 10 * 60
const MIN_REPEATS = 3
const MAX_NEW_ARTISTS = 8

export interface Highlight {
  label: string
  value: string
  detail?: string
}

export interface NewArtist {
  key: string
  name: string
  count: number
  /** 这段时间里最近听的那首：跳转与封面从它取 */
  song: Song
}

export interface ListeningHighlights {
  highlights: Highlight[]
  newArtists: NewArtist[]
}

function longestSession(sorted: ListeningEvent[]): number {
  let best = 0
  let start = sorted[0].startedAt
  let end = sorted[0].endedAt
  for (const event of sorted.slice(1)) {
    if (event.endedAt - end > SESSION_GAP_MS) {
      best = Math.max(best, end - start)
      start = event.startedAt
    }
    end = event.endedAt
  }
  return Math.max(best, end - start) / 1000
}

function heaviest<K>(totals: Map<K, number>): [K, number] | undefined {
  return Array.from(totals).sort((a, b) => b[1] - a[1])[0]
}

export function buildHighlights(
  events: ListeningEvent[],
  range: StatsRange,
  now = Date.now()
): ListeningHighlights {
  const from = rangeStart(range, now)
  const scoped = events.filter(e => e.endedAt >= from)
  const qualified = scoped.filter(isQualifiedListeningEvent).sort((a, b) => a.endedAt - b.endedAt)
  if (!qualified.length) return { highlights: [], newArtists: [] }

  const songs = new Map<string, { count: number; song: Song }>()
  const artists = new Map<string, { count: number; seconds: number; song: Song }>()
  for (const { song, listenedSeconds } of qualified) {
    const songKey = `${song.serverId ?? ''}:${song.id}`
    songs.set(songKey, { count: (songs.get(songKey)?.count ?? 0) + 1, song })
    if (!song.artist) continue
    const key = artistKey(song.artist)
    const prev = artists.get(key)
    artists.set(key, {
      count: (prev?.count ?? 0) + 1,
      seconds: (prev?.seconds ?? 0) + listenedSeconds,
      song,
    })
  }
  const days = new Map<number, number>()
  for (const event of scoped) {
    const day = startOfLocalDay(event.endedAt)
    days.set(day, (days.get(day) ?? 0) + event.listenedSeconds)
  }

  const highlights: Highlight[] = []

  const session = longestSession(qualified)
  if (session >= MIN_SESSION_SECONDS) {
    highlights.push({ label: t('listening.best.session'), value: formatDurationNatural(session) })
  }

  const repeated = Array.from(songs.values()).sort((a, b) => b.count - a.count)[0]
  if (repeated.count >= MIN_REPEATS) {
    highlights.push({
      label: t('listening.best.repeated'),
      value: repeated.song.title,
      detail: t('stats.playCount', { count: repeated.count }),
    })
  }

  const day = heaviest(days)
  if (day && day[1] >= MIN_TOTAL_SECONDS) {
    const date = new Date(day[0])
    highlights.push({
      label: t('listening.best.day'),
      value: t('history.monthDay', { month: date.getMonth() + 1, day: date.getDate() }),
      detail: formatDurationNatural(day[1]),
    })
  }

  // 按秒不按次：一首长曲和一首短曲不该等价
  const company = Array.from(artists.values()).sort((a, b) => b.seconds - a.seconds)[0]
  if (company && company.seconds >= MIN_TOTAL_SECONDS) {
    highlights.push({
      label: t('listening.best.company'),
      value: company.song.artist,
      detail: formatDurationNatural(company.seconds),
    })
  }

  /*
   * 第一次听到的歌手：范围之前听过的都不算。
   * 范围之前一条记录都没有时整栏不出——那只说明记录刚开始攒，不说明每位都是新认识的。
   */
  const known = new Set(events
    .filter(e => e.endedAt < from && e.song.artist)
    .map(e => artistKey(e.song.artist)))
  const newArtists = known.size === 0 ? [] : Array.from(artists)
    .filter(([key]) => !known.has(key))
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, MAX_NEW_ARTISTS)
    .map(([key, { count, song }]) => ({ key, name: song.artist, count, song }))

  return { highlights, newArtists }
}
