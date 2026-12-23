/**
 * 歌曲列表组件 —— 编号编辑列表（DESIGN v2 §3「列表即网格」）
 * mono 序号｜小封面｜衬线曲名+歌手｜专辑链接｜hover 收藏｜mono 时长｜⋯ 菜单
 * - 歌手名 / 专辑名点击跳转对应页面
 * - 喜欢按钮调用 star/unstar API
 * - 右键菜单 / 更多菜单展示歌曲详情
 * - 「添加到歌单」：页面传 onPlaylistAdd 时走外部逻辑，缺省时内建 AddToPlaylistDialog
 * - SongRow 用 React.memo 包装，避免父组件更新时全列表重渲染
 */

import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useNavigate } from 'react-router-dom'
import {
  Play,
  Heart,
  DotsThree,
  Plus,
  ClockCounterClockwise,
  MusicNote,
  Info,
  Disc,
  MicrophoneStage,
  FileText,
  ShareNetwork,
  Broadcast as BroadcastIcon,
  Trash,
  CaretDown,
  Check,
} from '@phosphor-icons/react'
import { findScrollParent, toolbarHeight } from '@/lib/scrollParent'
import { cn } from '@/lib/utils'
import { useWindowClass } from '@/lib/platform'
import { ImageWithFallback } from '@/components/common/ImageWithFallback'
import { AddToPlaylistDialog } from '@/components/music/AddToPlaylistDialog'
import { SourceBadge } from '@/components/sources/SourceBadge'
import { VipTag } from '@/components/sources/VipTag'
import { usePlayerStore } from '@/store/playerStore'
import { useServerStore } from '@/store/serverStore'
import { findAdapterFor } from '@/api'
import { formatDuration } from '@/utils/formatters'
import { spaceCJK } from '@/utils/cjkTypography'
import { useToggleStar, useBatchStar } from '@/hooks/useServerQueries'
import { useServerCapabilities } from '@/hooks/useServerCapabilities'
import { useSourceCapabilities } from '@/hooks/useSourceQueries'
import { rowCapsOf } from '@/services/capabilities'
import { ShareDialog } from '@/components/music/ShareDialog'
import { StarRating } from '@/components/music/StarRating'
import { startRadio } from '@/services/radio'
import { toast } from '@/components/ui/use-toast'
import { playAllInOrder, playNextInQueue, playListFrom } from '@/utils/playActions'
import { useListSelection } from '@/hooks/useListSelection'
import { fileKey, liveMissingKeys, useMissingFilesStore } from '@/store/missingFilesStore'
import { SelectionBar, type SelectionBarAction } from '@/components/music/SelectionBar'
import { HeartGlyph } from '@/components/player/glyphs'
import { useT } from '@/i18n'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Song } from '@/api/types'
import { detailPath } from '@/utils/detailPath'
import { startSongDrag, endSongDrag } from '@/lib/songDrag'
import { useTvMode } from '@/lib/tv'

/**
 * 选择集的键。
 * 用 id + 下标而不是单独的 id：同一首歌在一个歌单里出现两次是合法的，
 * 只按 id 存会把两行绑在一起，选一行另一行也亮。
 */
function songIdentity(song: Song, index: number): string {
  return `${song.id}#${index}`
}

/**
 * 多来源切换菜单（PLAN 2.5）：徽标变触发器，菜单里列出同一曲的各来源版本。
 * 点击不冒泡——外面的行点击是「播放」，这里是「换来源」。
 */
function SourceSwitchMenu({ song, alternates, onPick }: {
  song: Song
  alternates: Song[]
  onPick: (song: Song) => void
}) {
  const { t } = useT()
  const serverName = useServerStore(s => s.servers.find(x => x.id === song.serverId)?.name ?? '')
  return (
    <span className="inline-block align-baseline" onClick={e => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="ml-1.5 inline-flex items-center gap-1 align-baseline translate-y-[-1px]"
            aria-label={t('sources.switchSource', { current: serverName })}
          >
            <SourceBadge serverId={song.serverId} />
            <CaretDown className="w-2.5 h-2.5 text-ink-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <div className="px-3 pt-2 pb-1 text-[12.5px] font-medium text-ink-3">
            {t('sources.switchSourceTitle')}
          </div>
          {alternates.map(alt => (
            <DropdownMenuItem key={`${alt.serverId}:${alt.id}`} onClick={() => onPick(alt)}>
              <SourceBadge serverId={alt.serverId} withName />
              {alt.serverId === song.serverId && (
                <Check className="ml-auto h-3.5 w-3.5 text-leaf" weight="bold" aria-hidden="true" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

/** 从外面指挥列表滚动（曲库的字母轨用） */
export interface SongListHandle {
  /** 把第 index 首（连同它上面的分组标题）滚到工具栏下面 */
  scrollToIndex: (index: number) => void
}

interface SongListProps {
  /**
   * 从当前上下文移除这首歌（目前只有歌单详情用到）。
   * 传下标而不是 song：同一首歌在歌单里可以出现多次，
   * 用 id 会分不清删的是哪一条——Subsonic 的接口也是按下标删的。
   */
  onRemove?: (index: number) => void
  songs: Song[]
  /** 是否显示专辑封面列 */
  showCover?: boolean
  /** 是否显示专辑名列 */
  showAlbum?: boolean
  /** 是否显示行号；手机上有封面的行会让位给歌名，除非它是名次（ranked） */
  showIndex?: boolean
  /** 行号是榜单名次，再窄也要留着 */
  ranked?: boolean
  className?: string
  onPlaylistAdd?: (song: Song) => void
  /** 关掉多选（队列抽屉这类自身已有拖拽语义的列表用得上） */
  selectable?: boolean
  /** 聚合场景显示来源徽标（单源浏览页不必开，减少视觉噪声） */
  sourceBadge?: boolean
  /** 行的多来源备选（match.ts 合并结果）；≥2 时徽标变成可点的来源切换菜单 */
  getAlternates?: (index: number) => Song[] | undefined
  /** 用户在切换菜单里选了另一来源的版本（替换调用方列表里的这一行） */
  onReplace?: (index: number, song: Song) => void
  /** 只画前几行（电视首页的「今天听什么」）；点哪一行照样从整张列表接着放 */
  maxRows?: number
  /** 分组标题：下标 → 画在这一行上面的标题（首字母、日期） */
  headings?: ReadonlyMap<number, string>
  /** 右边那格原本是时长，返回文字就换成它（播放次数、几点听的） */
  metaOf?: (song: Song, index: number) => string | undefined
  /** 跟在歌手后面的一句（「12 次」「3 个月没听了」） */
  noteOf?: (song: Song, index: number) => string | undefined
  /** 紧凑行：只留封面、歌名、歌手和「更多」，给一行摆两三首的网格用；手机上一律是它 */
  compact?: boolean
  listRef?: React.Ref<SongListHandle>
  /** 工具栏下面第一首的下标变了（字母轨据此点亮当前字母） */
  onTopIndexChange?: (index: number) => void
}

export function SongList({
  songs,
  showCover = true,
  showAlbum = true,
  showIndex = true,
  ranked = false,
  className,
  onPlaylistAdd,
  onRemove,
  selectable = true,
  sourceBadge = false,
  getAlternates,
  onReplace,
  maxRows,
  headings,
  metaOf,
  noteOf,
  compact = false,
  listRef,
  onTopIndexChange,
}: SongListProps) {
  const { t } = useT()
  /**
   * 手机一行放不下序号、爱心和时长：三样加起来占掉大半行，歌名只剩四五个字母。
   * 收藏在「更多」里也有；右边那格要是换成了别的话（几点听的、播放次数），就挪到歌手后面。
   */
  const phone = useWindowClass() === 'compact'
  const tight = compact || phone
  const withIndex = showIndex && (!phone || !showCover || ranked)
  // 只订阅 id 和 isPlaying，不订阅 currentTime，避免高频重渲染
  const currentSongId = usePlayerStore(s => s.currentSong?.id)
  const isPlaying = usePlayerStore(s => s.isPlaying)

  // 封面 URL 改为在行内按需计算。此前这里 memo 了一个数组，但 songs 在调用方
  // 多是 flatMap 出来的新数组，每次渲染引用都变，memo 从来没生效过；
  // 而 SongRow 本身是 memo 的，放进行内反而只在该行的歌曲变化时才重算。

  // 把 songs 稳定化，避免每次渲染都创建新函数
  // 注意：onPlay 不能用 inline arrow，否则 React.memo 失效
  const songsRef = React.useRef(songs)
  songsRef.current = songs

  const handlePlayIndex = useCallback((index: number) => {
    // 走 playActions：点单曲行不表达顺序意图，沿用用户当前的随机开关
    playListFrom(songsRef.current, index)
  }, []) // 空依赖——通过 ref 访问最新值，函数引用永远稳定

  // 「添加到歌单」：页面传了 onPlaylistAdd 走外部逻辑；缺省时内建 AddToPlaylistDialog。
  // dialog 状态提升在列表层（非每行），保持 SongRow 的 memo 结构
  const [playlistAddSong, setPlaylistAddSong] = React.useState<Song | null>(null)
  const handlePlaylistAdd = useCallback((song: Song) => {
    if (onPlaylistAdd) {
      onPlaylistAdd(song)
    } else {
      setPlaylistAddSong(song)
    }
  }, [onPlaylistAdd])

  // 分享对话框与收藏 mutation 一样提升到列表层，保持 SongRow 的 memo 结构
  const [shareSong, setShareSong] = React.useState<Song | null>(null)
  /**
   * 能力有两级，混源列表里必须分开看：
   *
   * - `sourceCaps`：**按行的来源**（PROTOCOL §6）。同一张列表里网易云那行和
   *   NAS 那行来自两个音源，套主库的一份快照就会长出对方才有的入口——
   *   网易云行冒出 NAS 的「分享」，不声明 favorites 的 QQ 行冒出心形，
   *   点下去只抛一句英文。
   * - `caps`：**主库**的客户端能力（分享要探测服务器、评分写回走 getAdapter()）。
   *   这两项没有按源的探测通路，因此只对主库那些行开放。
   */
  const sourceCaps = useSourceCapabilities()
  /* serverId → 该源账号有没有会员（连上后由 getUser 回填）。
     用 useMemo 派生成稳定对象：直接在选择器里造对象每次渲染都是新引用，
     会一路废掉 SongRow 的 memo。 */
  const servers = useServerStore(s => s.servers)
  const sourceAccountVip = useMemo(
    () => Object.fromEntries(servers.map(x => [x.id, x.accountVip])) as Record<string, boolean | undefined>,
    [servers]
  )
  const activeServerId = useServerStore(s => s.activeServerId)
  // 已经问明白文件不在服务器上的歌：整张表算一次，行里只拿一个布尔量
  const missing = useMissingFilesStore(s => s.missing)
  const missingKeys = useMemo(() => liveMissingKeys(missing), [missing])
  // 只调一次：返回值已按内容 memo（引用只随能力/探测结果变），整个对象可以
  // 进 rowCapsOf 与批量操作的依赖；renderRow 仍只解构布尔量，SongRow 的 memo 不受影响
  const primaryCaps = useServerCapabilities()
  const {
    shares: primaryShares,
    rating: primaryRating,
    favorites: primaryFavorites,
    radio: primaryRadio,
  } = primaryCaps
  const handleShare = useCallback((song: Song) => setShareSong(song), [])
  const handleRadio = useCallback(async (song: Song) => {
    const ok = await startRadio({ kind: 'song', id: song.id, name: song.title, serverId: song.serverId })
    if (!ok) toast({ title: t('song.radioUnsupported'), variant: 'destructive' })
  }, [t])

  // 收藏 mutation 提到列表层。此前每一行各持有一个 useMutation 实例，
  // 一千行就是一千个订阅者。
  const toggleStar = useToggleStar()
  const toggleStarRef = React.useRef(toggleStar)
  toggleStarRef.current = toggleStar
  // 多选条的批量收藏：限并发 + 结果一次性落缓存（逐首 mutate 在几千首时会卡死主线程）
  const batchStar = useBatchStar()
  const batchStarRef = React.useRef(batchStar)
  batchStarRef.current = batchStar
  // 回滚由 mutation 自身的 onError 通过缓存完成，这里不再传每次调用的回调——
  // 共享 observer 下后一次调用会把前一次的回调顶掉，导致回滚丢失。
  const handleToggleStar = useCallback((song: Song, nextStarred: boolean) => {
    toggleStarRef.current.mutate({ id: song.id, type: 'song', isStarred: !nextStarred, song })
  }, [])

  // ── 多选 ─────────────────────────────────────────────
  const selection = useListSelection(songs, songIdentity)
  const selectionRef = React.useRef(selection)
  selectionRef.current = selection

  // 选择态下点击行只勾选，不播放；非选择态时 handleClick 返回 false，照常播放
  const handleRowClick = useCallback((index: number, event: React.MouseEvent) => {
    if (!selectable) return false
    return selectionRef.current.handleClick(index, event)
  }, [selectable])

  const handleRowLongPress = useCallback((index: number) => {
    if (selectable) selectionRef.current.beginAt(index)
  }, [selectable])

  // songs 变了（切页、加载更多、换服务器）就把选择清掉，
  // 否则选择条会显示一个用户看不见的旧选区。
  // 签名只取长度和首尾 id：调用方多是 flatMap 出来的新数组，逐项拼串会在
  // 上万首的库上每次渲染都白跑一遍，而这三个值已经能覆盖换页/换库/加载更多。
  const songsIdentity = `${songs.length}:${songs[0]?.id ?? ''}:${songs[songs.length - 1]?.id ?? ''}`
  const clearSelection = selection.clear
  useEffect(() => { clearSelection() }, [songsIdentity, clearSelection])

  // Esc 退出选择态
  useEffect(() => {
    if (!selection.active) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') clearSelection() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selection.active, clearSelection])

  const [batchPlaylistSongs, setBatchPlaylistSongs] = React.useState<Song[] | null>(null)

  // 解构出稳定引用喂给 renderRow：整个 selection 对象每次选中都换新，
  // 直接依赖它等于每次都重建 renderRow，把 SongRow 的 memo 全部作废。
  const { isSelected, active: selectionActive } = selection

  const selectionActions: SelectionBarAction[] = useMemo(() => {
    const picked = () => selectionRef.current.selectedItems()
    return [
      {
        key: 'play', label: t('action.play'), icon: 'play',
        onClick: () => { const list = picked(); if (list.length) { playAllInOrder(list); clearSelection() } },
      },
      {
        key: 'next', label: t('action.playNext'), icon: 'next',
        onClick: () => {
          const list = picked()
          if (!list.length) return
          playNextInQueue(list)
          toast({ title: t('queue.insertedNext', { count: list.length }) })
          clearSelection()
        },
      },
      {
        key: 'playlist', label: t('action.addToPlaylist'), icon: 'playlist',
        onClick: () => { const list = picked(); if (list.length) setBatchPlaylistSongs(list) },
      },
      {
        key: 'star', label: t('action.favorite'), icon: 'star',
        onClick: () => {
          const list = picked().filter(song => !song.starred)
          if (!list.length) {
            toast({ title: t('song.allFavorited') })
            return
          }
          /*
           * 批量收藏同样按**每首歌自己的来源**发。
           *
           * 行级早就按能力藏掉了心形，但多选条是一个按钮打一整批：选区里混着
           * 不声明 favorites 的音源时，那几首会拿着插件的 id 去调另一个服务器的
           * star——请求发错地方，而用户看到的只是一片红心里少了几颗，说不出
           * 是哪几首没成。这里先按来源筛一遍，跳过了几首就明说几首。
           */
          // 行级能力回落统一走 rowCapsOf（阶段 4.1）：歌曲自己的源 > 主库 > 全空
          const supported = list.filter(
            song => rowCapsOf(sourceCaps, song.serverId, primaryCaps).favorites
          )
          const skipped = list.length - supported.length
          if (!supported.length) {
            // 一首都发不出去时不清选区：用户还可以改选，或者去那几个音源里手动收藏
            toast({ title: t('song.favoriteSkipped', { count: skipped }) })
            return
          }
          // 没跳过就什么也不说：一句「已跳过 0 首」只会让人以为出了事
          if (skipped > 0) toast({ title: t('song.favoriteSkipped', { count: skipped }) })
          clearSelection()
          void batchStarRef.current.mutateAsync({ songs: supported }).then(({ succeeded, failed }) => {
            // 部分失败要如实说：成功几首、失败几首
            if (failed.length > 0) {
              toast({
                title: t('song.favoritePartial', { ok: succeeded.length, failed: failed.length }),
                variant: 'destructive',
              })
            }
          }, () => {})
        },
      },
      {
        key: 'all', label: t('action.selectAll'), icon: 'all',
        onClick: () => selectionRef.current.selectAll(),
      },
    ]
    // t 的引用随语言变（见 i18n/useT），因此它本身就是这里需要的那个依赖
  }, [clearSelection, t, sourceCaps, primaryCaps])

  const renderRow = useCallback((song: Song, index: number) => {
    const note = noteOf?.(song, index)
    const movedMeta = phone && !compact ? metaOf?.(song, index) : undefined
    /**
     * 这一行来源的能力快照。取不到时（歌曲来自已断开的源、或者根本没跑聚合
     * 链路的旧调用方）回落主库那几项——那正是改动前的行为，不因为多源改造
     * 让单源用户的入口凭空消失。
     */
    const rowCaps = sourceCaps[song.serverId]
    // 分享与评分的写回都打主库适配器（ShareDialog / StarRating 用 getAdapter()），
    // 非主库的行给了入口也只会写错服务器
    const isPrimaryRow = song.serverId === activeServerId
    // 只有**确知**没有会员才标灰：还没问到账号信息时不做任何暗示
    const accountLacksVip = sourceAccountVip[song.serverId] === false
    return (
      <SongRow
        key={song.id + '-' + index}
        accountLacksVip={accountLacksVip}
        song={song}
        index={index}
        isCurrentSong={currentSongId === song.id}
        isPlaying={isPlaying && currentSongId === song.id}
        showCover={showCover}
        showAlbum={showAlbum}
        showIndex={withIndex}
        sourceBadge={sourceBadge}
        alternates={getAlternates?.(index)}
        onReplace={onReplace}
        onPlayIndex={handlePlayIndex}
        onPlaylistAdd={handlePlaylistAdd}
        onToggleStar={handleToggleStar}
        canFavorite={rowCaps ? rowCaps.favorites : primaryFavorites}
        onShare={isPrimaryRow && primaryShares ? handleShare : undefined}
        onRemove={onRemove}
        onRadio={(rowCaps ? rowCaps.radio : primaryRadio) ? handleRadio : undefined}
        canRate={isPrimaryRow && primaryRating}
        selected={isSelected(songIdentity(song, index))}
        selectionActive={selectionActive}
        onRowClick={selectable ? handleRowClick : undefined}
        onLongPress={selectable ? handleRowLongPress : undefined}
        fileGone={missingKeys.has(fileKey(song))}
        meta={metaOf?.(song, index)}
        note={movedMeta && note ? `${movedMeta}\u2002${note}` : movedMeta ?? note}
        compact={tight}
      />
    )
  }, [missingKeys, metaOf, noteOf, compact, phone, tight, currentSongId, isPlaying, showCover, showAlbum, withIndex, sourceBadge, getAlternates, onReplace, handlePlayIndex,
      handlePlaylistAdd, handleToggleStar, sourceCaps, sourceAccountVip, activeServerId,
      primaryShares, primaryRating, primaryFavorites, primaryRadio,
      handleShare, handleRadio, isSelected, selectionActive, selectable,
      handleRowClick, handleRowLongPress, onRemove])

  // 行自带 12px 内边距（悬停底色要用），往外让出来，封面才和页面标题对齐
  const listClass = cn('-mx-3', className)

  return (
    <>
      {songs.length > VIRTUALIZE_THRESHOLD && !maxRows ? (
        <VirtualSongRows
          songs={songs}
          className={listClass}
          renderRow={renderRow}
          headings={headings}
          listRef={listRef}
          onTopIndexChange={onTopIndexChange}
        />
      ) : (
        <PlainSongRows
          songs={maxRows ? songs.slice(0, maxRows) : songs}
          className={listClass}
          renderRow={renderRow}
          headings={headings}
          listRef={listRef}
        />
      )}

      {selectable && (
        <SelectionBar
          count={selection.count}
          total={songs.length}
          actions={selectionActions}
          onClear={clearSelection}
        />
      )}

      <AddToPlaylistDialog
        open={batchPlaylistSongs !== null}
        onOpenChange={open => {
          if (!open) {
            setBatchPlaylistSongs(null)
            clearSelection()
          }
        }}
        songs={batchPlaylistSongs ?? []}
      />

      <AddToPlaylistDialog
        open={playlistAddSong !== null}
        onOpenChange={open => { if (!open) setPlaylistAddSong(null) }}
        songs={playlistAddSong ? [playlistAddSong] : []}
      />

      <ShareDialog
        open={shareSong !== null}
        onOpenChange={open => { if (!open) setShareSong(null) }}
        target={shareSong ? { ids: [shareSong.id], label: shareSong.title, kind: 'song' } : null}
      />
    </>
  )
}

/**
 * 超过这个行数才启用虚拟滚动。
 * 专辑详情之类的短列表直接实挂更简单，也避免测量带来的首帧抖动。
 */
const VIRTUALIZE_THRESHOLD = 60
/** 长按多久算「进入选择态」 */
/**
 * 行能不能拖：有触控板或鼠标时才开（iPad 接妙控板、桌面）。
 * 纯触屏上长按是进入多选的唯一入口，draggable 会让系统抢走这次长按去「拎起」行。
 */
const canDragRows = typeof window !== 'undefined' && window.matchMedia('(any-pointer: fine)').matches

const LONG_PRESS_MS = 480
/** 长按期间允许的手指位移，超过就当成滚动 */
const LONG_PRESS_SLOP = 10
/** 行高估计值：44px 封面 + 上下 8px 内边距；分组标题另算 */
const ESTIMATED_ROW_HEIGHT = 60
const ESTIMATED_HEADING_HEIGHT = 48

/** 分组标题：首字母、日期 */
function RowHeading({ text }: { text: string }) {
  return (
    <h3 className="num flex h-12 items-end px-3 pb-1.5 font-display text-[17px] font-semibold leading-none tracking-[-0.01em] text-ink-2">
      {text}
    </h3>
  )
}

/** 短列表：整张实挂 */
function PlainSongRows({
  songs, className, renderRow, headings, listRef,
}: {
  songs: Song[]
  className?: string
  renderRow: (song: Song, index: number) => React.ReactNode
  headings?: ReadonlyMap<number, string>
  listRef?: React.Ref<SongListHandle>
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  useImperativeHandle(listRef, () => ({
    scrollToIndex: index => {
      const row = containerRef.current?.querySelector<HTMLElement>(`[data-song-index="${index}"]`)
      const scroller = findScrollParent(containerRef.current)
      if (!row || !scroller) return
      const target = headings?.has(index) ? (row.previousElementSibling ?? row) : row
      scroller.scrollTop += target.getBoundingClientRect().top
        - scroller.getBoundingClientRect().top - toolbarHeight(scroller)
    },
  }), [headings])
  return (
    <div ref={containerRef} className={cn('song-list flex flex-col', className)}>
      {songs.map((song, index) => {
        const heading = headings?.get(index)
        const row = renderRow(song, index)
        return heading === undefined ? row : (
          <React.Fragment key={`h-${index}-${song.id}`}>
            <RowHeading text={heading} />
            {row}
          </React.Fragment>
        )
      })}
    </div>
  )
}

/**
 * 虚拟滚动容器。
 *
 * 此前完全没有虚拟化：每点一次「加载更多」就实挂 100 行且无上限，
 * 一千首约 2.8 万个 DOM 节点，一万首约 28 万，滚动掉到个位数 FPS，
 * hover 样式还会触发整档样式重算，移动端 WebView 最终 OOM。
 */
function VirtualSongRows({
  songs,
  className,
  renderRow,
  headings,
  listRef,
  onTopIndexChange,
}: {
  songs: Song[]
  className?: string
  renderRow: (song: Song, index: number) => React.ReactNode
  headings?: ReadonlyMap<number, string>
  listRef?: React.Ref<SongListHandle>
  onTopIndexChange?: (index: number) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  /**
   * 滚动容器尺寸的版本号。
   *
   * 虚拟化在 outerSize 为 0 时算出的可视区间是空的，一行都不渲染。
   * 容器在挂载那一刻高度为 0 是会发生的——后台标签页、尚未完成布局、
   * 或窗口本身没有尺寸。此时若不再触发一次渲染，虚拟化就永远停在空列表上。
   * 这里在容器「从无尺寸变为有尺寸」时推进版本号，逼出一次重渲染。
   */
  const [sizeEpoch, setSizeEpoch] = useState(0)

  useLayoutEffect(() => {
    const parent = findScrollParent(containerRef.current)
    setScrollEl(parent)
    if (!parent || !containerRef.current) return

    /** 列表在滚动容器里的偏移量，虚拟化据此换算可视区间 */
    const measure = () => {
      const el = containerRef.current
      if (!el) return
      const top = el.getBoundingClientRect().top
        - parent.getBoundingClientRect().top
        + parent.scrollTop
      setScrollMargin(prev => (Math.abs(prev - top) > 1 ? top : prev))
    }
    measure()

    // 偏移量会因为列表之外的原因变化：离线横幅 / 续播提示 / 更新提示出现或消失、
    // 头部封面加载完成、窗口缩放。只按 songs.length 测一次的话，
    // 这些情况下行的定位会整体错位。
    let hadSize = parent.clientHeight > 0
    const onResize = () => {
      measure()
      const hasSize = parent.clientHeight > 0
      if (hasSize && !hadSize) setSizeEpoch(v => v + 1)
      hadSize = hasSize
    }

    const observer = new ResizeObserver(onResize)
    observer.observe(parent)
    if (containerRef.current.parentElement) observer.observe(containerRef.current.parentElement)
    window.addEventListener('resize', onResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [songs.length])

  const virtualizer = useVirtualizer({
    count: songs.length,
    getScrollElement: () => scrollEl,
    estimateSize: index => ESTIMATED_ROW_HEIGHT + (headings?.has(index) ? ESTIMATED_HEADING_HEIGHT : 0),
    overscan: 12,
    scrollMargin,
    scrollPaddingStart: toolbarHeight(scrollEl),
  })

  // 换了排法：同一个下标上的行可能多了或少了分组标题，量过的高度作废
  const headingsRef = useRef(headings)
  useLayoutEffect(() => {
    if (headingsRef.current === headings) return
    headingsRef.current = headings
    virtualizer.measure()
  }, [headings, virtualizer])

  useImperativeHandle(listRef, () => ({
    scrollToIndex: index => virtualizer.scrollToIndex(index, { align: 'start' }),
  }), [virtualizer])

  const items = virtualizer.getVirtualItems()

  const topIndex = onTopIndexChange
    ? virtualizer.getVirtualItemForOffset((virtualizer.scrollOffset ?? 0) + toolbarHeight(scrollEl) + 1)?.index ?? 0
    : 0
  useEffect(() => { onTopIndexChange?.(topIndex) }, [onTopIndexChange, topIndex])

  // 兜底：容器还没有尺寸时虚拟化算不出可视区间。与其给用户一个空列表，
  // 不如先实挂开头的一屏，等尺寸就绪后 sizeEpoch 推进再切回虚拟化。
  if (!items.length && songs.length) {
    return (
      <div
        ref={containerRef}
        data-size-epoch={sizeEpoch}
        className={cn('song-list flex flex-col', className)}
      >
        {songs.slice(0, VIRTUALIZE_THRESHOLD).map(renderRow)}
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      data-size-epoch={sizeEpoch}
      className={cn('', className)}
      style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
    >
      {items.map(item => (
        <div
          key={item.key}
          data-index={item.index}
          ref={virtualizer.measureElement}
          className="absolute left-0 w-full"
          style={{ transform: `translateY(${item.start - scrollMargin}px)` }}
        >
          {headings?.has(item.index) && <RowHeading text={headings.get(item.index)!} />}
          {renderRow(songs[item.index], item.index)}
        </div>
      ))}
    </div>
  )
}

interface SongRowProps {
  song: Song
  index: number
  isCurrentSong: boolean
  isPlaying: boolean
  showCover: boolean
  showAlbum: boolean
  showIndex: boolean
  /** 聚合场景：标题旁渲染来源徽标 */
  sourceBadge?: boolean
  /** 多来源备选（含当前代表）；≥2 时徽标可点开切换菜单 */
  alternates?: Song[]
  onReplace?: (index: number, song: Song) => void
  onPlayIndex: (index: number) => void
  onPlaylistAdd?: (song: Song) => void
  onToggleStar: (song: Song, nextStarred: boolean) => void
  /** 该行来源的账号确知没有会员：VIP 标记标灰并换一句说得更明白的提示 */
  accountLacksVip?: boolean
  /** 该行来源声明了 favorites 才渲染心形（PROTOCOL §6：缺失时入口不出现） */
  canFavorite?: boolean
  /** 服务器不支持时为 undefined，对应菜单项直接不出现 */
  onShare?: (song: Song) => void
  /** 稳定引用；行内带上自己的 index 调用，避免每次渲染都造新闭包废掉 memo */
  onRemove?: (index: number) => void
  onRadio?: (song: Song) => void
  canRate?: boolean
  selected?: boolean
  selectionActive?: boolean
  /** 返回 true 表示这次点击被选择逻辑吃掉了，不要播放 */
  onRowClick?: (index: number, event: React.MouseEvent) => boolean
  onLongPress?: (index: number) => void
  /** 服务器明确说过这首歌的文件不在了：封面变灰、写明原因，仍然点得动（文件可能刚放回去） */
  fileGone?: boolean
  meta?: string
  note?: string
  compact?: boolean
}

// React.memo：只有 props 变化时才重渲染，播放进度更新不会触发歌曲行重渲染
const SongRow = React.memo(function SongRow({
  song,
  accountLacksVip,
  index,
  isCurrentSong,
  isPlaying,
  showCover,
  showAlbum,
  showIndex,
  sourceBadge,
  alternates,
  onReplace,
  onPlayIndex,
  onPlaylistAdd,
  onToggleStar,
  canFavorite = true,
  onShare,
  onRemove,
  onRadio,
  canRate,
  selected,
  selectionActive,
  onRowClick,
  onLongPress,
  fileGone = false,
  meta,
  note,
  compact = false,
}: SongRowProps) {
  // 收藏状态直接读缓存里的这一条：mutation 的 onMutate 会同步就地改写缓存，
  // 视觉反馈依然是即时的，而且失败回滚也走同一条通路，不会出现两套真相。
  const localStarred = !!song.starred
  const { t } = useT()
  const navigate = useNavigate()
  // 行是 memo 的，封面 URL 只在这首歌变化时才重算；按歌曲来源取适配器
  const coverUrl = useMemo(
    () => song.coverArt ? (findAdapterFor(song.serverId)?.getCoverUrl(song.coverArt, 64) ?? undefined) : undefined,
    [song.coverArt, song.serverId]
  )

  // 稳定的 handlePlay，只依赖 index 和 onPlayIndex（均为稳定引用）
  const handlePlay = useCallback(() => onPlayIndex(index), [onPlayIndex, index])

  /**
   * 行点击：先给多选一次机会。⌘/Ctrl 点选、Shift 连选、以及已经在选择态时的
   * 普通点击都由它吃掉；其余情况照旧播放。
   */
  /**
   * 长按已经触发过，接下来那一次 click 要吞掉。
   *
   * 触摸端在 touchend 之后还会补发一个合成 click。长按把这一行选中之后，
   * 那个 click 走到 handleRowClick，看到选择集非空，于是**立刻把刚选中的这行
   * 取消掉**——长按在触摸端是进入选择态的唯一入口，等于整个功能不可用。
   */
  const longPressFired = useRef(false)

  const handleRowClick = useCallback((e: React.MouseEvent) => {
    // 长按刚刚把这一行选中，紧跟着的合成 click 不能再把它取消掉
    if (longPressFired.current) {
      longPressFired.current = false
      return
    }
    if (onRowClick?.(index, e)) return
    handlePlay()
  }, [onRowClick, index, handlePlay])

  /**
   * 长按进入选择态——触摸端没有修饰键，这是唯一的入口。
   * 手指移动超过 10px 就当成滚动，取消计时。
   */
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressOrigin = useRef<{ x: number; y: number } | null>(null)
  const cancelPress = useCallback(() => {
    if (pressTimer.current) clearTimeout(pressTimer.current)
    pressTimer.current = null
    pressOrigin.current = null
  }, [])
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (!onLongPress) return
    // 上一次没走完的计时必须先清掉，否则多指连点会留下孤儿计时器
    if (pressTimer.current) clearTimeout(pressTimer.current)
    const touch = e.touches[0]
    if (!touch) return
    longPressFired.current = false
    pressOrigin.current = { x: touch.clientX, y: touch.clientY }
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null
      longPressFired.current = true
      onLongPress(index)
    }, LONG_PRESS_MS)
  }, [onLongPress, index])
  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    const origin = pressOrigin.current
    if (!origin) return
    const touch = e.touches[0]
    if (!touch) return
    if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > LONG_PRESS_SLOP) {
      cancelPress()
    }
  }, [cancelPress])
  useEffect(() => cancelPress, [cancelPress])

  const handleToggleStar = (e: React.MouseEvent) => {
    e.stopPropagation()
    onToggleStar(song, !localStarred)
  }

  const handleNavigateArtist = (e: React.MouseEvent) => {
    if (song.artistId) {
      e.stopPropagation()
      // 混合列表里 artistId 属于 song.serverId 那个源，跳转必须带上，否则详情页按主库查会落空
      navigate(detailPath('artists', song.artistId, song.serverId))
    }
    // 无 artistId 时不 stopPropagation，click 冒泡到行级 onClick → 触发播放
  }

  const handleNavigateAlbum = (e: React.MouseEvent) => {
    if (song.albumId) {
      e.stopPropagation()
      navigate(detailPath('albums', song.albumId, song.serverId))
    }
  }

  /* 电视：整行就是焦点（确认键播放），按右进入行内的收藏 / 更多（lib/spatialNav 的 data-nav-row） */
  const tv = useTvMode()
  const handleRowKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    handlePlay()
  }, [handlePlay])

  /* iPadOS 触控板双指点按 / 桌面右键：打开这一行的「更多」菜单（与行末那颗键同一个菜单） */
  const [menuOpen, setMenuOpen] = useState(false)
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setMenuOpen(true)
  }, [])

  return (
    <div
      className={cn('song-row group relative', isCurrentSong && 'is-current', selected && 'bg-lime/15')}
      tabIndex={tv ? 0 : undefined}
      role={tv ? 'button' : undefined}
      aria-label={tv ? `${song.title} · ${song.artist}` : undefined}
      data-nav-row={tv ? '' : undefined}
      onKeyDown={tv ? handleRowKeyDown : undefined}
      onClick={handleRowClick}
      onContextMenu={handleContextMenu}
      draggable={canDragRows}
      onDragStart={canDragRows ? (e) => startSongDrag(e, [song]) : undefined}
      onDragEnd={canDragRows ? endSongDrag : undefined}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={cancelPress}
      onTouchCancel={cancelPress}
      data-song-index={index}
      aria-selected={selectionActive ? !!selected : undefined}
      data-selected={selected ? '' : undefined}
    >
      {/* 序号：等宽数字 01–NN；当前播放行变成三根跳动的柱；hover 浮现青柠的圆播放键 */}
      {showIndex && (
        <div className="w-8 flex-shrink-0 relative flex items-center justify-center">
          {/* 默认：序号 / EQ */}
          <span
            className={cn(
              'num text-[13px] font-medium transition-opacity duration-2 group-hover:opacity-0',
              isCurrentSong ? 'text-leaf' : 'text-ink-3'
            )}
          >
            {isPlaying && isCurrentSong ? (
              <span className="playing-bar">
                <span /><span /><span />
              </span>
            ) : (
              String(index + 1).padStart(2, '0')
            )}
          </span>
          {/* hover：青柠圆播放键（绝对定位叠在序号上）*/}
          <button
            onClick={(e) => { e.stopPropagation(); handlePlay() }}
            className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-2 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label={t('action.play')}
            // 电视上整行就是播放键，这颗不进焦点序列
            data-nav-skip={tv ? '' : undefined}
            tabIndex={tv ? -1 : undefined}
          >
            <span className="press-pop flex h-7 w-7 items-center justify-center rounded-pill bg-lime text-lime-ink">
              {isPlaying && isCurrentSong ? (
                <span className="playing-bar" style={{ height: 10 }}>
                  <span /><span /><span />
                </span>
              ) : (
                <Play className="w-2.5 h-2.5" weight="fill" />
              )}
            </span>
          </button>
        </div>
      )}

      {/* 小封面：44px，圆角随尺寸、一圈极细的内描边 */}
      {showCover && (
        <div className={cn('cover-frame h-11 w-11 flex-shrink-0 rounded-[9px] shadow-sm', fileGone && 'opacity-45 grayscale')}>
          <ImageWithFallback
            src={coverUrl}
            alt={song.album}
            fallbackType="album"
            className="w-full h-full"
            songId={song.id}
            songServerId={song.serverId}
            customCoverParams={{ type: 'song', title: song.title, artist: song.artist, album: song.album, path: song.path }}
          />
        </div>
      )}

      {/* 歌曲信息：曲名 + 小字歌手（字号只差一档，层级靠字重与墨色） */}
      <div className="flex-1 min-w-0">
        <p className={cn(
          'song-title text-[15px] font-semibold leading-snug line-clamp-1 transition-colors duration-2',
          isCurrentSong ? 'text-leaf' : fileGone ? 'text-ink-3' : 'text-ink'
        )}>
          {spaceCJK(song.title)}
          {/* VIP 标识抽成 VipTag（队列抽屉 / 播放条共用同一枚，样式见那里） */}
          <VipTag song={song} accountLacksVip={accountLacksVip} />
          {sourceBadge && (alternates && alternates.length > 1 ? (
            <SourceSwitchMenu song={song} alternates={alternates} onPick={alt => onReplace?.(index, alt)} />
          ) : (
            <SourceBadge serverId={song.serverId} className="ml-1.5 align-baseline inline-block translate-y-[-1px]" />
          ))}
        </p>
        {/* 截断放在按钮自己身上：WebKit 的 line-clamp 遇到行内块（button）不论放不放得下都补「…」 */}
        <p className="mt-0.5 flex min-w-0 gap-x-2.5 text-[13.5px] text-ink-3">
          <button
            type="button"
            onClick={handleNavigateArtist}
            className={cn(
              'min-w-0 truncate text-left transition-colors duration-2',
              song.artistId ? 'cursor-pointer hover:text-leaf' : ''
            )}
          >
            {song.artist ? spaceCJK(song.artist) : t('artist.unknown')}
          </button>
          {note && <span className="num flex-none">{note}</span>}
          {fileGone && <span className="flex-none text-warn-ink">{t('song.fileGone')}</span>}
        </p>
      </div>

      {/* 专辑名（大屏才显示）*/}
      {showAlbum && !compact && (
        <div className="hidden min-w-0 flex-1 px-4 wide:block">
          <p className="flex min-w-0 text-[13.5px] text-ink-3">
            <button
              type="button"
              onClick={handleNavigateAlbum}
              className={cn(
                'min-w-0 truncate text-left transition-colors duration-2',
                song.albumId ? 'cursor-pointer hover:text-leaf' : ''
              )}
            >
              {spaceCJK(song.album)}
            </button>
          </p>
        </div>
      )}

      {/* 收藏（CSS hover 控制显隐）；来源不声明 favorites 时整个按钮不出现 */}
      {canFavorite && !compact && (
        <button
          onClick={handleToggleStar}
          className={cn(
            'press-pop grid h-9 w-9 flex-shrink-0 place-items-center rounded-pill hover:bg-ink/[0.06]',
            localStarred
              ? 'opacity-100 text-ink-3 hover:text-ink'
              // 触屏没有 hover：这里若保持 opacity-0，未收藏的歌在手机上
              // 根本没有收藏入口（已收藏的是实心常显，所以只有这一支有问题）
              : '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 text-ink-3 hover:text-leaf'
          )}
          aria-label={localStarred ? t('player.unfavorite') : t('player.favorite')}
        >
          <HeartGlyph on={localStarred} size={16} />
        </button>
      )}

      {/* 时长：mono tabular */}
      {!compact && (
        <span className="num w-14 flex-shrink-0 text-right text-[13px] text-ink-3">
          {meta ?? formatDuration(song.duration)}
        </span>
      )}

      {/* 更多操作（CSS hover 控制显隐）*/}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            onClick={(e) => e.stopPropagation()}
            /**
             * 触屏上没有 hover，`opacity-0 group-hover:opacity-100` 意味着这个
             * 按钮永远是透明的——手机上整行只有标题、歌手、时长，分享/加入歌单/
             * 查看专辑全都够不着。用 `@media (hover: hover)` 精确区分：
             * 有悬停能力的设备保持「浮现」的克制，触屏设备一律常显。
             *
             * focus-visible 那条是给键盘的：Tab 过来时按钮必须可见，
             * 否则焦点会停在一个看不见的控件上。
             */
            className="press-pop grid h-9 w-9 flex-shrink-0 place-items-center rounded-pill text-ink-2 hover:bg-ink/[0.06] hover:text-ink [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            aria-label={t('action.more')}
          >
            <DotsThree className="w-4 h-4" weight="bold" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <div className="hairline-b mb-1 px-3 py-2">
            <p className="font-semibold text-sm truncate">{song.title}</p>
            <p className="mt-0.5 truncate text-xs text-ink-3">{song.artist}</p>
          </div>

          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handlePlay() }} className="gap-2">
            <Play className="w-4 h-4" weight="fill" />
            {t('song.playNow')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={(e) => { e.stopPropagation(); playNextInQueue([song]) }}
            className="gap-2"
          >
            <Plus className="w-4 h-4" />
            {t('action.playNext')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />

          {canFavorite && (
            <DropdownMenuItem onClick={handleToggleStar} className="gap-2">
              <Heart className={cn('w-4 h-4', localStarred ? 'text-leaf' : '')} weight={localStarred ? 'fill' : 'regular'} />
              {localStarred ? t('player.unfavorite') : t('player.favorite')}
            </DropdownMenuItem>
          )}

          {onRadio && (
            <DropdownMenuItem
              onClick={(e) => { e.stopPropagation(); void onRadio(song) }}
              className="gap-2"
            >
              <BroadcastIcon className="w-4 h-4" />
              {t('song.startRadio')}
            </DropdownMenuItem>
          )}

          {canRate && (
            <div className="flex items-center justify-between px-3 py-2">
              <span className="text-xs text-ink-3">{t('song.rating')}</span>
              <StarRating id={song.id} value={song.userRating} size={13} />
            </div>
          )}

          {song.artistId && (
            <DropdownMenuItem onClick={handleNavigateArtist} className="gap-2">
              <MicrophoneStage className="w-4 h-4" />
              {t('song.viewArtist')}
            </DropdownMenuItem>
          )}
          {song.albumId && (
            <DropdownMenuItem onClick={handleNavigateAlbum} className="gap-2">
              <Disc className="w-4 h-4" />
              {t('song.viewAlbum')}
            </DropdownMenuItem>
          )}

          <DropdownMenuSeparator />
          <DropdownMenuItem
            /* 与上面的专辑/歌手跳转同理：混源列表里 id 只在 song.serverId 那个源
               里有意义，不带 ?src= 的话详情页按主库去查，一查一个空 */
            onClick={(e) => {
              e.stopPropagation()
              navigate(detailPath('songs', song.id, song.serverId), { state: { song } })
            }}
            className="gap-2"
          >
            <FileText className="w-4 h-4" />
            {t('song.viewDetail')}
          </DropdownMenuItem>

          {(onPlaylistAdd || onShare || onRemove) && (
            <>
              <DropdownMenuSeparator />
              {onPlaylistAdd && (
                <DropdownMenuItem onClick={() => onPlaylistAdd(song)} className="gap-2">
                  <Plus className="w-4 h-4" />
                  {t('action.addToPlaylist')}
                </DropdownMenuItem>
              )}
              {onShare && (
                <DropdownMenuItem
                  onClick={(e) => { e.stopPropagation(); onShare(song) }}
                  className="gap-2"
                >
                  <ShareNetwork className="w-4 h-4" />
                  {t('share.link')}
                </DropdownMenuItem>
              )}
              {onRemove && (
                <DropdownMenuItem
                  onClick={(e) => { e.stopPropagation(); onRemove(index) }}
                  className="gap-2 text-destructive focus:text-destructive"
                >
                  <Trash className="w-4 h-4" />
                  {t('playlist.removeSong')}
                </DropdownMenuItem>
              )}
            </>
          )}

          <DropdownMenuSeparator />
          <div className="px-3 py-2 space-y-1.5">
            <p className="mb-1 text-[12.5px] font-medium text-ink-3">{t('song.info')}</p>
            {song.duration > 0 && (
              <div className="flex items-center gap-2 text-xs text-ink-2">
                <ClockCounterClockwise className="w-3 h-3 flex-shrink-0" />
                <span className="num">{formatDuration(song.duration)}</span>
              </div>
            )}
            {song.bitRate && (
              <div className="flex items-center gap-2 text-xs text-ink-2">
                <MusicNote className="w-3 h-3 flex-shrink-0" />
                <span className="num">{song.bitRate} kbps</span>
                {song.contentType && (
                  <span className="text-ink-3">{song.contentType.split('/')[1]?.toUpperCase()}</span>
                )}
              </div>
            )}
            {song.year && (
              <div className="flex items-center gap-2 text-xs text-ink-2">
                <Info className="w-3 h-3 flex-shrink-0" />
                <span className="num">{t('song.year', { year: song.year })}</span>
                {song.genre && <span className="text-ink-3">{song.genre}</span>}
              </div>
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})
