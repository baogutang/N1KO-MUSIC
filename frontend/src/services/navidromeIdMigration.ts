/**
 * 服务器升到 Navidrome 0.64+ 之后，把这台设备上存着的旧 ID 换成新的（一次性，幂等）。
 *
 * 播放队列在 serverStore 里同步改（「从别处继续」的比对紧跟在第一个响应后面，
 * 等不了异步）；这里管其余的：收听历史（统计、推荐画像、「今天听什么」都从它来）、
 * 手动存的歌词与封面、当天的推荐缓存、曲库列表缓存。
 *
 * 没改的：边注与本地混合歌单。它们里面的歌拿去播放、取封面时适配器会现场换算，
 * 放得出来；只是边注挂在旧 ID 上，新 ID 的歌曲页看不到。
 */

import { log } from '@/lib/log'
import { queryClient } from '@/lib/queryClient'
import { canonicalNavidromeId, canonicalNavidromeSong } from '@/api/navidromeIds'
import { remapListeningEventSongs } from '@/services/listeningHistory'
import { clearCacheForServer } from '@/services/libraryCacheDb'
import { RECOMMENDATION_CACHE_PREFIX } from '@/services/storageKeys'
import { useLyricCacheStore } from '@/store/lyricCacheStore'
import { useCoverCacheStore } from '@/store/coverCacheStore'

/** `${serverId}:${songId}` 为键的小缓存：把这个来源名下的键换成新 ID；没变返回原对象 */
export function remapServerScopedKeys<V>(cache: Record<string, V>, serverId: string): Record<string, V> {
  const prefix = `${serverId}:`
  let changed = false
  const next: Record<string, V> = {}
  for (const [key, value] of Object.entries(cache)) {
    if (!key.startsWith(prefix)) {
      next[key] = value
      continue
    }
    const nextKey = prefix + canonicalNavidromeId(key.slice(prefix.length))
    if (nextKey !== key) changed = true
    // 新旧两个键都在时（升级后又手动存过一次）留新的
    if (nextKey !== key && nextKey in cache) continue
    next[nextKey] = value
  }
  return changed ? next : cache
}

/** 当天的推荐结果里混着历史里的旧 ID 歌：删掉这个来源的缓存，下次进首页重算 */
function dropRecommendationCache(serverId: string): number {
  if (typeof localStorage === 'undefined') return 0
  const stale: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith(RECOMMENDATION_CACHE_PREFIX) && key.includes(serverId)) stale.push(key)
  }
  for (const key of stale) localStorage.removeItem(key)
  return stale.length
}

export async function migrateToCanonicalNavidromeIds(serverId: string): Promise<void> {
  const lyricCache = useLyricCacheStore.getState().cache
  const nextLyrics = remapServerScopedKeys(lyricCache, serverId)
  if (nextLyrics !== lyricCache) useLyricCacheStore.setState({ cache: nextLyrics })

  const coverCache = useCoverCacheStore.getState().cache
  const nextCovers = remapServerScopedKeys(coverCache, serverId)
  if (nextCovers !== coverCache) useCoverCacheStore.setState({ cache: nextCovers })

  const droppedRecommendations = dropRecommendationCache(serverId)

  let history = 0
  try {
    history = await remapListeningEventSongs(serverId, canonicalNavidromeSong)
  } catch (error) {
    log.warn('Navidrome', '改写收听记录里的旧 ID 失败：', error)
  }

  // 曲库列表缓存（专辑详情里的曲目等）带着旧 ID：清掉，界面上的查询全部重拉
  try {
    await clearCacheForServer(serverId)
  } catch (error) {
    log.warn('Navidrome', '清理曲库缓存失败：', error)
  }
  void queryClient.invalidateQueries()

  log.info(
    'Navidrome',
    `服务器已换成新 ID：改写收听记录 ${history} 条，删掉推荐缓存 ${droppedRecommendations} 份`,
  )
}
