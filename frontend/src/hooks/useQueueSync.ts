/**
 * 跨设备续播。
 *
 * 把队列、当前曲与毫秒级位置存到音乐服务器本身（Subsonic savePlayQueue，
 * API 1.12.0 起就有，Navidrome 已实现），换一台设备打开就能接着听。
 * 不需要自建同步后端——这个能力此前全仓零调用。
 *
 * 对一个「服务器在家、人在外面」的播放器，这是最贴题的一条：
 * 桌面听到一半出门，手机接着放。
 */

import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { usePlayerStore } from '@/store/playerStore'
import { useServerStore } from '@/store/serverStore'
import { getAdapter, hasAdapter } from '@/api'
import { getAudioCurrentTime, seekHowl } from '@/hooks/useAudioEngine'
import { checkSongFile } from '@/services/songFiles'
import { isFileMissing } from '@/store/missingFilesStore'
import { readResumePoint, resumeSecondsFor, saveResumePoint } from '@/services/resumePoint'
import type { Song } from '@/api/types'

/** 本机的进度记得勤一点：只写一条 localStorage，不发请求 */
const LOCAL_SAVE_INTERVAL_MS = 5_000
/** 写入节流：切歌/暂停都写会打爆服务器，10 秒一次足够 */
const SAVE_INTERVAL_MS = 10_000
/** 上报的队列上限，与服务端实现留出余量 */
const MAX_SYNCED_QUEUE = 200

export interface RemoteQueueOffer {
  songs: Song[]
  currentId?: string
  positionMs: number
  changedBy?: string
  /** 服务器上这份是什么时候存的 */
  changedAt?: number
}

/** 位置差异小于这个值就不值得提示「从别处继续」 */
const MIN_RESUME_POSITION_MS = 10_000

/**
 * 从（可能混源的）队列里挑出能写回主库的那一段（纯函数，测试覆盖）。
 *
 * savePlayQueue 存的是一串**主库自己的曲目 id**。混源之后有两件事必须挡住：
 *  - 当前曲不属于主库时整轮跳过：把网易云那首歌的 id 写进 NAS 的续播记录，
 *    换台设备恢复出来的是「NAS 上碰巧同 id 的那首」——一首毫不相干的歌，
 *    而且看起来完全正常；
 *  - 队列里别家的曲目要滤掉，它们的 id 在主库那儿不存在。
 *
 * 返回 null 表示这一轮不写。
 */
export function syncableQueueSlice(
  state: { queue: Song[]; queueIndex: number; currentSong: Song | null },
  activeServerId: string | null,
  maxQueue = MAX_SYNCED_QUEUE
): { ids: string[]; currentId: string } | null {
  const { queue, queueIndex, currentSong } = state
  if (!currentSong || !queue.length || !activeServerId) return null
  if (currentSong.serverId !== activeServerId) return null
  // 只上报当前曲附近的一段，长队列没必要整个推上去
  const start = Math.max(0, queueIndex - 20)
  const ids = queue
    .slice(start, start + maxQueue)
    .filter(s => s.serverId === activeServerId)
    .map(s => s.id)
  if (!ids.length) return null
  return { ids, currentId: currentSong.id }
}

export function useQueueSync() {
  const activeServerId = useServerStore(s => s.activeServerId)
  const isConnected = useServerStore(s => s.isConnected)
  const lastSavedRef = useRef(0)
  const lastPayloadRef = useRef('')
  /** 本次会话是否真正播放过（而不是仅仅恢复了上次的队列） */
  const hasPlayedRef = useRef(false)

  useEffect(() => {
    // 只认 isPlaying：重新打开时进度条会直接停在上次的位置（resumePoint），
    // 光看「进度大于 0」会把「只是打开了一下」当成播过，把别的设备存的进度盖掉
    if (usePlayerStore.getState().isPlaying) hasPlayedRef.current = true
    const saveLocal = () => {
      const { currentSong, currentTime } = usePlayerStore.getState()
      if (hasPlayedRef.current && currentSong) saveResumePoint(currentSong, currentTime || 0)
    }
    const unsubscribe = usePlayerStore.subscribe((state, prev) => {
      if (!hasPlayedRef.current && state.isPlaying) hasPlayedRef.current = true
      if (prev.isPlaying && !state.isPlaying) saveLocal()
    })
    const timer = setInterval(() => { if (usePlayerStore.getState().isPlaying) saveLocal() }, LOCAL_SAVE_INTERVAL_MS)
    const onHide = () => { if (document.visibilityState === 'hidden') saveLocal() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', saveLocal)
    return () => {
      unsubscribe()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', saveLocal)
    }
  }, [])

  // --- 周期性写入 ---
  useEffect(() => {
    // 跨源队列存不进单一服务器，所以只把「主库自己的歌」写回主库，
    // 语义等同于旧的单服务器行为；真正的混源续播需要另一套承载，不在这一批里
    if (!isConnected || !activeServerId || !hasAdapter()) return
    const adapter = getAdapter()
    if (!adapter.savePlayQueue) return

    const save = () => {
      const st = usePlayerStore.getState()
      // 只在本次会话真正播放过之后才上报。
      // 启动时 onRehydrateStorage 会恢复上次的队列并把 currentTime 置 0，
      // 若此时就写回去，等于「在另一台设备上打开一下」就把那边的续播点抹成 0——
      // 而这恰恰是这个功能存在的场景。
      if (!hasPlayedRef.current) return
      // 混源队列只有主库那一段存得进主库；当前曲不是主库的则整轮跳过
      const syncable = syncableQueueSlice(st, activeServerId)
      if (!syncable) return
      const { ids, currentId } = syncable
      const positionMs = Math.round((st.currentTime || 0) * 1000)
      const payload = `${ids.length}:${currentId}:${Math.floor(positionMs / 5000)}`
      if (payload === lastPayloadRef.current) return
      lastPayloadRef.current = payload
      lastSavedRef.current = Date.now()
      adapter.savePlayQueue?.(ids, currentId, positionMs).catch(() => {
        // 同步失败不该影响播放，也不提示——这是后台行为
      })
    }

    const timer = setInterval(save, SAVE_INTERVAL_MS)
    // 切后台 / 关页面时补一次，否则最后十秒的进度会丢
    const flush = () => { if (document.visibilityState === 'hidden') save() }
    document.addEventListener('visibilitychange', flush)
    window.addEventListener('pagehide', save)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', flush)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [isConnected, activeServerId])
}

/** 提示条和首页要看同一份「别处停下的那首歌」，点了、关了两边一起变 */
export const useRemoteOfferStore = create<{ offer: RemoteQueueOffer | null }>(() => ({ offer: null }))

/**
 * 启动时读取服务端队列，判断是否值得提示「从别处继续」。
 * 与写入分开：提示是一次性的 UI 决策，不该跟着播放状态反复触发。
 */
export function useRemoteQueueOffer() {
  const activeServerId = useServerStore(s => s.activeServerId)
  const isConnected = useServerStore(s => s.isConnected)
  const offer = useRemoteOfferStore(s => s.offer)
  const checkedRef = useRef<string | null>(null)

  useEffect(() => {
    if (!isConnected || !activeServerId || !hasAdapter()) return
    if (checkedRef.current === activeServerId) return
    checkedRef.current = activeServerId
    useRemoteOfferStore.setState({ offer: null })

    const adapter = getAdapter()
    if (!adapter.getPlayQueue) return

    let cancelled = false
    adapter.getPlayQueue()
      .then(async remote => {
        if (cancelled || !remote?.songs.length) return
        // 停在开头几秒：没有「接着听」可言，不为它挂一条横幅
        if (remote.positionMs < MIN_RESUME_POSITION_MS) return
        const local = usePlayerStore.getState()
        if (local.isPlaying) return
        // 这台设备后来又听过别的：服务器上那份是更早的事，不拿旧的来打断
        const localPoint = readResumePoint()
        if (local.currentSong && localPoint && remote.changedAt && localPoint.at > remote.changedAt) return
        // 本地已经在放同一首且位置接近，就没有「从别处继续」这回事
        const sameSong = local.currentSong?.id === remote.currentId
        const localMs = Math.max(local.currentTime || 0, resumeSecondsFor(local.currentSong)) * 1000
        if (sameSong && Math.abs(localMs - remote.positionMs) < MIN_RESUME_POSITION_MS) return
        // 服务器存的队列里可能有文件已经没了的歌：要续的这首没了就不提，别的先摘掉
        const current = remote.songs.find(s => s.id === remote.currentId) ?? remote.songs[0]
        if (await checkSongFile(current) === 'missing' || cancelled) return
        useRemoteOfferStore.setState({
          offer: { ...remote, songs: remote.songs.filter(s => s === current || !isFileMissing(s)) },
        })
      })
      .catch(() => {})

    return () => { cancelled = true }
  }, [isConnected, activeServerId])

  // 自己已经放起别的来了：不再问要不要接着别处那首
  useEffect(() => {
    if (!offer) return
    return usePlayerStore.subscribe(state => { if (state.isPlaying) dismissRemoteOffer() })
  }, [offer])

  return { offer, accept: acceptRemoteOffer, dismiss: dismissRemoteOffer }
}

/** 要续的那一首在这份队列里排第几 */
export function offerIndex(offer: RemoteQueueOffer): number {
  return offer.currentId ? Math.max(0, offer.songs.findIndex(s => s.id === offer.currentId)) : 0
}

export function dismissRemoteOffer(): void {
  useRemoteOfferStore.setState({ offer: null })
}

/** 接过那份队列，但从里面另一首放起（首页「接下来」里点了某一首） */
export function playRemoteOfferAt(index: number): void {
  const { offer } = useRemoteOfferStore.getState()
  if (!offer) return
  usePlayerStore.getState().playQueue(offer.songs, index)
  dismissRemoteOffer()
}

/** 把别处那份队列接过来，从上次的位置放起 */
export function acceptRemoteOffer(): void {
  const { offer } = useRemoteOfferStore.getState()
  if (!offer) return
  usePlayerStore.getState().playQueue(offer.songs, offerIndex(offer))

  // 定位必须走 seekHowl：store 的 seekTo 只改状态，不会移动 audio 元素，
  // 进度条会先跳到目标位置再被 timeupdate 拉回 0，看起来就是「没生效」。
  // 而且要等音频真的可以定位（转码流的 seekable 随缓冲增长），
  // 所以这里等 canplay 而不是拍一个固定延时。
  const seconds = offer.positionMs / 1000
  if (seconds > 1) {
    // 重试的这两秒里用户换了歌（或重新加载）：位置是上一首的，别定到新歌上
    const version = usePlayerStore.getState().playVersion
    let attempts = 0
    const trySeek = () => {
      if (usePlayerStore.getState().playVersion !== version) return
      attempts += 1
      seekHowl(seconds)
      // 转码流的 seekable 随缓冲增长，一次不一定落得到位，最多重试约 2 秒
      if (Math.abs(getAudioCurrentTime() - seconds) > 2 && attempts < 10) {
        setTimeout(trySeek, 200)
      }
    }
    setTimeout(trySeek, 300)
  }
  dismissRemoteOffer()
}
