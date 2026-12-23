/**
 * 全屏播放器（v6 舞台光）：灯暗下来，舞台被这首歌点亮。
 *
 * 同一首歌，四种排法，按窗口形状与折叠姿态自动选择：
 *   stack      窄窗口（iPhone、Duo 外屏）：封面 / 歌词 / 接下来 三选一，下面是进度与控制；下拉收起
 *   portrait   竖着的大窗口（Duo 展开竖握、iPad 竖屏、半屏分屏）：上面封面配控制，下面歌词或接下来
 *   landscape  横着的窗口（iPad 横屏、Duo 横握、桌面）：左列是你操作的东西，右边一直摆着歌词
 *   cards      iPad / 手机横过来时（设置「横屏卡片模式」）：一叠大封面左右甩着挑歌，底下一条正在播放（CardStage）
 *   tabletop   Duo 半折悬停（useDevicePosture）：折痕以上是歌词，以下是封面带与控制
 *   tv         电视模式（lib/tv）：左边大封面、右边歌词，底下一条进度和一排控制，焦点一开始就在播放键上；
 *              再往下是藏着的「接下来」那一排；八秒不按键控制淡出（components/tv/TvPlayerParts）
 *
 * 舞台：背景是 StageField（封面取色的光场，换歌时新颜色从封面向外漫开），暗场、白字，
 * 与外壳的亮暗主题无关（.stage 在这一层重新声明了中性 token）。只有沉浸样式例外，见下。
 * 封面区只放正在放的这一张（甩封面切歌）。挑下一首是另一件事：横过来就是卡片叠（接下来 / 推荐 / 专辑 / 歌单 / 收藏），
 * 竖着的正在播放不挂任何「去挑歌」的按钮。
 * 想要唱片感时用设置里的圆形封面（随播放慢慢转），不做拟物的 3D 黑胶。
 * 沉浸（设置里的第三种封面样式，参考 QQ 音乐）：封面不再是卡片而是画面本身（ImmersiveArt）——
 *   横屏贴左、高度等于整屏，右边是歌名和左对齐的歌词，底下整宽一条进度和控制；
 *   竖屏顶满屏宽、贴到最上面，看歌词时退成淡淡的底。
 *   底色是封面上中下三段颜色连成的渐变（StageField tone="cover"，算法在 coverField.ts），
 *   文字深浅跟着底色换（.stage-ink-dark / .stage-ink-light）；取不到封面颜色时退回亮一档的暗场（tone="mid"）。
 *   只在 stack / portrait / landscape 生效，而且要有封面：没有封面、或封面都加载失败，这首歌退回方形。
 *   选了沉浸，横屏卡片叠的「自动」让位给它（「总是」照旧是卡片叠）。
 * 开合：打开时舞台淡入、封面从迷你条的位置飞过来，其余内容错开升起；收起原路飞回（共享元素，FLIP）。
 * 只动 opacity / transform；光场的 WebGL 等开场落定再点亮，不和动画抢主线程。
 *
 * 性能：细粒度 selector，不订阅 currentTime；进度条与歌词各自订阅。
 */

import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, memo, useSyncExternalStore } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import type { Song } from '@/api/types'
import { useNavigate } from 'react-router-dom'
import { detailPath } from '@/utils/detailPath'
import {
  SkipBack, SkipForward,
  Repeat, RepeatOnce, Shuffle, ArrowsDownUp,
  SpeakerHigh, SpeakerX, SpeakerLow,
  CaretDown, DotsThree, Info, Clock, MusicNote, VinylRecord, MicrophoneStage, SteeringWheel, ShareNetwork, Moon, Faders,
  ListPlus, FileText, Queue,
} from '@phosphor-icons/react'
import { animate, motion, useMotionValue, useReducedMotion, type MotionStyle } from 'motion/react'
import { cn } from '@/lib/utils'
import { useT } from '@/i18n'
import { usePlayerStore, type RepeatMode } from '@/store/playerStore'
import { useWindowClass, needsTrafficLightInset, isNativePlatform } from '@/lib/platform'
import { haptic } from '@/lib/haptics'
import { EASE_OUT, SPRING_MORPH, SPRING_PRESS, SPRING_SMOOTH, SPRING_SNAPPY, prefersReducedMotion } from '@/lib/motion'
import { markSkip } from '@/lib/skipDirection'
import { notePauseReason } from '@/lib/playbackTrail'
import { useDevicePosture } from '@/hooks/useDevicePosture'
import { seekHowl } from '@/hooks/useAudioEngine'
import { useLyricsQuery, useToggleStar } from '@/hooks/useServerQueries'
import { useSourceCapabilities } from '@/hooks/useSourceQueries'
import { sourceSupportsFavorites } from '@/services/heartCapability'
import { useCoverUrl, usePinnedCover } from '@/hooks/useCoverUrl'
import { LyricDisplay } from './LyricDisplay'
import { UpNextList } from './UpNextList'
import { StageField } from './StageField'
import { coverField, rgbCss, type StageInk } from './coverField'
import { useArtLightStore } from '@/store/artLightStore'
import { CurrentCover } from './CurrentCover'
import { ImmersiveArt, artKey } from './ImmersiveArt'
import { CardStage, CardTabs, type CardTab } from './CardStage'
import { HeartGlyph, PlayPauseGlyph } from './glyphs'
import { CoverImage } from '@/components/common/CoverImage'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatDuration } from '@/utils/formatters'
import { spaceCJK } from '@/utils/cjkTypography'
import { useSettingsStore } from '@/store/settingsStore'
import { useServerStore } from '@/store/serverStore'
import { SourceBadge } from '@/components/sources/SourceBadge'
import { AddToPlaylistDialog } from '@/components/music/AddToPlaylistDialog'
import { ShareDialog } from '@/components/music/ShareDialog'
import { EffectsDialog } from '@/components/settings/EffectsSettings'
import { fxPlatformSupported } from '@/audio/effects/runtime'
import { PRESETS } from '@/components/player/SleepTimerMenu'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { useServerCapabilities } from '@/hooks/useServerCapabilities'
import { useTvMode } from '@/lib/tv'
import { useTvIdle, TvUpNextRow } from '@/components/tv/TvPlayerParts'


type Layout = 'stack' | 'portrait' | 'landscape' | 'cards' | 'tabletop' | 'tv'
type PaneView = 'lyrics' | 'queue'

const LANDSCAPE_QUERY = '(orientation: landscape)'
/** 卡片叠要的高度：再矮（手机横过来）就塞不下一叠大封面和底下的控制 */
const CARDS_TALL_QUERY = '(min-height: 560px)'
/** 主要靠手指操作的设备：原生壳，或者主指针是粗的（平板 / 手机浏览器） */
const TOUCH_QUERY = '(pointer: coarse)'
/** 矮窗口（手机横过来）：沉浸横屏的歌名、控制收小一档，歌词才留得下几行 */
const SHORT_QUERY = '(max-height: 519px)'
function useMedia(query: string) {
  return useSyncExternalStore(
    cb => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', cb)
      return () => mql.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches
  )
}

/** 舞台上的次要键：白色图标，hover 铺一层白的薄底，按下收一点 */
const softBtnBase =
  'press-pop grid flex-none place-items-center rounded-pill text-ink-2 ' +
  'hover:bg-ink/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40'
/**
 * 全屏歌词的字号是设置值的几倍。手机一列窄，用 LyricDisplay 的默认 1.4；
 * 平板和电脑的歌词栏宽，字大一档、一屏少放几行，当前行才压得住场（沉浸横屏那一栏最宽，再大一点）。
 */
const LYRIC_SCALE_WIDE = 1.6
const LYRIC_SCALE_SIDE = 1.75

/** 开关类按下是青柠；收藏按下只是亮白（叶绿 / 青柠只给播放、进度和「当前」） */
const softBtn = `${softBtnBase} aria-pressed:text-leaf`

/** 舞台上的圆形工具键（更多）：一枚半透明的玻璃小圆 */
const chipBtn =
  'press-pop grid h-11 w-11 flex-none place-items-center rounded-pill bg-ink/[0.1] text-ink ' +
  'shadow-hair hover:bg-ink/[0.16] aria-pressed:bg-ink/[0.2]'

/**
 * 进度行：独立订阅 currentTime / duration / buffered，播放中只有它重渲染。
 * 拖动期间只更新本地值，松手才 seek；松手后 500ms 内忽略回传的旧位置。
 */
const FSProgressBar = memo(function FSProgressBar({ tv = false }: { tv?: boolean }) {
  const { t } = useT()
  const currentTime = usePlayerStore(s => s.currentTime)
  const duration = usePlayerStore(s => s.duration)
  const buffered = usePlayerStore(s => s.buffered)

  const [dragValue, setDragValue] = useState<number | null>(null)
  const releaseGuardRef = useRef<{ target: number; until: number } | null>(null)

  const safeDuration = isFinite(duration) && duration > 0 ? duration : 1
  const guard = releaseGuardRef.current
  const displayTime = dragValue !== null
    ? dragValue
    : guard && performance.now() < guard.until && Math.abs(currentTime - guard.target) > 1
      ? guard.target
      : currentTime
  const playRatio = Math.min(1, displayTime / safeDuration)
  const bufferRatio = Math.min(1, buffered)

  const progressRef = useRef<HTMLDivElement>(null)
  const safeDurationRef = useRef(safeDuration)
  const dragMoveRef = useRef<((e: globalThis.PointerEvent) => void) | null>(null)
  const dragUpRef = useRef<((e: globalThis.PointerEvent) => void) | null>(null)
  safeDurationRef.current = safeDuration

  const clearDragListeners = useCallback(() => {
    if (dragMoveRef.current) {
      document.removeEventListener('pointermove', dragMoveRef.current)
      dragMoveRef.current = null
    }
    if (dragUpRef.current) {
      document.removeEventListener('pointerup', dragUpRef.current)
      document.removeEventListener('pointercancel', dragUpRef.current)
      dragUpRef.current = null
    }
  }, [])

  useEffect(() => {
    const onBlur = () => {
      clearDragListeners()
      setDragValue(null)
    }
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('blur', onBlur)
      clearDragListeners()
    }
  }, [clearDragListeners])

  // Pointer Events 同时覆盖鼠标、触控板与触屏；touch-action:none 防止拖动时页面滚动
  const handlePointerDown = useCallback((e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const rect = progressRef.current?.getBoundingClientRect()
    if (!rect) return
    const getR = (cx: number) => Math.max(0, Math.min(1, (cx - rect.left) / rect.width))
    setDragValue(getR(e.clientX) * safeDurationRef.current)
    e.currentTarget.setPointerCapture?.(e.pointerId)

    const onMove = (me: globalThis.PointerEvent) => {
      setDragValue(getR(me.clientX) * safeDurationRef.current)
    }
    const onUp = (me: globalThis.PointerEvent) => {
      const target = getR(me.clientX) * safeDurationRef.current
      releaseGuardRef.current = { target, until: performance.now() + 500 }
      seekHowl(target)
      setDragValue(null)
      clearDragListeners()
    }
    clearDragListeners()
    dragMoveRef.current = onMove
    dragUpRef.current = onUp
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onUp)
  }, [clearDragListeners])

  // 键盘 seek：←/→ ±5s（电视遥控器一下 10 秒：按着不放也走得快）
  const step = tv ? 10 : 5
  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const target = Math.max(
      0,
      Math.min(
        safeDurationRef.current,
        usePlayerStore.getState().currentTime + (e.key === 'ArrowRight' ? step : -step)
      )
    )
    releaseGuardRef.current = { target, until: performance.now() + 500 }
    seekHowl(target)
  }, [step])

  const sliderProps = {
    onKeyDown: handleKeyDown,
    role: 'slider',
    tabIndex: 0,
    'aria-label': t('player.progress'),
    'aria-valuemin': 0,
    'aria-valuemax': Math.round(safeDuration),
    'aria-valuenow': Math.round(displayTime),
    // 读屏要听到「2:22，共 3:11」，不是裸秒数
    'aria-valuetext': t('player.progressAt', {
      current: formatDuration(Math.round(displayTime)),
      total: formatDuration(Math.round(safeDuration)),
    }),
  } as const

  /* 电视：整条（时间 + 轨道 + 时间）就是一个焦点，拿到焦点时铺一片淡墨底、轨道加粗、拇指出现（index.css 的 .tv-progress）。
     没有指针，不挂拖动 */
  if (tv) {
    return (
      <div {...sliderProps} data-tv-focus="progress" className="tv-progress flex h-9 w-full items-center gap-3.5 rounded-pill px-3 text-[12px] font-medium text-ink-3">
        <span className="num w-10 flex-none">{formatDuration(displayTime)}</span>
        <div className="relative flex h-3.5 flex-1 items-center">
          <div className="tv-progress-rail relative h-1 w-full overflow-hidden rounded-pill bg-ink/20">
            <div className="absolute inset-0 origin-left bg-lime" style={{ transform: `scaleX(${playRatio})` }} />
          </div>
          <div
            className="tv-progress-thumb pointer-events-none absolute top-0 -ml-[7px] h-3.5 w-3.5 rounded-pill bg-ink"
            style={{ left: `${playRatio * 100}%` }}
          />
        </div>
        <span className="num w-10 flex-none text-right">{formatDuration(safeDuration)}</span>
      </div>
    )
  }

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div
        ref={progressRef}
        onPointerDown={handlePointerDown}
        {...sliderProps}
        className="group/track relative flex h-6 w-full cursor-pointer touch-none select-none items-center"
      >
        {/* 按住时轨道加粗：手指底下的东西要看得见 */}
        <div
          className={cn(
            'relative h-[6px] w-full overflow-hidden rounded-pill bg-ink/[0.18] transition-transform duration-3 ease-out group-hover/track:scale-y-[1.35]',
            dragValue !== null && 'scale-y-[1.35]'
          )}
        >
          <div
            className="absolute inset-0 origin-left bg-ink/[0.14] transition-transform duration-500"
            style={{ transform: `scaleX(${bufferRatio})` }}
          />
          <div className="absolute inset-0 origin-left rounded-pill bg-lime" style={{ transform: `scaleX(${playRatio})` }} />
        </div>
        <div
          className={cn(
            'pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-stage-ink shadow-md',
            'transition-[scale] duration-3 ease-press [@media(hover:hover)]:scale-[0.6] [@media(hover:hover)]:group-hover/track:scale-100',
            dragValue !== null && '[@media(hover:hover)]:scale-110'
          )}
          style={{ left: `${playRatio * 100}%` }}
        />
      </div>
      <div className="flex justify-between text-[12.5px] font-medium text-ink-3">
        <span className="num">{formatDuration(displayTime)}</span>
        <span className="num">-{formatDuration(Math.max(0, safeDuration - displayTime))}</span>
      </div>
    </div>
  )
})

/** 打开 / 收起的共享元素动画：读迷你条与播放条在屏幕上的位置 */
function anchorRects() {
  const bar = document.querySelector<HTMLElement>('[data-np-bar]')?.getBoundingClientRect()
  const cover = document.querySelector<HTMLElement>('[data-np-anchor]')?.getBoundingClientRect()
  const valid = (r?: DOMRect) => (r && r.width > 1 && r.height > 1 ? r : undefined)
  return { bar: valid(bar), cover: valid(cover) }
}

export function FullscreenPlayer({ onExited }: { onExited?: () => void } = {}) {
  const navigate = useNavigate()
  const { t } = useT()
  const reduceMotion = useReducedMotion()

  // 细粒度 selector：不订阅 currentTime / duration（由子组件处理）
  const currentSong = usePlayerStore(s => s.currentSong)
  const isOpen = usePlayerStore(s => s.isFullscreen)
  const multiSource = useServerStore(s => s.connectedServerIds.length > 1)
  const isPlaying = usePlayerStore(s => s.isPlaying)
  const streamBuffering = usePlayerStore(s => s.streamBuffering)
  const volume = usePlayerStore(s => s.volume)
  const muted = usePlayerStore(s => s.muted)
  const repeatMode = usePlayerStore(s => s.repeatMode)
  const shuffle = usePlayerStore(s => s.shuffle)
  const queue = usePlayerStore(s => s.queue)
  const queueIndex = usePlayerStore(s => s.queueIndex)
  const shuffledIndexes = usePlayerStore(s => s.shuffledIndexes)
  const togglePlay = usePlayerStore(s => s.togglePlay)
  const next = usePlayerStore(s => s.next)
  const jumpToIndex = usePlayerStore(s => s.jumpToIndex)
  const setVolume = usePlayerStore(s => s.setVolume)
  const toggleMute = usePlayerStore(s => s.toggleMute)
  const setRepeatMode = usePlayerStore(s => s.setRepeatMode)
  const toggleShuffle = usePlayerStore(s => s.toggleShuffle)
  const toggleFullscreen = usePlayerStore(s => s.toggleFullscreen)
  const setFullscreen = usePlayerStore(s => s.setFullscreen)
  const setQueueOpen = usePlayerStore(s => s.setQueueOpen)
  const setCarMode = usePlayerStore(s => s.setCarMode)

  const [showVolumePanel, setShowVolumePanel] = useState(false)
  // 两个对话框都要把「打开那一刻的歌」钉住：填写的这几秒里上一首可能已经播完切走了
  const [playlistSong, setPlaylistSong] = useState<Song | null>(null)
  const [shareSong, setShareSong] = useState<Song | null>(null)
  const [sleepOpen, setSleepOpen] = useState(false)
  const [effectsOpen, setEffectsOpen] = useState(false)
  const sleepTimerAt = usePlayerStore(s => s.sleepTimerAt)
  const setSleepTimer = usePlayerStore(s => s.setSleepTimer)
  const capabilities = useServerCapabilities()
  const activeServerId = useServerStore(s => s.activeServerId)

  /* 排法：先看折叠姿态，再看窗口档位与横竖 */
  const wc = useWindowClass()
  const posture = useDevicePosture()
  const landscape = useMedia(LANDSCAPE_QUERY)
  const tallEnough = useMedia(CARDS_TALL_QUERY)
  const coarse = useMedia(TOUCH_QUERY)
  const short = useMedia(SHORT_QUERY)
  const cardMode = useSettingsStore(s => s.playerCardMode)
  const coverShape = useSettingsStore(s => s.coverShape)
  const isCircle = coverShape === 'circle'
  const wantsImmersive = coverShape === 'immersive'
  // 横过来就是挑歌的姿势：iPad / 手机横屏自动换成卡片叠；设置里可以关掉，或者让电脑上的横屏窗口也用。
  // 选了沉浸样式时「自动」让位给沉浸（按设置判断、不看这首有没有封面：不然有图没图的歌之间排法来回跳）
  const cards = landscape && tallEnough && (
    cardMode === 'always' || (cardMode === 'auto' && (isNativePlatform || coarse) && !wantsImmersive)
  )
  const tv = useTvMode()
  const layout: Layout = tv ? 'tv'
    : posture === 'tabletop' ? 'tabletop'
    : wc === 'compact' ? 'stack'
      : landscape ? (cards ? 'cards' : 'landscape')
        : 'portrait'
  /** 卡片叠在看哪一栏；每次打开从「接下来」（正在放的那张）开始 */
  const [cardTab, setCardTab] = useState<CardTab>('queue')

  /* 电视：焦点在哪一块（决定底下那行提示，以及「接下来」那一排升不升起来）；放着歌没人按键时控制淡出 */
  const [tvZone, setTvZone] = useState<'progress' | 'controls' | 'upnext'>('controls')
  const tvIdle = useTvIdle(tv && isPlaying && tvZone !== 'upnext')
  const tvPlayRef = useRef<HTMLButtonElement>(null)
  const focusTvPlay = useCallback(() => tvPlayRef.current?.focus(), [])
  // 打开播放页：焦点落在播放键上（浮层 onOpenAutoFocus 先把焦点给了浮层本身，这里等它之后再接过来）
  useEffect(() => {
    if (!tv) return
    const id = window.setTimeout(() => {
      const root = tvPlayRef.current?.closest('[data-fullscreen-player]')
      const active = document.activeElement
      if (!root || !active || !root.contains(active) || active === root) tvPlayRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(id)
  }, [tv])

  /**
   * 封面 / 歌词 / 接下来 的选择要留住：浮层关闭后就卸载，
   * 偏爱看歌词的人不该每首歌都多点一次。持久化在 settings store。
   */
  const mobileView = useSettingsStore(s => s.playerMobileView)
  const setMobileView = useSettingsStore(s => s.setPlayerMobileView)
  const paneView: PaneView = mobileView === 'queue' ? 'queue' : 'lyrics'

  /* 沉浸：要有能试的封面（服务器 / 自定义来源 / 钉住的），而且这首的封面没有全部加载失败 */
  const coverCandidates = useCoverUrl(currentSong ?? undefined, { size: 64 })
  const pinnedCover = usePinnedCover(currentSong?.id, currentSong?.serverId)
  const coverRemoteTemplate = useSettingsStore(s => s.coverRemoteTemplate)
  const hasArt = !!(coverCandidates.primary || coverCandidates.fallback || pinnedCover || coverRemoteTemplate)
  const [failedArt, setFailedArt] = useState<ReadonlySet<string>>(() => new Set())
  const handleArtFailed = useCallback((key: string) => {
    setFailedArt(prev => (prev.has(key) ? prev : new Set(prev).add(key)))
  }, [])
  const immersive = wantsImmersive && hasArt && !!currentSong && !failedArt.has(artKey(currentSong))
    && (layout === 'stack' || layout === 'portrait' || layout === 'landscape')
  /* 沉浸的底色：封面上中下三段颜色连成的渐变（coverField）。这首的封面取不到颜色时是 null，退回原来的中间档。
     文字深浅跟着底色定；换歌时晚 0.4 秒再换——新颜色是从封面那里漫开的，字先变会有一瞬压在旧底色上 */
  const artPalette = useArtLightStore(s => s.palette)
  const cover = useMemo(
    () => (immersive ? coverField(artPalette, layout === 'landscape' ? 'side' : 'top') : null),
    [immersive, artPalette, layout],
  )
  const inkTarget: StageInk = cover?.ink ?? 'light'
  const [ink, setInk] = useState(inkTarget)
  useEffect(() => {
    if (prefersReducedMotion()) {
      setInk(inkTarget)
      return
    }
    const id = window.setTimeout(() => setInk(inkTarget), 400)
    return () => window.clearTimeout(id)
  }, [inkTarget])
  const toggleStar = useToggleStar()
  const caps = useSourceCapabilities()
  const canFavoriteCurrent = sourceSupportsFavorites(caps, currentSong?.serverId)

  /* 三态（阶段 1.8）：加载中 / 无歌词 / 出错都要有可见说法 */
  const lyricsQuery = useLyricsQuery(
    currentSong?.id ?? '',
    currentSong?.title,
    currentSong?.artist,
    currentSong?.album,
    currentSong?.path,
    currentSong?.duration,
    !!currentSong,
    currentSong?.serverId  // 歌词要向这首歌自己的音源要，不能问主库
  )
  const lyrics = lyricsQuery.data

  /* 播放顺序（开着随机就按随机序）：悬停排法的封面带用它 */
  const order = useMemo(() => {
    const identity = queue.map((_, i) => i)
    if (!shuffle || shuffledIndexes.length !== queue.length || new Set(shuffledIndexes).size !== queue.length) return identity
    return shuffledIndexes
  }, [queue, shuffle, shuffledIndexes])

  const cycleRepeatMode = () => {
    const modes: RepeatMode[] = ['none', 'all', 'one']
    setRepeatMode(modes[(modes.indexOf(repeatMode) + 1) % modes.length])
  }

  /** 上一首：播放超过 3 秒重播当前歌曲，否则切到上一首 */
  const handlePrev = useCallback(() => {
    const state = usePlayerStore.getState()
    if (state.currentTime > 3) seekHowl(0)
    else {
      markSkip(-1)
      state.prev()
    }
  }, [])

  const handleNext = useCallback(() => {
    haptic('light')
    markSkip(1)
    next()
  }, [next])

  const handleTogglePlay = useCallback(() => {
    haptic('light')
    notePauseReason('ui', 'full-screen player')
    togglePlay()
  }, [togglePlay])

  const handleToggleStar = () => {
    if (!currentSong) return
    if (!currentSong.starred) haptic('light')
    toggleStar.mutate({ id: currentSong.id, type: 'song', isStarred: !!currentSong.starred, song: currentSong })
  }

  const handleNavigateArtist = () => {
    if (!currentSong?.artistId) return
    toggleFullscreen()
    navigate(detailPath('artists', currentSong.artistId, currentSong.serverId))
  }

  const handleNavigateAlbum = () => {
    if (!currentSong?.albumId) return
    toggleFullscreen()
    navigate(detailPath('albums', currentSong.albumId, currentSong.serverId))
  }

  /* ---------- 开合：舞台淡入，封面从迷你条飞来，其余内容错开升起；收起原路返回 ----------
     只动 opacity / transform，全走合成器。以前舞台用 clip-path 从播放条撑开：WebKit 不合成 clip-path 动画，
     每一帧都把整屏（光场 + 歌词 + 封面）重绘一遍，iPad 上一顿一顿的。
     背景（光场那一层）和内容分开淡：封面在飞行全程都是实的，不会半路才显形。 */
  const rootRef = useRef<HTMLDivElement>(null)
  const bgRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const morphRef = useRef<HTMLDivElement>(null)
  const coverBoxRef = useRef<HTMLDivElement>(null)
  const dragY = useMotionValue(0)
  const closingRef = useRef(false)
  /** 开合动画的控制柄：收起动画没播完又被打开时，要把还在跑的全部掐掉再重放入场 */
  const animsRef = useRef<Array<{ stop: () => void }>>([])
  const track = <T extends { stop: () => void }>(c: T): T => { animsRef.current.push(c); return c }
  /** 收起 / 重新打开各自 +1：旧一轮收起动画迟到的 onExited 对不上代数，就不再往上报 */
  const exitGenRef = useRef(0)
  /** 开合动画的 finished 被 stop 后可能 reject，吞掉免得变成未处理的 rejection */
  const quiet = (p: Promise<unknown>) => { p.catch(() => {}); return p }
  /** 开场落定：之后才点亮光场的 WebGL（建上下文、编译着色器都在主线程上，别撞在动画里） */
  const [settled, setSettled] = useState(false)

  /** 入场动画：首次挂载和「收起途中又被打开」共用，返回清理函数 */
  const playOpen = useCallback(() => {
    const root = rootRef.current
    const bg = bgRef.current
    if (!root || !bg) return undefined
    let alive = true
    const settle = () => { if (alive) setSettled(true) }
    const reveals = Array.from(root.querySelectorAll<HTMLElement>('[data-fs-reveal]'))
    if (prefersReducedMotion()) {
      quiet(track(animate(root, { opacity: [0, 1] }, { duration: 0.2 })).finished).then(settle)
      return () => { alive = false }
    }
    const jobs: Array<Promise<unknown>> = [quiet(track(animate(bg, { opacity: [0, 1] }, { duration: 0.28, ease: EASE_OUT })).finished)]
    const { cover } = anchorRects()
    const morph = morphRef.current
    const target = morph?.getBoundingClientRect()
    if (morph && cover && target && target.width > 1) {
      const dx = cover.left + cover.width / 2 - (target.left + target.width / 2)
      const dy = cover.top + cover.height / 2 - (target.top + target.height / 2)
      // 整串 transform 交给浏览器（WAAPI + linear() 弹簧）跑在合成器上：x / y / scale 分开写的话
      // motion 每帧在主线程上拼 transform，播放器刚挂上、主线程正忙的那几帧就会掉
      jobs.push(quiet(track(animate(morph, { transform: [`translate(${dx}px, ${dy}px) scale(${cover.width / target.width})`, 'translate(0px, 0px) scale(1)'] }, SPRING_MORPH)).finished))
    } else if (morph) {
      jobs.push(quiet(track(animate(morph, { opacity: [0, 1], transform: ['scale(0.94)', 'scale(1)'] }, SPRING_SMOOTH)).finished))
    }
    // 文字和控制等背景先暗下来一点再升起：白字不会先压在浅色的页面上
    reveals.forEach((el, i) => {
      track(animate(el, { opacity: [0, 1], transform: ['translateY(18px)', 'translateY(0px)'] }, { ...SPRING_SMOOTH, delay: 0.12 + i * 0.035 }))
    })
    // 弹簧收尾很长：最多等 900ms 就点亮光场
    const timer = setTimeout(settle, 900)
    Promise.all(jobs).then(settle)
    return () => { alive = false; clearTimeout(timer) }
  }, [])

  useLayoutEffect(() => playOpen(), [playOpen])

  // 收起动画没播完又被打开：组件还挂着，不能让旧的收起动画走完把页面卸掉。
  // 掐掉在跑的动画、清掉收起写下的 opacity / transform，复位 closingRef（之后再收起才还有动画），再重放入场
  useLayoutEffect(() => {
    if (!isOpen || !closingRef.current) return
    closingRef.current = false
    exitGenRef.current++
    animsRef.current.forEach(a => a.stop())
    animsRef.current = []
    const root = rootRef.current
    const reset = (el: HTMLElement | null | undefined, ...props: string[]) => { props.forEach(p => el?.style.removeProperty(p)) }
    reset(root, 'opacity')
    reset(bgRef.current, 'opacity')
    reset(contentRef.current, 'opacity')
    reset(morphRef.current, 'opacity', 'transform')
    root?.querySelectorAll<HTMLElement>('[data-fs-reveal]').forEach(el => reset(el, 'opacity', 'transform'))
    dragY.set(0)
    return playOpen()
  }, [isOpen, playOpen, dragY])

  useEffect(() => {
    if (isOpen || closingRef.current) return
    closingRef.current = true
    const gen = ++exitGenRef.current
    const done = () => { if (exitGenRef.current === gen) onExited?.() }
    const root = rootRef.current
    const bg = bgRef.current
    if (!root || !bg || prefersReducedMotion()) {
      if (root) quiet(track(animate(root, { opacity: 0 }, { duration: 0.15 })).finished).then(done)
      else done()
      return
    }
    const reveals = Array.from(root.querySelectorAll<HTMLElement>('[data-fs-reveal]'))
    reveals.forEach(el => track(animate(el, { opacity: 0 }, { duration: 0.12 })))
    const { cover } = anchorRects()
    const jobs: Array<Promise<unknown>> = []
    const morph = morphRef.current
    const from = morph?.getBoundingClientRect()
    if (morph && cover && from && from.width > 1) {
      const dx = cover.left + cover.width / 2 - (from.left + from.width / 2)
      const dy = cover.top + cover.height / 2 - (from.top + from.height / 2)
      jobs.push(quiet(track(animate(morph, { transform: `translate(${dx}px, ${dy}px) scale(${cover.width / from.width})` }, SPRING_MORPH)).finished))
      // 落到迷你条上那一下淡掉，由迷你条自己的封面接住
      jobs.push(quiet(track(animate(morph, { opacity: 0 }, { duration: 0.14, delay: 0.28 })).finished))
    } else if (contentRef.current) {
      jobs.push(quiet(track(animate(contentRef.current, { opacity: 0 }, { duration: 0.16 })).finished))
    }
    jobs.push(quiet(track(animate(bg, { opacity: 0 }, { duration: 0.3, delay: 0.06, ease: EASE_OUT })).finished))
    Promise.all(jobs).then(done)
  }, [isOpen, onExited])

  /* 下拉收起：从顶栏或封面往下拖，整页跟手；过 120px 或甩得够快就收起，不够就弹回 */
  const dragStart = useRef<{ x: number; y: number; t: number; id: number; axis: 'x' | 'y' | null } | null>(null)
  const onDragDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' || (layout !== 'stack' && layout !== 'portrait')) return
    dragStart.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, axis: null }
  }
  const onDragMove = (e: PointerEvent<HTMLElement>) => {
    const s = dragStart.current
    if (!s || s.id !== e.pointerId) return
    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    // 先认方向：横着甩是切歌（封面那边管），不该顺带把整页往下拖
    if (!s.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (s.axis !== 'y') return
    dragY.set(dy > 0 ? dy : dy * 0.15)
  }
  const onDragEnd = (e: PointerEvent<HTMLElement>) => {
    const s = dragStart.current
    dragStart.current = null
    if (!s || s.id !== e.pointerId) return
    const dy = e.clientY - s.y
    const v = (dy / Math.max(1, performance.now() - s.t)) * 1000
    if (s.axis === 'y' && (dy > 120 || (dy > 30 && v > 900))) {
      haptic('light')
      setFullscreen(false)
      return
    }
    animate(dragY, 0, SPRING_PRESS)
  }
  const dragHandlers = { onPointerDown: onDragDown, onPointerMove: onDragMove, onPointerUp: onDragEnd, onPointerCancel: onDragEnd }

  /* 沉浸的大封面没有卡片可甩：封面那块地方左右甩切歌（鼠标也行），竖屏往下拖照样收起 */
  const swipeStart = useRef<{ x: number; y: number; t: number; id: number } | null>(null)
  const artSwipeHandlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      swipeStart.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId }
      e.currentTarget.setPointerCapture?.(e.pointerId)
      onDragDown(e)
    },
    onPointerMove: onDragMove,
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const s = swipeStart.current
      swipeStart.current = null
      if (s && s.id === e.pointerId) {
        const dx = e.clientX - s.x
        const dy = e.clientY - s.y
        const v = (Math.abs(dx) / Math.max(1, performance.now() - s.t)) * 1000
        if (Math.abs(dx) > Math.abs(dy) * 1.5 && (Math.abs(dx) > 80 || (Math.abs(dx) > 30 && v > 700))) {
          dragStart.current = null
          if (dx < 0) handleNext()
          else {
            haptic('light')
            handlePrev()
          }
          return
        }
      }
      onDragEnd(e)
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      swipeStart.current = null
      onDragEnd(e)
    },
  }

  /* 悬停排法的封面带：横滑切歌 */
  const carouselStart = useRef<{ x: number; id: number } | null>(null)

  if (!currentSong) return null

  const repeatLabel = repeatMode === 'one'
    ? t('player.repeatOne')
    : repeatMode === 'all' ? t('player.repeatAll') : t('player.repeatOff')
  const playLabel = t(isPlaying && streamBuffering ? 'player.buffering' : isPlaying ? 'player.pause' : 'player.play')
  const VolumeIcon = muted || volume === 0 ? SpeakerX : volume < 0.5 ? SpeakerLow : SpeakerHigh
  const fileType = currentSong.contentType?.split('/')[1]?.toUpperCase()

  /* ---------- 共用的几块 ---------- */

  /** 封面区：只有正在放的这一张（甩封面切歌）。外面那层是共享元素的落点（morphRef）。
   *  后面不再叠接下来的两张：挑下一首去卡片浏览 */
  const coverStage = (className: string, style?: CSSProperties) => (
    <div ref={morphRef} className={cn('relative mx-auto flex-none origin-center', className)} style={style}>
      <CurrentCover
        current={currentSong}
        onNext={() => next()}
        onPrev={handlePrev}
        playing={isPlaying}
        round={isCircle}
        className="w-full"
        boxRef={coverBoxRef}
      />
    </div>
  )

  const songActions = (
    <div className="flex flex-none items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <button onClick={() => setPlaylistSong(currentSong)} aria-label={t('action.addToPlaylist')} className={cn(softBtn, 'h-11 w-11')}>
            <ListPlus size={21} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('action.addToPlaylist')}</TooltipContent>
      </Tooltip>
      {canFavoriteCurrent && (
        <button
          onClick={handleToggleStar}
          disabled={toggleStar.isPending}
          aria-label={currentSong.starred ? t('player.unfavorite') : t('player.favorite')}
          aria-pressed={!!currentSong.starred}
          className={cn(softBtnBase, 'h-11 w-11 aria-pressed:text-ink')}
        >
          <HeartGlyph on={!!currentSong.starred} size={22} />
        </button>
      )}
    </div>
  )

  const titleBlock = (size: 'xl' | 'lg' | 'md', centered = false) => (
    <div className={cn('flex items-start gap-3', centered && 'justify-center text-center')} data-fs-reveal="">
      <div className="min-w-0 flex-1">
        <motion.p
          key={currentSong.id}
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING_SNAPPY}
          className={cn(
            'line-clamp-2 font-display font-semibold text-ink',
            size === 'xl'
              ? 'text-[40px] leading-[1.06] tracking-[-0.03em]'
              : size === 'lg'
                ? 'text-[32px] leading-[1.1] tracking-[-0.025em]'
                : 'text-[24px] leading-tight tracking-[-0.02em]'
          )}
        >
          {spaceCJK(currentSong.title)}
        </motion.p>
        <p className={cn('mt-2 flex min-w-0 flex-wrap gap-x-3 text-[16px] font-medium text-ink-2', centered && 'justify-center')}>
          {currentSong.artist && (
            <button
              onClick={handleNavigateArtist}
              className={cn('truncate transition-colors duration-2', currentSong.artistId ? 'hover:text-ink' : 'cursor-default')}
            >
              {spaceCJK(currentSong.artist)}
            </button>
          )}
          {currentSong.album && (
            <button
              onClick={handleNavigateAlbum}
              className={cn('truncate transition-colors duration-2', currentSong.albumId ? 'hover:text-ink' : 'cursor-default')}
            >
              {spaceCJK(currentSong.album)}
            </button>
          )}
          {multiSource && <SourceBadge serverId={currentSong.serverId} withName className="self-center" />}
        </p>
      </div>
      {!centered && songActions}
    </div>
  )

  const quality = (fileType || currentSong.bitRate) && (
    <p className="flex justify-center gap-3 text-[12.5px] font-medium text-ink-3" data-fs-reveal="">
      {fileType && <span>{fileType}</span>}
      {currentSong.bitRate && <span className="num">{currentSong.bitRate} kbps</span>}
    </p>
  )

  const volumeControl = (
    <div className="relative">
      {showVolumePanel && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setShowVolumePanel(false)} />
          <div className="glass absolute bottom-14 right-0 z-20 flex flex-col items-center gap-2 rounded-[18px] px-4 py-5 animate-menu-in">
            <span className="num text-xs font-medium text-ink-2">{Math.round((muted ? 0 : volume) * 100)}%</span>
            <Slider
              orientation="vertical"
              value={[muted ? 0 : volume]}
              max={1}
              /* 与全局快捷键 ⌘↑/⌘↓ 的 5% 对齐 */
              step={0.05}
              onValueChange={([v]) => setVolume(v)}
              className="h-32"
              aria-label={t('player.volume')}
              aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
            />
            <button onClick={toggleMute} aria-label={t('player.mute')} aria-pressed={muted} className={cn(softBtn, 'h-9 w-9')}>
              <VolumeIcon size={16} />
            </button>
          </div>
        </>
      )}
      <button
        onClick={() => setShowVolumePanel(v => !v)}
        aria-label={t('player.volume')}
        aria-expanded={showVolumePanel}
        className={cn(softBtn, 'h-11 w-11')}
      >
        <VolumeIcon size={21} />
      </button>
    </div>
  )

  /** compact：矮窗口（手机横屏）收小一档 */
  const transport = (withVolume: boolean, compact = false) => (
    <div className={cn('mx-auto flex w-full items-center justify-between gap-1', compact ? 'max-w-[400px]' : 'max-w-[460px]')} data-fs-reveal="">
      <Tooltip>
        <TooltipTrigger asChild>
          <button onClick={toggleShuffle} className={cn(softBtn, 'h-11 w-11')} aria-label={t('player.shuffle')} aria-pressed={shuffle}>
            {shuffle ? <Shuffle size={21} weight="bold" /> : <ArrowsDownUp size={21} />}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">{shuffle ? t('player.shuffle') : t('player.inOrder')}</TooltipContent>
      </Tooltip>
      <button onClick={handlePrev} className={cn(softBtn, compact ? 'h-12 w-12' : 'h-16 w-16', 'text-ink')} aria-label={t('player.previous')}>
        <SkipBack size={compact ? 26 : 32} weight="fill" />
      </button>
      {/* 签名部件：青柠播放键 */}
      <button
        onClick={handleTogglePlay}
        className={cn('play-key mx-2 shadow-lg', compact ? 'h-[60px] w-[60px]' : 'h-[78px] w-[78px]', isPlaying && streamBuffering && 'animate-buffering')}
        aria-label={playLabel}
        aria-busy={isPlaying && streamBuffering}
      >
        <PlayPauseGlyph playing={isPlaying} size={compact ? 26 : 32} />
      </button>
      <button onClick={handleNext} className={cn(softBtn, compact ? 'h-12 w-12' : 'h-16 w-16', 'text-ink')} aria-label={t('player.next')}>
        <SkipForward size={compact ? 26 : 32} weight="fill" />
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={cycleRepeatMode}
            className={cn(softBtn, 'h-11 w-11')}
            aria-label={t('player.repeatWithMode', { mode: repeatLabel })}
            aria-pressed={repeatMode !== 'none'}
          >
            {repeatMode === 'one' ? <RepeatOnce size={21} weight="bold" /> : <Repeat size={21} weight={repeatMode === 'all' ? 'bold' : 'regular'} />}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">{repeatLabel}</TooltipContent>
      </Tooltip>
      {withVolume && volumeControl}
    </div>
  )

  const lyricsSheet = (className?: string, fontScale?: number) => (
    <div className={cn('relative flex min-h-0 flex-col overflow-hidden', className)}>
      {lyrics ? (
        <LyricDisplay lines={lyrics.lines} variant="fullscreen" fontScale={fontScale} className="min-h-0 flex-1" />
      ) : (
        <p
          className={cn(
            'grid flex-1 place-items-center px-6 text-center text-[15px] font-medium',
            lyricsQuery.isLoading ? 'animate-pulse text-ink-3' : lyricsQuery.isError ? 'text-ink-2' : 'text-ink-3'
          )}
        >
          {lyricsQuery.isLoading ? t('lyrics.loading') : lyricsQuery.isError ? t('lyrics.loadFailed') : t('lyrics.none')}
        </p>
      )}
    </div>
  )

  /** 分段切换：当前项底下那块片在选项之间滑动 */
  const viewTabs = (views: Array<'cover' | PaneView>, group: string, centered = false) => (
    <div
      role="tablist"
      aria-label={t('player.nowPlaying')}
      className={cn(
        'inline-flex flex-none gap-0.5 rounded-pill bg-ink/[0.1] p-1 shadow-hair',
        // 压在大封面上：白底的封面上白色的薄片看不见，垫一层暗的
        immersive && 'bg-stage-deep/[0.6]',
        centered ? 'self-center' : 'self-start'
      )}
    >
      {views.map(view => {
        const on = views.includes('cover') ? mobileView === view : paneView === view
        return (
          <button
            key={view}
            role="tab"
            aria-selected={on}
            onClick={() => { if (!on) haptic('selection'); setMobileView(view) }}
            className={cn(
              'relative isolate h-9 rounded-pill px-3 text-[13.5px] regular:px-4 font-semibold transition-colors duration-2',
              on ? 'text-ink' : 'text-ink-2 hover:text-ink'
            )}
          >
            {on && (
              <motion.span
                layoutId={`fs-tab-${group}`}
                transition={SPRING_SNAPPY}
                aria-hidden="true"
                className="absolute inset-0 -z-10 rounded-pill bg-ink/[0.16]"
              />
            )}
            {view === 'cover' ? t('player.tabCover') : view === 'lyrics' ? t('player.tabLyrics') : t('shell.upNext')}
          </button>
        )
      })}
    </div>
  )

  const queueList = (
    <UpNextList count={40} className="min-h-0 flex-1 overflow-y-auto" onOpenQueue={() => { setFullscreen(false); setQueueOpen(true) }} />
  )

  const pane = (
    <div className="flex min-h-0 flex-1 flex-col gap-4" data-fs-reveal="">
      {viewTabs(['lyrics', 'queue'], 'pane')}
      {paneView === 'queue' ? queueList : lyricsSheet('flex-1', LYRIC_SCALE_WIDE)}
    </div>
  )

  /** 「更多」菜单：顶栏的圆钮和电视控制排最右那颗共用 */
  const moreMenuContent = (
    <DropdownMenuContent align="end" className="w-64">
      <div className="mb-1 px-3 py-2.5 hairline-b">
        <p className="truncate text-sm font-semibold">{currentSong.title}</p>
        <p className="mt-0.5 truncate text-xs text-ink-3">{currentSong.artist}</p>
      </div>
      {currentSong.artistId && (
        <DropdownMenuItem onClick={handleNavigateArtist} className="gap-2">
          <MicrophoneStage size={16} />
          {t('player.viewArtist', { name: currentSong.artist })}
        </DropdownMenuItem>
      )}
      {currentSong.albumId && (
        <DropdownMenuItem onClick={handleNavigateAlbum} className="gap-2">
          <VinylRecord size={16} />
          {t('player.viewAlbum', { name: currentSong.album })}
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onClick={() => { toggleFullscreen(); navigate(detailPath('songs', currentSong.id, currentSong.serverId), { state: { song: currentSong } }) }}
        className="gap-2"
      >
        <FileText size={16} />
        {t('player.viewSongDetail')}
      </DropdownMenuItem>
      {capabilities.shares && currentSong.serverId === activeServerId && (
        <DropdownMenuItem onClick={() => setShareSong(currentSong)} className="gap-2">
          <ShareNetwork size={16} />
          {t('share.link')}
        </DropdownMenuItem>
      )}
      {fxPlatformSupported() && (
        <DropdownMenuItem onSelect={e => { e.preventDefault(); setEffectsOpen(true) }} className="gap-2">
          <Faders size={16} />
          {t('player.effects')}
        </DropdownMenuItem>
      )}
      {/* 睡眠定时最常用的场景是「躺着用手机听着睡」：手机上的入口在这里 */}
      <DropdownMenuItem onSelect={e => { e.preventDefault(); setSleepOpen(true) }} className="gap-2">
        <Moon size={16} />
        {t('player.sleepTimer')}
      </DropdownMenuItem>
      {!tv && (
        <DropdownMenuItem onClick={() => { toggleFullscreen(); setCarMode(true) }} className="gap-2">
          <SteeringWheel size={16} />
          {t('player.carMode')}
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <div className="space-y-1.5 px-3 py-2">
        <p className="mb-1.5 text-[12.5px] font-medium text-ink-3">{t('player.songInfo')}</p>
        {currentSong.duration > 0 && (
          <div className="flex items-center gap-2 text-xs text-ink-2">
            <Clock size={12} className="flex-shrink-0" />
            <span className="num">{formatDuration(currentSong.duration)}</span>
          </div>
        )}
        {currentSong.bitRate && (
          <div className="flex items-center gap-2 text-xs text-ink-2">
            <MusicNote size={12} className="flex-shrink-0" />
            <span className="num">{currentSong.bitRate} kbps</span>
            {fileType && <span className="text-ink-3">{fileType}</span>}
          </div>
        )}
        {currentSong.year && (
          <div className="flex items-center gap-2 text-xs text-ink-2">
            <Info size={12} className="flex-shrink-0" />
            <span className="num">{t('song.year', { year: currentSong.year })}</span>
            {currentSong.genre && <span className="text-ink-3">{currentSong.genre}</span>}
          </div>
        )}
      </div>
    </DropdownMenuContent>
  )

  /** 顶栏的圆钮：压在沉浸的大封面上时和「收起」一样垫实底，不然浅色封面上看不见 */
  const chip = cn(chipBtn, immersive && 'bg-stage-deep/[0.72] text-stage-ink hover:bg-stage-deep/[0.84]')

  const header = (
    <header
      // 两边等宽，中间的切换始终在正中；手机太窄摆不下时自动让一让
      className={cn('relative z-10 grid flex-none grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pb-2 regular:px-6', cover && 'stage-ink-light')}
      style={{ paddingTop: needsTrafficLightInset ? 40 : 'calc(env(safe-area-inset-top) + 10px)' }}
      data-fs-reveal=""
      {...dragHandlers}
    >
      {/* 窄窗口上方一条抓手：告诉手指「往下拖就收起」 */}
      {(layout === 'stack' || layout === 'portrait') && (
        <span aria-hidden="true" className="absolute left-1/2 top-[calc(env(safe-area-inset-top)+4px)] h-[5px] w-9 -translate-x-1/2 rounded-pill bg-ink/30" />
      )}
      {/* 带字、垫着实底：不管压在多亮的封面上都看得见，也不用猜那个箭头是干什么的 */}
      <button
        onClick={toggleFullscreen}
        aria-label={t('player.collapse')}
        className="press-pop inline-flex h-11 flex-none items-center gap-1 justify-self-start rounded-pill bg-stage-deep/[0.72] pl-3 pr-4 text-[15px] font-semibold text-stage-ink ring-1 ring-inset ring-stage-ink/[0.22] backdrop-blur-xl hover:bg-stage-deep/[0.84]"
      >
        <CaretDown size={18} weight="bold" />
        {t('player.collapseShort')}
      </button>

      <div className="min-w-0 text-center">
        {/* 一列的排法：顶栏中间是封面 / 歌词 / 接下来的切换。
            横屏不放居中的东西：右栏的分段标签已经是那一栏的中轴，顶栏再居中一行就有两条轴 */}
        {layout === 'stack' || layout === 'portrait' ? viewTabs(['cover', 'lyrics', 'queue'], 'stack', true) : null}
        {layout === 'cards' && <CardTabs value={cardTab} onChange={setCardTab} />}
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button aria-label={t('action.more')} className={cn(chip, 'justify-self-end')}>
            <DotsThree size={22} weight="bold" />
          </button>
        </DropdownMenuTrigger>
        {moreMenuContent}
      </DropdownMenu>
    </header>
  )

  /* ---------- 四种排法 ---------- */

  let body: ReactNode
  if (layout === 'stack' || layout === 'portrait') {
    /* 手机与 iPad 竖屏同一种排法：一列，封面 / 歌词 / 接下来三选一。
       竖屏的 iPad 宽，封面不该缩成左上角一小张去给歌词让位——它就是这一屏的主角 */
    const tall = layout === 'portrait'
    body = (
      <div
        className={cn('relative z-10 mx-auto flex min-h-0 w-full flex-1 flex-col', tall ? 'max-w-[640px] px-8' : 'px-6')}
        style={{ paddingBottom: `calc(env(safe-area-inset-bottom) + ${tall ? 28 : 18}px)` }}
      >
        {/* 封面在剩下的空间里居中（最多 88cqh，上下留一口气）；
            歌名贴着进度条，不在封面和进度条之间悬一大块空 */}
        <div className="flex min-h-0 flex-1 flex-col [container-type:size]">
          {mobileView === 'cover' && immersive ? (
            /* 沉浸：大封面铺在顶上（画在 body 外面那一层），这里只是它露出来的那块地方：左右甩切歌、往下拖收起 */
            <div className="flex-1 touch-none select-none" {...artSwipeHandlers} />
          ) : mobileView === 'cover' ? (
            <div className="flex flex-1 items-center justify-center" {...dragHandlers}>
              {coverStage('', { width: 'min(100%, 88cqh)' })}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-4" data-fs-reveal="">
              <div className="flex items-center gap-3">
                <div className="cover-frame h-14 w-14 flex-none rounded-[10px] shadow-md">
                  <CoverThumb song={currentSong} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[16px] font-semibold text-ink">{spaceCJK(currentSong.title)}</p>
                  <p className="truncate text-[14px] font-medium text-ink-2">{spaceCJK(currentSong.artist)}</p>
                </div>
                {songActions}
              </div>
              {mobileView === 'queue' ? queueList : lyricsSheet('flex-1', tall ? LYRIC_SCALE_WIDE : undefined)}
            </div>
          )}
        </div>
        {mobileView === 'cover' && <div className={cn('flex-none', tall ? 'pt-8' : 'pt-5')}>{titleBlock(tall ? 'lg' : 'md')}</div>}
        <div className={cn('flex flex-none flex-col pt-6', tall ? 'gap-5' : 'gap-4')} data-fs-reveal="">
          <FSProgressBar />
          {tall && quality}
          {transport(false)}
        </div>
      </div>
    )
  } else if (layout === 'cards') {
    /* 卡片叠：中间一叠大封面挑歌，底下一条「正在播放」——它说的永远是正在放的那首，和焦点那张分开 */
    body = (
      <div className="relative z-10 flex min-h-0 flex-1 flex-col" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}>
        <div className="flex min-h-0 flex-1 flex-col" data-fs-reveal="">
          <CardStage tab={cardTab} />
        </div>
        <div
          className="mx-auto grid w-full max-w-[1320px] flex-none grid-cols-[minmax(0,1fr)_minmax(0,460px)_minmax(0,1fr)] items-center gap-8 px-10 pt-5"
          data-fs-reveal=""
        >
          <button
            type="button"
            onClick={() => { haptic('selection'); setCardTab('queue') }}
            className="flex min-w-0 items-center gap-3 rounded-[14px] text-left"
          >
            {/* 读屏念出来的是「正在播放」+ 歌名 + 歌手：这一屏里只有这里说正在放什么 */}
            <span className="sr-only">{t('player.nowPlaying')}</span>
            <span className="cover-frame h-14 w-14 flex-none rounded-[10px] shadow-md">
              <CoverThumb song={currentSong} />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-semibold text-ink">{spaceCJK(currentSong.title)}</span>
              <span className="block truncate text-[14px] font-medium text-ink-2">{spaceCJK(currentSong.artist)}</span>
            </span>
          </button>
          <div className="flex flex-col gap-1">
            {transport(false)}
            <FSProgressBar />
          </div>
          <div className="flex justify-end">{songActions}</div>
        </div>
      </div>
    )
  } else if (layout === 'landscape' && immersive) {
    /* 沉浸横屏：左边就是封面本身（甩它切歌），右栏是歌名和左对齐的歌词，底下整宽一条进度、一排控制。
       右栏从封面边长的 94% 处开始，只压住封面渐隐的最后一截（--imm-col，见下面根节点） */
    body = (
      <div
        className="relative z-10 flex min-h-0 flex-1 flex-col"
        style={{ paddingBottom: `calc(env(safe-area-inset-bottom) + ${short ? 8 : 22}px)` }}
      >
        <div className="flex min-h-0 flex-1">
          <div className="flex-none touch-none select-none" style={{ width: 'var(--imm-col)' }} {...artSwipeHandlers} />
          <div className={cn('flex min-h-0 min-w-0 max-w-[760px] flex-1 flex-col pr-10 wide:pr-16', short ? 'gap-1' : 'gap-5')}>
            {titleBlock(short ? 'md' : wc === 'wide' ? 'xl' : 'lg')}
            <div className="flex min-h-0 flex-1 flex-col" data-fs-reveal="">
              {paneView === 'queue' ? queueList : lyricsSheet('flex-1', short ? 1.1 : LYRIC_SCALE_SIDE)}
            </div>
          </div>
        </div>
        <div className={cn('flex flex-none flex-col px-10 wide:px-16', short ? 'pt-1' : 'gap-1 pt-3')} data-fs-reveal="">
          <FSProgressBar />
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,440px)_minmax(0,1fr)] items-center gap-4">
            <p className="flex min-w-0 gap-3 truncate text-[12.5px] font-medium text-ink-3">
              {fileType && <span>{fileType}</span>}
              {currentSong.bitRate && <span className="num">{currentSong.bitRate} kbps</span>}
            </p>
            {transport(false, short)}
            <div className="flex items-center justify-end gap-1">
              {wc === 'wide' && volumeControl}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => { haptic('selection'); setMobileView(paneView === 'queue' ? 'lyrics' : 'queue') }}
                    aria-label={t('shell.upNext')}
                    aria-pressed={paneView === 'queue'}
                    className={cn(softBtn, 'h-11 w-11')}
                  >
                    <Queue size={21} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{t('shell.upNext')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => setSleepOpen(true)}
                    aria-label={t('player.sleepTimer')}
                    aria-pressed={sleepTimerAt !== null}
                    className={cn(softBtn, 'h-11 w-11')}
                  >
                    <Moon size={20} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{t('player.sleepTimer')}</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      </div>
    )
  } else if (layout === 'landscape') {
    body = (
      <div
        className="relative z-10 mx-auto grid min-h-0 w-full max-w-[1480px] flex-1 grid-cols-[minmax(0,0.84fr)_minmax(0,1.16fr)] gap-12 px-10 wide:gap-20 wide:px-16"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}
      >
        <div className="flex min-h-0 flex-col justify-center gap-7 [container-type:size]">
          {/* 300px 给标题、进度、控制 */}
          {coverStage('', { width: 'min(100%, calc(100cqh - 300px))' })}
          {titleBlock(wc === 'wide' ? 'xl' : 'lg')}
          <div data-fs-reveal=""><FSProgressBar /></div>
          {transport(wc === 'wide')}
        </div>
        {pane}
      </div>
    )
  } else if (layout === 'tv') {
    /* 电视：三米外看。左边大封面、右边歌名和歌词；底下一条进度、一排控制、一行按键提示；
       再往下藏着「接下来」那一排（焦点走下去它才升起来）。歌名只是字，不做成按钮——遥控器上它会变成一个多余的焦点 */
    const pos = order.indexOf(queueIndex)
    const upcoming: number[] = []
    if (pos >= 0) {
      for (let k = 1; k < order.length && upcoming.length < 12; k++) {
        if (pos + k >= order.length && repeatMode !== 'all') break
        upcoming.push(order[(pos + k) % order.length])
      }
    }
    const tvCtl = cn(softBtnBase, 'tv-ctl relative h-[46px] w-[46px] text-ink aria-pressed:text-leaf')
    const hint = tvZone === 'progress' ? t('tv.hint.progress') : tvZone === 'upnext' ? t('tv.hint.upNext') : t('tv.hint.controls')
    body = (
      <div className={cn('tv-np relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden', tvIdle && 'is-idle', tvZone === 'upnext' && 'upnext-open')}>
        <div className="flex min-h-0 flex-1 gap-10 px-[80px] pt-[52px]">
          {coverStage('mx-0 h-[280px] w-[280px]')}
          <div className="flex min-w-0 flex-1 flex-col" data-fs-reveal="">
            <motion.p
              key={currentSong.id}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={SPRING_SNAPPY}
              className="truncate font-display text-[33px] font-bold leading-[1.08] tracking-[-0.03em] text-ink"
            >
              {spaceCJK(currentSong.title)}
            </motion.p>
            <p className="mt-1.5 truncate text-[15px] font-medium text-ink-2">
              {spaceCJK(currentSong.artist)}{currentSong.album ? ` · ${spaceCJK(currentSong.album)}` : ''}
            </p>
            <div className="tv-np-lyrics relative mt-4 min-h-0 flex-1 transition-opacity duration-4" data-nav-skip="">
              {lyrics ? (
                <LyricDisplay lines={lyrics.lines} variant="fullscreen" fontScale={0.95} className="h-full pb-[120px] pt-1" />
              ) : (
                <p className={cn('pt-6 text-[15px] font-medium', lyricsQuery.isLoading ? 'animate-pulse text-ink-3' : 'text-ink-3')}>
                  {lyricsQuery.isLoading ? t('lyrics.loading') : lyricsQuery.isError ? t('lyrics.loadFailed') : t('lyrics.none')}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* 「接下来」升起来时控制是淡出的：焦点引擎别再把它们当候选（往上那一下由 TvUpNextRow 接住）。
            淡出写在里面那一层：外面这层的入场动画会在行内样式里留下 opacity: 1，盖过 .is-idle */}
        <div className="flex-none" data-fs-reveal="" data-nav-skip={tvZone === 'upnext' ? '' : undefined}>
          <div className="tv-np-chrome px-[68px] pb-[22px] pt-4">
            <div onFocus={() => setTvZone('progress')}>
              <FSProgressBar tv />
            </div>
            <div className="mt-4 flex items-center justify-center gap-4" onFocus={() => setTvZone('controls')}>
              <button onClick={toggleShuffle} className={tvCtl} aria-label={t('player.shuffle')} aria-pressed={shuffle}>
                {shuffle ? <Shuffle size={21} weight="bold" /> : <ArrowsDownUp size={21} />}
              </button>
              <button onClick={handlePrev} className={tvCtl} aria-label={t('player.previous')}>
                <SkipBack size={22} weight="fill" />
              </button>
              <button
                ref={tvPlayRef}
                onClick={handleTogglePlay}
                className={cn('play-key mx-1 h-[62px] w-[62px]', isPlaying && streamBuffering && 'animate-buffering')}
                aria-label={playLabel}
                aria-busy={isPlaying && streamBuffering}
                data-tv-autofocus=""
              >
                <PlayPauseGlyph playing={isPlaying} size={27} />
              </button>
              <button onClick={handleNext} className={tvCtl} aria-label={t('player.next')}>
                <SkipForward size={22} weight="fill" />
              </button>
              <button
                onClick={cycleRepeatMode}
                className={tvCtl}
                aria-label={t('player.repeatWithMode', { mode: repeatLabel })}
                aria-pressed={repeatMode !== 'none'}
              >
                {repeatMode === 'one' ? <RepeatOnce size={21} weight="bold" /> : <Repeat size={21} weight={repeatMode === 'all' ? 'bold' : 'regular'} />}
              </button>
              <span className="w-4" aria-hidden="true" />
              {canFavoriteCurrent && (
                <button
                  onClick={handleToggleStar}
                  disabled={toggleStar.isPending}
                  aria-label={currentSong.starred ? t('player.unfavorite') : t('player.favorite')}
                  aria-pressed={!!currentSong.starred}
                  className={cn(tvCtl, 'aria-pressed:text-ink')}
                >
                  <HeartGlyph on={!!currentSong.starred} size={21} />
                </button>
              )}
              <button
                onClick={e => e.currentTarget.closest('.tv-np')?.querySelector<HTMLElement>('.tv-np-upnext [data-tv-card]')?.focus()}
                className={tvCtl}
                aria-label={t('shell.upNext')}
                disabled={upcoming.length === 0}
              >
                <Queue size={21} />
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button aria-label={t('action.more')} className={tvCtl}>
                    <DotsThree size={22} weight="bold" />
                  </button>
                </DropdownMenuTrigger>
                {moreMenuContent}
              </DropdownMenu>
            </div>
            <p className="mt-3.5 text-center text-[11.5px] font-medium text-ink-3" aria-hidden="true">{hint}</p>
          </div>
        </div>

        <div onFocus={() => setTvZone('upnext')}>
          <TvUpNextRow
            queue={queue}
            upcoming={upcoming}
            onPick={qi => { jumpToIndex(qi); focusTvPlay() }}
            onBack={focusTvPlay}
          />
        </div>
      </div>
    )
  } else {
    /* 悬停：上半是歌词（含顶栏），下半是封面带与控制；两半各占一半，正好对齐折痕 */
    const pos = order.indexOf(queueIndex)
    const slots = [-2, -1, 0, 1, 2].map(k => (pos >= 0 ? order[pos + k] : undefined))
    body = (
      <div className="relative z-10 grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col">
          {header}
          {lyricsSheet('mx-5 mb-4 flex-1')}
        </div>
        <div className="flex min-h-0 flex-col gap-3 px-5 pt-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}>
          <div
            className="grid min-h-0 flex-1 grid-cols-[1fr_1fr_1.9fr_1fr_1fr] items-center gap-3"
            style={{ touchAction: 'pan-y' }}
            onPointerDown={e => { carouselStart.current = { x: e.clientX, id: e.pointerId } }}
            onPointerUp={e => {
              const s = carouselStart.current
              carouselStart.current = null
              if (!s || s.id !== e.pointerId || Math.abs(e.clientX - s.x) < 50) return
              if (e.clientX < s.x) handleNext(); else handlePrev()
            }}
          >
            {slots.map((qi, k) => {
              const song = qi !== undefined ? queue[qi] : undefined
              if (!song) return <span key={k} />
              return (
                <button
                  key={`${song.id}-${qi}`}
                  onClick={() => qi !== undefined && qi !== queueIndex && jumpToIndex(qi)}
                  className={cn(
                    'cover-frame aspect-square w-full shadow-md transition-[transform,opacity] duration-4 ease-smooth',
                    k === 2 ? 'shadow-cover' : 'scale-90 opacity-55 hover:opacity-80'
                  )}
                  aria-label={song.title}
                  aria-current={k === 2 ? 'true' : undefined}
                >
                  <CoverThumb song={song} size={320} />
                </button>
              )
            })}
          </div>
          {titleBlock('md', true)}
          <FSProgressBar />
          {transport(false)}
        </div>
      </div>
    )
  }

  /* 沉浸的大封面：画在内容这一层的最底下（顶栏、歌词压在它上面），也是开合时从迷你条飞过来的那一块。
     永远是正方形（边长 --imm-art）：框不方的话 object-cover 会把封面裁掉一截。
     横屏贴左上、底边停在底下那排控制上面（最多 62% 屏宽）；竖屏贴顶、顶满屏宽（最多 75% 屏高，再宽就居中、两侧也渐隐） */
  const side = layout === 'landscape'
  const sideArt = `min(100cqh - ${short ? 7 : 9}rem, 62cqw)`
  const artDim = !side && mobileView !== 'cover'
  const immersiveArt = immersive && (
    <>
      <div
        ref={morphRef}
        className={cn('pointer-events-none absolute top-0 origin-center', side ? 'left-0' : 'inset-x-0 mx-auto')}
        style={{ width: 'var(--imm-art)', height: 'var(--imm-art)' }}
      >
        <div ref={coverBoxRef} className="absolute inset-0">
          <ImmersiveArt song={currentSong} placement={side ? 'side' : 'top'} dim={artDim} onFailed={handleArtFailed} />
        </div>
      </div>
      {/* 右栏底下压一层色场的底色：歌词那一侧不管封面多亮都读得清。
          封面色场：压的是同一条竖向渐变（每一行都和背后的底色同色），压到封面右缘最浓、过了右缘再慢慢退掉，不留竖着的硬边 */}
      {side && (cover ? (
        <div
          aria-hidden="true"
          className="stage-cover-wash pointer-events-none absolute inset-y-0 left-0"
          style={{
            width: 'calc(var(--imm-art) * 1.3)',
            WebkitMaskImage: 'linear-gradient(90deg, transparent calc(var(--imm-art) * 0.8), rgb(0 0 0 / 0.84) var(--imm-art), transparent calc(var(--imm-art) * 1.3))',
            maskImage: 'linear-gradient(90deg, transparent calc(var(--imm-art) * 0.8), rgb(0 0 0 / 0.84) var(--imm-art), transparent calc(var(--imm-art) * 1.3))',
          }}
        />
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: 'linear-gradient(90deg, transparent calc(var(--imm-art) * 0.8), oklch(var(--stage-mid) / 0.84) var(--imm-art))' }}
        />
      ))}
      {/* 竖屏看歌词 / 接下来：淡下去的封面上再罩一层底色，文字不靠封面的颜色 */}
      {!side && (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 transition-opacity duration-5 ease-smooth',
            cover ? 'stage-cover-wash' : 'bg-stage-mid',
            artDim ? 'opacity-[0.86]' : 'opacity-0',
          )}
        />
      )}
      {/* 上沿压暗一档，给系统状态栏的白字垫底；按钮自己有实底，不用再往下罩——罩长了会把歌名那一行弄脏。
          横屏的封面色场不压：右栏的歌名就在顶上 */}
      {!(side && cover) && (
        <div aria-hidden="true" className={cn('pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-stage-deep/40 to-stage-deep/0', cover ? 'h-24' : 'h-36')} />
      )}
    </>
  )

  return (
    <motion.div
      ref={rootRef}
      className={cn(
        'stage fixed inset-0 z-50 flex flex-col overflow-hidden',
        immersive && (cover ? 'stage-cover' : 'stage-mid'),
        cover && ink === 'dark' && 'stage-ink-dark',
      )}
      style={cover
        ? ({ y: dragY, '--cover-top': rgbCss(cover.bases[0]), '--cover-mid': rgbCss(cover.bases[1]), '--cover-bot': rgbCss(cover.bases[2]) } as MotionStyle)
        : { y: dragY }}
      data-immersive={immersive ? (side ? 'side' : 'top') : undefined}
    >
      {/* 背景单独一层：开合时只有它淡入淡出，封面和文字各走各的 */}
      <div ref={bgRef} className="pointer-events-none absolute inset-0">
        <StageField originRef={coverBoxRef} active={settled} tone={immersive ? 'cover' : 'deep'} placement={side ? 'side' : 'top'} />
      </div>

      {/* 正在播放这一层；转屏换排法（或这首没有封面、沉浸退回方形）时淡进来（打开那一下由开场动画管）。
          沉浸时它是尺寸容器：大封面和右栏都按这一层的宽高（cqw / cqh）排 */}
      <motion.div
        key={`${layout}:${immersive}`}
        ref={contentRef}
        className={cn('relative flex min-h-0 flex-1 flex-col', immersive && '[container-type:size]')}
        style={!immersive ? undefined
          : side ? ({ '--imm-art': sideArt, '--imm-col': `calc(${sideArt} * 0.94)` } as CSSProperties)
            : ({ '--imm-art': 'min(100cqw, 75cqh)' } as CSSProperties)}
        initial={settled && !reduceMotion ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.24, ease: EASE_OUT }}
      >
        {immersiveArt}
        {layout !== 'tabletop' && layout !== 'tv' && header}
        {body}
      </motion.div>

      {/* 睡眠定时的选择面板。播放条上那个是 DropdownMenu，嵌进另一个菜单会打架，所以这里用对话框 */}
      <EffectsDialog open={effectsOpen} onOpenChange={setEffectsOpen} />
      <Dialog open={sleepOpen} onOpenChange={setSleepOpen}>
        <DialogContent className="regular:max-w-xs">
          <DialogHeader>
            <DialogTitle>{t('player.sleepTimer')}</DialogTitle>
            <DialogDescription>{t('player.sleepFadeHint')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-0.5">
            {PRESETS.map(minutes => (
              <button
                key={minutes}
                onClick={() => { setSleepTimer(minutes); setSleepOpen(false) }}
                className="rounded-sm px-3 py-3 text-left text-[15px] transition-colors duration-2 hover:bg-fill"
              >
                {t('player.sleepAfterMinutes', { minutes })}
              </button>
            ))}
            <button
              onClick={() => { setSleepTimer(null, 'endOfTrack'); setSleepOpen(false) }}
              className="rounded-sm px-3 py-3 text-left text-[15px] transition-colors duration-2 hover:bg-fill"
            >
              {t('player.sleepEndOfTrack')}
            </button>
            {sleepTimerAt !== null && (
              <button
                onClick={() => { setSleepTimer(null); setSleepOpen(false) }}
                className="rounded-sm px-3 py-3 text-left text-[15px] font-semibold text-leaf transition-colors duration-2 hover:bg-fill"
              >
                {t('player.sleepCancel')}
              </button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ShareDialog
        open={shareSong !== null}
        onOpenChange={open => { if (!open) setShareSong(null) }}
        target={shareSong ? { ids: [shareSong.id], label: shareSong.title, kind: 'song', serverId: shareSong.serverId } : null}
      />

      <AddToPlaylistDialog
        open={playlistSong !== null}
        onOpenChange={open => { if (!open) setPlaylistSong(null) }}
        songs={playlistSong ? [playlistSong] : []}
      />
    </motion.div>
  )
}

/** 小封面（窄窗口的歌词 / 队列页头、悬停排法的封面带） */
function CoverThumb({ song, size = 160 }: { song: Song; size?: number }) {
  const { primary, fallback } = useCoverUrl(song, { size })
  return <CoverImage primary={primary} fallback={fallback} alt="" className="h-full w-full" eager songId={song.id} songServerId={song.serverId} />
}
