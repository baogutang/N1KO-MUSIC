/**
 * 首页几块内容的取舍：都是纯计算，输入是服务器返回的列表和本地收听记录。
 */

import type { Album, Song } from '@/api/types'
import type { ListeningEvent } from '@/services/listeningHistory'
import { computeListeningStats, startOfLocalDay, type RankedEntry } from '@/services/listeningStats'
import { artistKey } from '@/utils/songIdentity'

const DAY_MS = 86_400_000
/** 最新的一张都是这么久以前加的，就谈不上「最近」 */
const RECENT_DAYS = 90
/** 半年内常听的不到这么多首，就从全部记录里挑 */
const MIN_FREQUENT = 8

/**
 * 「最近添加」能不能信。
 *
 * 服务器重建曲库后，所有歌的加入日期会变成同一天，这时按日期排就是乱排；
 * 最新的一张也是几个月前加的，摆出来同样没有意义。
 * 服务器不给日期时没法判断，照旧显示。
 */
export function recentlyAddedIsMeaningful(albums: readonly Album[], now = Date.now()): boolean {
  const dates = albums.map(a => a.addedAt).filter((d): d is number => d !== undefined)
  if (!albums.length) return false
  if (!dates.length) return true
  if (Math.max(...dates) < now - RECENT_DAYS * DAY_MS) return false
  return dates.length < 6 || new Set(dates.map(startOfLocalDay)).size > 1
}

/** 常听的歌：先看近半年，太少再看全部 */
export function frequentSongs(events: ListeningEvent[], limit: number, now = Date.now()): RankedEntry[] {
  const recent = computeListeningStats(events, 180, now, limit)?.topSongs ?? []
  if (recent.length >= Math.min(MIN_FREQUENT, limit)) return recent
  return computeListeningStats(events, 'all', now, limit)?.topSongs ?? []
}

/** 每位歌手先只放一首；不够数再用剩下的补齐，顺序不变 */
export function onePerArtist(songs: readonly Song[], limit: number): Song[] {
  const seen = new Set<string>()
  const first: Song[] = []
  const rest: Song[] = []
  for (const song of songs) {
    const key = artistKey(song.artist)
    if (key && seen.has(key)) rest.push(song)
    else {
      seen.add(key)
      first.push(song)
    }
  }
  return [...first, ...rest].slice(0, limit)
}
