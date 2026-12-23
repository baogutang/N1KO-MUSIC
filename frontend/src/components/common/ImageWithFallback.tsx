/**
 * 带占位符的图片组件
 * - 使用 IntersectionObserver 实现视口懒加载：只有元素接近可见区域时才发起封面请求
 * - 配置了自定义封面 API 时，与服务器封面并发请求
 * - 与设置「封面来源」(coverSource) 一致；勿使用 apiPreferServer（那是歌词 API 优先级）
 * - 所有来源都失败时显示占位（下沉一档的底 + 居中的浅墨图标）；图片到了淡入，不是一下子跳出来
 */

import React, { useState, useEffect, useRef } from 'react'
import { User, MusicNote } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { buildCoverUrl, useCustomCoverUrl, type CoverQueryType } from '@/hooks/useServerQueries'
import { pickMergedCoverDisplaySrc, usePinnedCover } from '@/hooks/useCoverUrl'
import { useSettingsStore } from '@/store/settingsStore'
import { usePlayerStore } from '@/store/playerStore'

interface ImageWithFallbackProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  /** 占位符类型 */
  fallbackType?: 'music' | 'album' | 'artist'
  /** 所有来源都没有图时显示它，代替默认的图标 */
  whenMissing?: React.ReactNode
  /** 额外的占位符 CSS 类 */
  fallbackClassName?: string
  /** 自定义封面 API 参数（配置了自定义接口时并发请求）*/
  customCoverParams?: {
    type: CoverQueryType
    title?: string
    artist?: string
    album?: string
    path?: string
  }
  /**
   * 高优先级模式：跳过 loading="lazy"、fetchpriority="low" 和 stream-buffering 延迟
   * 用于 PlayerBar、FullscreenPlayer 等始终可见的封面
   */
  eager?: boolean
  /** 歌曲 id；传入后会优先使用用户在详情页手动钉住的本地封面 */
  songId?: string
  /** 歌曲自己的来源：钉住的封面按（来源, 歌曲 id）取，多音源下同 id 不串 */
  songServerId?: string
}

/** 占位：下沉一档的底 + 居中的浅墨图标，圆角继承父级（由消费方控制） */
function CoverPlaceholder({
  className,
  artist = false,
}: {
  className?: string
  artist?: boolean
}) {
  const Icon = artist ? User : MusicNote
  return (
    <div className={cn('flex items-center justify-center rounded-[inherit] bg-fill text-ink-3/70', className)}>
      <Icon className="h-1/3 w-1/3" aria-hidden="true" />
    </div>
  )
}

export function ImageWithFallback({
  src,
  alt,
  className,
  fallbackType = 'music',
  whenMissing,
  fallbackClassName,
  customCoverParams,
  eager = false,
  songId,
  songServerId,
  ...props
}: ImageWithFallbackProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [isVisible, setIsVisible] = useState(!!eager)
  const [serverError, setServerError] = useState(false)
  const [pinnedFailed, setPinnedFailed] = useState(false)
  const [remoteFailed, setRemoteFailed] = useState(false)
  const [isLoaded, setIsLoaded] = useState(false)
  /**
   * eager 模式下用于强制重建 <img>，确保浏览器一定重新发起请求。
   * 避免在快速切歌时 img.src 被底层中止后，React 因 src prop 未变而不重设 DOM。
   */
  const [imgLoadKey, setImgLoadKey] = useState(0)
  const coverRemoteTemplate = useSettingsStore(s => s.coverRemoteTemplate)
  const coverSource = useSettingsStore(s => s.coverSource)
  const streamBuffering = usePlayerStore(s => s.streamBuffering)
  const streamBufferingPrevRef = useRef(streamBuffering)

  // IntersectionObserver: 只在元素接近可视区域时才开始加载封面
  // eager 模式（PlayerBar / FullscreenPlayer）跳过观察，立即加载
  useEffect(() => {
    if (eager) return
    const el = containerRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' } // 提前 200px 开始加载
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [eager])

  // src 或自定义查询参数变化时重置（避免切歌后仍短暂显示上一张自定义封面）
  const customKey = customCoverParams
    ? `${customCoverParams.title ?? ''}|${customCoverParams.artist ?? ''}|${customCoverParams.album ?? ''}|${customCoverParams.path ?? ''}`
    : ''
  useEffect(() => {
    setServerError(false)
    setPinnedFailed(false)
    setRemoteFailed(false)
    setIsLoaded(false)
    if (eager) setImgLoadKey(k => k + 1)
  }, [src, customKey, eager, songId])

  // eager 模式兜底：streamBuffering 从 true->false 时强制重建 img
  useEffect(() => {
    const prevBuffering = streamBufferingPrevRef.current
    streamBufferingPrevRef.current = streamBuffering
    if (eager && prevBuffering && !streamBuffering) {
      setIsLoaded(false)
      setImgLoadKey(k => k + 1)
    }
  }, [streamBuffering, eager])

  // 只在进入视口后才请求自定义封面（避免 461 首歌同时发起请求）
  const hasCustomConfig = !!coverRemoteTemplate && !!customCoverParams
  const { data: customCoverDataUrl } = useCustomCoverUrl(
    hasCustomConfig && isVisible ? customCoverParams : null
  )
  const pinnedCover = usePinnedCover(songId, songServerId)
  // 钉住的地址可能失效（远端删图/断网），失败后必须让位给服务器与自定义来源
  const pinnedSrc = pinnedFailed ? null : pinnedCover
  // 接口若只回了跳转，下载结果是空的。播放页用图片地址自己跳转，所以里面看得到；
  // 播放条只认下载结果，空了就一直是占位。下载不到时改把同一个地址交给图片自己加载。
  let remoteUrl = ''
  if (hasCustomConfig && coverRemoteTemplate && customCoverParams && !remoteFailed) {
    try { remoteUrl = buildCoverUrl(coverRemoteTemplate, customCoverParams) } catch { remoteUrl = '' }
  }
  const customSrc = (typeof customCoverDataUrl === 'string' && customCoverDataUrl)
    ? customCoverDataUrl
    : (remoteUrl || undefined)

  let displaySrc: string | undefined
  if (isVisible) {
    displaySrc = pickMergedCoverDisplaySrc({
      coverSource,
      serverSrc: src,
      serverFailed: serverError,
      customBlobUrl: customSrc,
      hasCustom: hasCustomConfig,
      pinnedSrc,
    })
  }
  const showingPinned = !!pinnedSrc && displaySrc === pinnedSrc
  const showingRemote = !!remoteUrl && displaySrc === remoteUrl

  // 判断是否应该显示占位图：未进入视口 或 所有来源都无数据
  const customFailed = hasCustomConfig ? !customSrc : true
  const serverFailed = !src || serverError
  const showPlaceholder = !isVisible || (!displaySrc && serverFailed && customFailed)

  if (showPlaceholder) {
    return (
      <div ref={containerRef} className={cn(className, fallbackClassName)} aria-label={alt}>
        {isVisible && whenMissing
          ? whenMissing
          : <CoverPlaceholder className="w-full h-full" artist={fallbackType === 'artist'} />}
      </div>
    )
  }

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      {!isLoaded && (
        // loading 骨架：hair 系纸面占位闪烁（不用 spinner，DESIGN §4.5）
        <CoverPlaceholder className="absolute inset-0 animate-pulse motion-reduce:animate-none" artist={fallbackType === 'artist'} />
      )}
      <img
        key={eager ? imgLoadKey : undefined}
        src={(streamBuffering && !isLoaded && !eager) ? undefined : displaySrc}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        {...{ fetchpriority: eager ? "auto" : "low" }}
        data-no-abort={eager ? 'true' : undefined}
        className={cn('block w-full h-full object-cover transition-opacity duration-500 ease-out', !isLoaded && 'opacity-0', className)}
        onLoad={() => setIsLoaded(true)}
        onError={() => {
          setIsLoaded(false)
          if (showingPinned) setPinnedFailed(true)
          else if (showingRemote) setRemoteFailed(true)
          else if (!serverError) setServerError(true)
        }}
        {...props}
      />
    </div>
  )
}
