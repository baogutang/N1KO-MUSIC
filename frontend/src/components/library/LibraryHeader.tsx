/**
 * 曲库四页（歌曲 / 歌手 / 专辑 / 歌单）共用的页头：大标题 + 数量 + 动作，下面是四格切换；
 * 连了不止一个能浏览的音源时再多一排选音源。
 * 四页各有自己的地址，但看起来、用起来是同一页：切换时筛选的字和选中的音源都带过去。
 */

import { forwardRef, type ComponentProps, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { SourceBadge } from '@/components/sources/SourceBadge'
import type { BrowseSourceInfo } from '@/hooks/useSourceQueries'
import { SPRING_SNAPPY } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { useT } from '@/i18n'

export type LibrarySegment = 'songs' | 'artists' | 'albums' | 'playlists'

/** 看起来 36px，触点用 ::before 向上下各多出 4px（落在轨道的内边距里），凑足 44px */
const SEG_OPTION =
  'press-pop relative isolate inline-flex h-9 flex-none items-center gap-2 whitespace-nowrap rounded-pill px-4 text-[14px] font-semibold before:absolute before:inset-x-0 before:-inset-y-1'
const TRACK = 'inline-flex max-w-full overflow-x-auto rounded-pill bg-ink/[0.06] p-1 scrollbar-hide'

/** 页头右边的动作键：手机上只留图标、和标题排在同一行，省出一整行给列表 */
export const HeaderButton = forwardRef<HTMLButtonElement, ComponentProps<typeof Button> & { icon: ReactNode; label: string }>(
  ({ icon, label, className, ...props }, ref) => (
    <Button ref={ref} aria-label={label} className={cn('w-11 px-0 regular:w-auto regular:px-5', className)} {...props}>
      {icon}
      <span className="hidden regular:inline">{label}</span>
    </Button>
  )
)
HeaderButton.displayName = 'HeaderButton'

export function LibraryHeader({ segment, count, actions, source }: {
  segment: LibrarySegment
  /** 数量说明；还不知道时不传，不显示 0 */
  count?: string
  actions?: ReactNode
  source?: BrowseSourceInfo
}) {
  const { t } = useT()
  const navigate = useNavigate()
  const reduce = useReducedMotion()
  const [params, setParams] = useSearchParams()

  const segments: Array<{ key: LibrarySegment; label: string; path: string }> = [
    { key: 'songs', label: t('library.songs'), path: '/library' },
    { key: 'artists', label: t('nav.artists'), path: '/artists' },
    { key: 'albums', label: t('library.albums'), path: '/albums' },
    { key: 'playlists', label: t('nav.playlists'), path: '/playlists' },
  ]
  const go = (path: string) => {
    const next = new URLSearchParams()
    const src = params.get('src')
    const q = params.get('q')
    // 歌单页的 ?src= 是「只看这个音源」，不带过去：那边默认把各音源的歌单都列出来
    if (src && path !== '/playlists') next.set('src', src)
    if (q && path !== '/playlists') next.set('q', q)
    const search = next.toString()
    navigate(search ? `${path}?${search}` : path, { replace: true })
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-[-0.03em] text-ink regular:text-[44px]">
            {t('nav.library')}
          </h1>
          {count && <p className="num text-[14px] font-medium text-ink-3">{count}</p>}
        </div>
        {actions && <div className="flex flex-shrink-0 items-center gap-2 regular:gap-3">{actions}</div>}
      </header>

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        {/* data-nav-options：遥控器从外面进来落在当前这一格上（lib/spatialNav） */}
        <nav aria-label={t('library.segments')} className={TRACK} data-nav-options="">
          {segments.map(({ key, label, path }) => {
            const here = key === segment
            return (
              <button
                key={key}
                onClick={() => { if (!here) go(path) }}
                aria-current={here ? 'page' : undefined}
                className={cn(SEG_OPTION, here ? 'text-ink' : 'text-ink-3 hover:text-ink-2')}
              >
                {here && <span aria-hidden="true" className="absolute inset-0 -z-10 rounded-pill seg-pill" />}
                {label}
              </button>
            )
          })}
        </nav>
        {source && source.available.length > 1 && source.current && (
          <div className={TRACK} role="group" aria-label={t('library.sources')} data-nav-options="">
            {source.available.map(s => {
              const here = s.serverId === source.current?.serverId
              return (
                <button
                  key={s.serverId}
                  // 点当前项什么都不做：清空 ?src= 会回落到主库，点亮着的选项反而换到别的库去
                  disabled={here}
                  onClick={() => setParams(prev => {
                    const next = new URLSearchParams(prev)
                    next.set('src', s.serverId)
                    return next
                  }, { replace: true })}
                  className={cn(SEG_OPTION, here ? 'cursor-default text-ink' : 'text-ink-3 hover:text-ink-2')}
                >
                  {here && (
                    <motion.span
                      layoutId="library-source"
                      transition={reduce ? { duration: 0 } : SPRING_SNAPPY}
                      aria-hidden="true"
                      className="absolute inset-0 -z-10 rounded-pill seg-pill"
                    />
                  )}
                  <SourceBadge serverId={s.serverId} />
                  <span>{s.name}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
}
