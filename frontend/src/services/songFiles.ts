/**
 * 向音乐服务器核对「这首歌的文件还在不在」。
 *
 * 本地收听记录、服务器存的播放队列都会带出文件已经没了的歌，而响应里没有任何标记，
 * 只能去问。逐首问很轻（只要头两个字节），但也别一次问几百首：调用方只核对
 * 马上要端给用户看的那几十首。
 */

import { getAdapterFor, hasAdapterFor } from '@/api'
import type { Song } from '@/api/types'
import type { SongFileState } from '@/utils/streamAnswer'
import { fileKey, isFileMissing, useMissingFilesStore } from '@/store/missingFilesStore'

/** 本次运行里已经确认在的歌，不重复问 */
const knownPresent = new Set<string>()
const CONCURRENCY = 4

/** 问一首；明确没了就记下来 */
export async function checkSongFile(song: Song): Promise<SongFileState> {
  if (!hasAdapterFor(song.serverId)) return 'unknown'
  const adapter = getAdapterFor(song.serverId)
  if (!adapter.checkSongFile) return 'unknown'
  const state = await adapter.checkSongFile(song.id).catch((): SongFileState => 'unknown')
  if (state === 'missing') {
    knownPresent.delete(fileKey(song))
    useMissingFilesStore.getState().mark([song])
  } else if (state === 'present') {
    knownPresent.add(fileKey(song))
    useMissingFilesStore.getState().forget(song)
  }
  return state
}

/**
 * 滤掉文件已经没了的歌，凑够 limit 首为止（顺序不变）。
 *
 * 只核对会保留失效条目的服务器（Navidrome）；其余来源原样放行。
 * 没问清楚的（断网、超时）也放行：宁可多列一首，不凭猜测扣掉。
 * 一整批都没问到就不再往下问——服务器多半连不上，逐首等超时只会让页面干等。
 */
export async function keepPlayable<T>(
  items: readonly T[],
  songOf: (item: T) => Song,
  limit = items.length
): Promise<T[]> {
  const kept: T[] = []
  let answering = true
  for (let start = 0; start < items.length && kept.length < limit; start += CONCURRENCY) {
    const batch = items.slice(start, start + CONCURRENCY)
    const states = await Promise.all(batch.map(async (item): Promise<SongFileState> => {
      const song = songOf(item)
      if (isFileMissing(song)) return 'missing'
      if (!answering || knownPresent.has(fileKey(song)) || !hasAdapterFor(song.serverId)) return 'present'
      if (!getAdapterFor(song.serverId).listsMissingFiles?.()) return 'present'
      return checkSongFile(song)
    }))
    if (states.every(state => state === 'unknown')) answering = false
    batch.forEach((item, i) => { if (states[i] !== 'missing') kept.push(item) })
  }
  return kept.slice(0, limit)
}
