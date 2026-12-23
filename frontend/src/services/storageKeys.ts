/**
 * 浏览器持久化键的唯一来源。
 *
 * 历史上 useLyrics 与 listeningHistory 各自硬编码了 'msp-play-history'，
 * 但写入的结构互不兼容。所有键集中在此声明，避免再次出现同名不同构。
 */

export const STORAGE_KEYS = {
  playHistory: 'msp-play-history',
  playerStore: 'msp-player-store',
  serverStore: 'msp-server-store',
  settingsStore: 'msp-settings-store',
  themeStore: 'msp-theme-store',
  lyricsCache: 'msp-lyrics-cache',
  coverCache: 'msp-cover-cache',
  syncStore: 'msp-sync-store',
  recommendationCursor: 'msp-recommendation-cursor',
  libraryScope: 'msp-library-scope',
  /** 曲库页选的排法 */
  libraryView: 'msp-library-view',
  scrobbleStore: 'msp-scrobble-store',
  tasteStore: 'msp-taste-store',
  /** 已知文件不在服务器上的歌（一天后过期，可重建） */
  missingFiles: 'msp-missing-files',
  /** 这台设备上次停在哪首歌的哪一秒（重新打开时接着放） */
  resumePoint: 'msp-resume-point',
  notes: 'msp-notes',
  /* 以下四个原先散落各文件（阶段 8.5 收口）；分级清理（storageMaintenance）
     与 musicbrainz 缓存清理从此能看到同一份清单 */
  locale: 'msp-locale',
  musicbrainzCache: 'msp-musicbrainz-cache',
  scrollMemory: 'msp-scroll-memory',
  pluginDisclaimers: 'n1ko-plugin-disclaimers-confirmed',
  /** v6：封面取色结果（房间的光），完全可重建 */
  artLight: 'msp-art-light',
  /** 原生壳报的「这台是电视」（'1' / '0'）。启动时同步读，首帧就是电视布局；theme-preflash.js 里有同一个键名 */
  tvDevice: 'msp-tv-device',
  /** 电视上第一次打开时已经替用户换成深色（只换一次，之后听用户的） */
  tvThemeDefaulted: 'msp-tv-theme-defaulted',
} as const

/**
 * 「收听历史更新了」的窗口事件名（阶段 8.5：原先 11 处硬编码字符串，
 * 手滑拼错就是永远收不到通知）。
 */
export const HISTORY_UPDATED_EVENT = 'msp-history-updated'

/** IndexedDB 库名集中声明（改库名=数据迁移，必须在这里一眼看到全量） */
export const IDB_NAMES = {
  history: 'n1ko-music',
  libraryCache: 'n1ko-music-library',
  deviceKeys: 'n1ko-music-keys',
  localPlaylists: 'n1ko-music-local-playlists',
} as const

/** 每日推荐结果缓存前缀，实际键形如 `msp-recommendation:{serverId}:{yyyy-mm-dd}:{batch}:{size}` */
export const RECOMMENDATION_CACHE_PREFIX = 'msp-recommendation:'

/** v1 曾把封面按 `msp-cover:{songId}` 单键存储，现已并入 msp-cover-cache */
export const LEGACY_COVER_KEY_PREFIX = 'msp-cover:'

/** 收听历史序列化后的体积上限（字节）。localStorage 全域约 5MB，历史最多占三成。 */
export const HISTORY_BYTE_BUDGET = 1_500_000

/** 歌词缓存条目上限 */
export const LYRICS_CACHE_LIMIT = 300

/**
 * 歌词缓存的字节预算。
 * 仅按条数封顶挡不住体积：一份双语 LRC 常有 4–8KB，300 条能到 2.4MB 上下，
 * 单个键就足以逼近 localStorage 的整体配额并让别的写入连锁失败。
 */
export const LYRICS_BYTE_BUDGET = 600_000

/** 封面缓存条目上限 */
export const COVER_CACHE_LIMIT = 500

/** 推荐结果缓存保留的最大条数（同一天内多次「换一批」也不会无限增长） */
export const RECOMMENDATION_CACHE_LIMIT = 6

/** 存储压力事件：内存中的可重建缓存应当自行收缩 */
export const STORAGE_PRESSURE_EVENT = 'msp-storage-pressure'
