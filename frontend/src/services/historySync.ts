/**
 * 收听历史与同步服务之间的双向搬运。
 *
 * 设计约束：
 * - 同步失败绝不影响播放与本地记录，本地 IndexedDB 始终是读取来源；
 * - 上报走批量出队，播放过程中每 30 秒刷新的中间状态不会打爆网络；
 * - 服务端 scrobble 按 eventId 幂等且会「修正」时长，因此重复上报是安全的，
 *   不需要在客户端判断一次收听是否已经结束。
 */

import { log } from '@/lib/log'
import axios from 'axios'
import { HISTORY_UPDATED_EVENT } from '@/services/storageKeys'
import {
  fetchRemoteHistory,
  pushFavorite,
  pushScrobble,
  removeFavorite,
  type RemoteHistoryEntry,
} from '@/api/syncClient'
import {
  deriveListeningOutcome,
  importListeningEvents,
  readListeningEvents,
  type ListeningEvent,
} from '@/services/listeningHistory'
import { activeSyncCredentials, useSyncStore } from '@/store/syncStore'
import { useServerStore } from '@/store/serverStore'
import type { Song } from '@/api/types'
import { canonicalNavidromeSong, usesCanonicalNavidromeIds } from '@/api/navidromeIds'

/** 攒够一批再上报的窗口 */
const FLUSH_DELAY_MS = 20_000
/** 单次上报失败后的重试间隔上限 */
const MAX_RETRY_DELAY_MS = 5 * 60_000
/** 单次从服务端拉取的条数 */
const PULL_PAGE_SIZE = 500
/** 最多拉取的页数：与本地保留上限（2 万条）对齐，超出部分本地也留不住 */
const MAX_PULL_PAGES = 40
/**
 * 启动补推时向前多取一点的安全窗口。
 * lastSyncedAt 记的是上次冲刷成功的时刻，而冲刷窗口内可能还有记录没来得及上报。
 */
const BACKFILL_SAFETY_MS = 10 * 60_000

const outbox = new Map<string, ListeningEvent>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
let retryDelay = FLUSH_DELAY_MS
let flushing = false
let started = false

function isUnauthorized(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 401
}

/**
 * 单条被服务端拒绝（校验不过、载荷形状不对等）：
 * 重试一万次也不会变成合法，留在队头只会把后面所有历史卡死（阶段 1.9）。
 * 401 走令牌失效；429 是限流，值得整批退避重试；其余 4xx 丢弃该条继续。
 */
function isPermanentReject(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  const status = error.response?.status ?? 0
  return status >= 400 && status < 500 && status !== 401 && status !== 429
}

function scheduleFlush(delay = FLUSH_DELAY_MS): void {
  if (flushTimer !== null) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushOutbox()
  }, delay)
}

/**
 * 把出队中的记录逐条上报。
 * 令牌失效时清空出队并要求重新登录，否则会陷入无意义的重试。
 */
export async function flushOutbox(): Promise<void> {
  if (flushing) {
    // 已有冲刷在进行：本次让位，但要保证稍后还会再来一次
    scheduleFlush()
    return
  }
  const credentials = activeSyncCredentials()
  if (!credentials || !outbox.size) return

  flushing = true
  const batch = Array.from(outbox.values())
  let failed = false

  for (const event of batch) {
    try {
      await pushScrobble(credentials.baseUrl, credentials.token, {
        eventId: event.eventId,
        songId: event.song.id,
        serverId: event.serverId,
        songData: event.song,
        duration: Math.round(event.listenedSeconds),
        playedAt: Math.floor(event.endedAt / 1000),
      })
      // 上报期间同一次收听可能又刷新了，此时不能删掉更新后的那份
      if (outbox.get(event.eventId) === event) outbox.delete(event.eventId)
    } catch (error) {
      if (isUnauthorized(error)) {
        outbox.clear()
        useSyncStore.getState().invalidateToken()
        flushing = false
        return
      }
      if (isPermanentReject(error)) {
        // 毒丸：丢弃这一条，继续送上后面的——一条坏记录不该堵住整条队列
        if (outbox.get(event.eventId) === event) outbox.delete(event.eventId)
        log.warn(
          'Sync',
          `一条收听记录被服务端拒绝，已丢弃（eventId=${event.eventId}, song=${event.song.title}）:`,
          (error as { response?: { status?: number } }).response?.status, error
        )
        continue
      }
      failed = true
      break
    }
  }

  flushing = false
  if (failed) {
    // 指数退避，避免离线时持续打点
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY_MS)
    scheduleFlush(retryDelay)
    return
  }

  retryDelay = FLUSH_DELAY_MS
  useSyncStore.getState().markSynced()
  // 冲刷期间新排入的记录留待下一轮
  if (outbox.size) scheduleFlush()
}

/** 把一条本地记录排入上报出队；同一 eventId 只保留最新状态 */
export function queueScrobble(event: ListeningEvent): void {
  if (!activeSyncCredentials()) return
  outbox.set(event.eventId, event)
  scheduleFlush()
}

function toListeningEvent(entry: RemoteHistoryEntry, fallbackServerId: string): unknown | null {
  const song = entry.songData
  if (!song || typeof song.id !== 'string') return null

  const serverId = entry.server_id || fallbackServerId
  // 同步服务里存的可能是服务器升级前的旧 ID（别的设备上报的）：拉回来时一并换成新的
  const server = useServerStore.getState().servers.find(s => s.id === serverId)
  const ownSong = usesCanonicalNavidromeIds(server?.serverProduct, server?.version)
    ? canonicalNavidromeSong({ ...song, serverId } as unknown as Song)
    : { ...song, serverId }
  const endedAt = entry.played_at * 1000
  const listenedSeconds = Math.max(0, Number(entry.duration) || 0)
  const durationSeconds = Math.max(0, Number(song.duration) || 0)

  return {
    version: 2,
    // 老记录可能没有 event_id，用可复现的组合键补齐，保证重复导入不会翻倍
    eventId: entry.event_id || `remote_${serverId}_${entry.played_at}_${entry.song_id}`,
    serverId,
    song: ownSong,
    startedAt: endedAt - listenedSeconds * 1000,
    endedAt,
    listenedSeconds,
    completionRate: durationSeconds > 0 ? Math.min(1, listenedSeconds / durationSeconds) : 0,
    outcome: deriveListeningOutcome(listenedSeconds, durationSeconds),
  }
}

/**
 * 从同步服务拉回历史并合并到本地。
 * 返回新增/更新的条数；未配置同步或拉取失败时返回 0。
 */
export async function pullRemoteHistory(): Promise<number> {
  const credentials = activeSyncCredentials()
  const serverId = useServerStore.getState().activeServerId
  if (!credentials || !serverId) return 0

  let imported = 0
  try {
    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      const { items, total } = await fetchRemoteHistory(credentials.baseUrl, credentials.token, {
        serverId,
        limit: PULL_PAGE_SIZE,
        offset: page * PULL_PAGE_SIZE,
      })
      if (!items.length) break

      const converted = items
        .map(entry => toListeningEvent(entry, serverId))
        .filter((item): item is object => item !== null)
      imported += await importListeningEvents(converted, serverId)

      if ((page + 1) * PULL_PAGE_SIZE >= total) break
    }
    useSyncStore.getState().markSynced()
  } catch (error) {
    if (isUnauthorized(error)) useSyncStore.getState().invalidateToken()
    else log.warn('Sync', '拉取远端历史失败：', error)
  }
  return imported
}

/**
 * 把本地已有历史补推到服务端。
 *
 * 两个使用场景：
 * - 新绑定同步账号时不传 since，把此前积累的记录全部补推；
 * - 每次启动时只补推上次成功同步之后的记录，因为出队只存在内存里，
 *   冲刷窗口内发生的收听会随刷新一起丢失。
 */
export function enqueueLocalBacklog(options: { limit?: number; since?: number } = {}): number {
  const { limit = 1000, since } = options
  const serverId = useServerStore.getState().activeServerId
  if (!activeSyncCredentials() || !serverId) return 0

  const events = readListeningEvents(serverId)
    .filter(event => since === undefined || event.endedAt >= since)
    .slice(0, limit)
  for (const event of events) outbox.set(event.eventId, event)
  if (outbox.size) scheduleFlush(0)
  return events.length
}

/**
 * 启动时补推可能漏掉的记录。
 * 服务端 scrobble 按 eventId 幂等且只会向上修正时长，重复上报是安全的。
 */
export function backfillPendingScrobbles(): number {
  const { lastSyncedAt } = useSyncStore.getState()
  return enqueueLocalBacklog({
    limit: 500,
    since: lastSyncedAt ? lastSyncedAt - BACKFILL_SAFETY_MS : undefined,
  })
}

/**
 * 把收藏状态镜像到同步服务。
 *
 * 收藏的权威来源始终是音乐服务器（Subsonic starred / Jellyfin UserData），
 * 这里只是跨设备镜像，因此失败仅告警、不向调用方抛出。
 * 收藏时需要完整的 Song 才能保存元数据快照；取消收藏只需 id。
 *
 * `serverIdOverride` 供重放使用（复核 F8）：入队时固化的来源原样带回，
 * 不在重放那一刻重新读主库——主库可能已经换成另一台。
 */
export async function mirrorFavorite(
  songId: string,
  starred: boolean,
  song?: Song,
  serverIdOverride?: string
): Promise<void> {
  const credentials = activeSyncCredentials()
  /*
   * 归属按**这首歌自己的来源**记，主库只是没歌可依时的兜底（取消收藏只传 id）。
   *
   * 写死主库的后果是跨设备镜像里所有收藏都挂在 NAS 名下：换台设备拉回来，
   * 一首网易云的歌会被当成 NAS 的，随后拿它的 id 去 NAS 上找——找不到，
   * 或者更糟，找到同 id 的另一首。
   */
  const serverId = serverIdOverride ?? song?.serverId ?? useServerStore.getState().activeServerId
  if (!credentials || !serverId) return
  if (starred && !song) return

  /* 新调用先作废同键的待重试项（复核 F8③）：旧状态即使稍后重放成功，
   * 也只会覆盖掉这次的新状态——镜像回到过去比漏一次更糟。attempts 带过来：
   * 重放轮次要跨失败累计，不能每轮清零（否则上限永远数不到） */
  const mirrorKey = `${serverId}:${songId}`
  const prevAttempts = pendingFavoriteMirrors.get(mirrorKey)?.attempts ?? 0
  pendingFavoriteMirrors.delete(mirrorKey)
  persistPendingMirrors()

  try {
    if (starred && song) {
      await pushFavorite(credentials.baseUrl, credentials.token, { ...song, serverId }, serverId)
    } else if (!starred) {
      await removeFavorite(credentials.baseUrl, credentials.token, songId, serverId)
    }
  } catch (error) {
    // 取消收藏时服务端可能本来就没有这条记录（404），不值得打扰用户
    if (isUnauthorized(error)) {
      useSyncStore.getState().invalidateToken()
      return
    }
    if (axios.isAxiosError(error) && error.response?.status === 404) return
    /* 阶段 4.11 + 复核 F8 重写：网络/5xx 失败排进按 serverId:songId 去重的
     * 重试表——同一首歌只保留最新状态；serverId 入队时固化；条目持久化到
     * localStorage（纯内存的旧实现在刷新后整条队列蒸发）；重放串行、
     * 带上限与指数退避 */
    pendingFavoriteMirrors.set(mirrorKey, { serverId, songId, starred, song, attempts: prevAttempts })
    persistPendingMirrors()
    scheduleFavoriteMirrorRetry()
  }
}

/** 待重试的收藏镜像（复核 F8）：按 serverId:songId 只存最新状态 */
interface PendingFavoriteMirror {
  serverId: string
  songId: string
  starred: boolean
  song?: Song
  attempts: number
}
const PENDING_MIRRORS_STORE_KEY = 'n1ko-pending-favorite-mirrors'
const FAVORITE_RETRY_BASE_MS = 60_000
const FAVORITE_RETRY_MAX_MS = 10 * 60_000
/** 重试上限：收藏的权威源在音乐服务器上，镜像尽力而为，不无限空转 */
const FAVORITE_RETRY_MAX_ATTEMPTS = 5

function loadPendingMirrors(): Map<string, PendingFavoriteMirror> {
  const map = new Map<string, PendingFavoriteMirror>()
  try {
    const raw = localStorage.getItem(PENDING_MIRRORS_STORE_KEY)
    if (!raw) return map
    const parsed = JSON.parse(raw) as PendingFavoriteMirror[]
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item.serverId === 'string' && typeof item.songId === 'string') {
          map.set(`${item.serverId}:${item.songId}`, { ...item, attempts: item.attempts ?? 0 })
        }
      }
    }
  } catch { /* 存储损坏按空队处理 */ }
  return map
}

const pendingFavoriteMirrors = loadPendingMirrors()
let favoriteMirrorTimer: ReturnType<typeof setTimeout> | null = null
let favoriteRetryDelay = FAVORITE_RETRY_BASE_MS

function persistPendingMirrors(): void {
  try {
    localStorage.setItem(PENDING_MIRRORS_STORE_KEY, JSON.stringify([...pendingFavoriteMirrors.values()]))
  } catch { /* 无痕/配额：退化为内存队列 */ }
}

function scheduleFavoriteMirrorRetry(): void {
  if (favoriteMirrorTimer !== null) return
  favoriteMirrorTimer = setTimeout(() => {
    favoriteMirrorTimer = null
    void replayFavoriteMirrors()
  }, favoriteRetryDelay)
}

/** 串行重放（复核 F8②）：并发 void 不保序，乱序完成又会互相覆盖 */
async function replayFavoriteMirrors(): Promise<void> {
  const credentials = activeSyncCredentials()
  if (!credentials) {
    /* 没凭据：不丢条目也不再「放回后没人调度」（F8⑦）——重新挂上定时器，
     * 等同步账号重新配置；退避到上限，空窗期不狂转 */
    favoriteRetryDelay = FAVORITE_RETRY_MAX_MS
    scheduleFavoriteMirrorRetry()
    return
  }
  for (const [key, item] of [...pendingFavoriteMirrors]) {
    if (item.attempts >= FAVORITE_RETRY_MAX_ATTEMPTS) {
      pendingFavoriteMirrors.delete(key)
      persistPendingMirrors()
      log.warn('Sync', `收藏镜像重试超限，放弃（serverId=${item.serverId}, songId=${item.songId}）`)
      continue
    }
    item.attempts += 1
    /* mirrorFavorite 成功时会把同键条目删掉；失败时它的 catch 会带着
     * 固化 serverId 重新入队（attempts 保留在同一个对象上，不会被清零） */
    try {
      await mirrorFavorite(item.songId, item.starred, item.song, item.serverId)
    } catch {
      /* mirrorFavorite 自己不抛（内部全兜住）；这里只防意外 */
    }
  }
  if (pendingFavoriteMirrors.size) {
    favoriteRetryDelay = Math.min(favoriteRetryDelay * 2, FAVORITE_RETRY_MAX_MS)
    scheduleFavoriteMirrorRetry()
  } else {
    favoriteRetryDelay = FAVORITE_RETRY_BASE_MS
  }
}

/**
 * 启动同步：监听本地写入事件并在页面隐藏前尽力冲刷出队。
 * 幂等，可安全重复调用。
 */
export function startHistorySync(): void {
  if (started || typeof window === 'undefined') return
  started = true

  window.addEventListener(HISTORY_UPDATED_EVENT, (raw: Event) => {
    const detail = (raw as CustomEvent<{ event?: ListeningEvent }>).detail
    if (detail?.event) queueScrobble(detail.event)
  })

  // 移动端可能不触发 unload，pagehide 是最可靠的时机
  window.addEventListener('pagehide', () => { void flushOutbox() })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushOutbox()
  })
}

/** 仅供测试：重置模块级状态 */
export function resetHistorySyncForTests(): void {
  outbox.clear()
  if (flushTimer !== null) clearTimeout(flushTimer)
  flushTimer = null
  retryDelay = FLUSH_DELAY_MS
  flushing = false
  started = false
  pendingFavoriteMirrors.clear()
  if (favoriteMirrorTimer !== null) clearTimeout(favoriteMirrorTimer)
  favoriteMirrorTimer = null
  favoriteRetryDelay = FAVORITE_RETRY_BASE_MS
  try { localStorage.removeItem(PENDING_MIRRORS_STORE_KEY) } catch { /* ignore */ }
}

/** 仅供测试/诊断：当前待上报条数 */
export function pendingScrobbleCount(): number {
  return outbox.size
}

/** 仅供测试/诊断：当前待重试的收藏镜像（按 serverId:songId 去重后的条数） */
export function pendingFavoriteMirrorCount(): number {
  return pendingFavoriteMirrors.size
}
