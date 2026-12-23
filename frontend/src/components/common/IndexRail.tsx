/**
 * 字母 / 拼音索引轨。
 *
 * 列表按字母分好段（utils/pinyin），这里只管画出有内容的那些字母和跳转。
 *
 * 轨在右侧贴边，触摸时可以直接顺着滑（iOS 通讯录的手势），滑到哪个字母旁边就放大显示它——
 * 手指正盖着那一列小字；桌面点一下即跳。外观很克制：一列小字母，没有底，当前字母是叶绿色并略放大。
 */

import { useCallback, useRef, useState } from 'react'
import type React from 'react'
import { cn } from '@/lib/utils'
import { useT } from '@/i18n'

export function IndexRail({
  letters,
  activeLetter,
  onJump,
  className,
}: {
  letters: string[]
  activeLetter?: string
  onJump: (letter: string) => void
  className?: string
}) {
  const { t } = useT()
  const railRef = useRef<HTMLDivElement>(null)
  const lastRef = useRef<string | null>(null)
  /** 手指正压着的字母和它的位置 */
  const [touching, setTouching] = useState<{ letter: string; y: number } | null>(null)

  /** 触摸滑动：按触点落在哪个字母上连续跳转 */
  const jumpFromPoint = useCallback((clientY: number) => {
    const rail = railRef.current
    if (!rail) return
    const target = document.elementFromPoint(
      rail.getBoundingClientRect().left + rail.clientWidth / 2,
      clientY
    )
    const hit = target?.closest<HTMLElement>('[data-letter]')
    const letter = hit?.dataset.letter
    if (hit && letter && letter !== lastRef.current) {
      lastRef.current = letter
      setTouching({ letter, y: hit.offsetTop + hit.offsetHeight / 2 })
      onJump(letter)
    }
  }, [onJump])

  if (letters.length < 3) return null

  return (
    <div className={cn('sticky top-[calc(env(safe-area-inset-top)+68px)] flex-none self-start', className)}>
      {touching && (
        <span
          aria-hidden="true"
          style={{ top: touching.y }}
          className="glass pointer-events-none absolute right-full z-raised mr-3 grid h-[72px] w-[72px] -translate-y-1/2 place-items-center rounded-pill font-display text-[34px] font-bold text-ink"
        >
          {touching.letter}
        </span>
      )}
      <div
        ref={railRef}
        role="navigation"
        aria-label={t('index.jump')}
        onTouchStart={e => { lastRef.current = null; jumpFromPoint(e.touches[0].clientY) }}
        onTouchMove={e => jumpFromPoint(e.touches[0].clientY)}
        onTouchEnd={() => setTouching(null)}
        onTouchCancel={() => setTouching(null)}
        // 两侧留的内边距是给手指的：触点落在轨内任意位置，都按纵向位置换算成字母。
        // 行高跟着屏幕高度压缩：页面还没滚动时上面有页头、下面有播放条，27 个字母也要全露出来
        style={{ '--row': `clamp(11px, calc((100dvh - 480px) / ${letters.length}), 20px)` } as React.CSSProperties}
        className="flex touch-none select-none flex-col items-center px-1.5 py-1"
      >
        {letters.map(letter => (
          <button
            key={letter}
            data-letter={letter}
            // 手指点已经在 touchstart 里跳过一次，这里管鼠标和键盘
            onClick={() => onJump(letter)}
            aria-label={t('index.jumpTo', { letter })}
            aria-current={activeLetter === letter ? 'true' : undefined}
            className={cn(
              'num grid h-[var(--row)] w-6 place-items-center text-[11px] font-semibold leading-none',
              'transition-[transform,color] duration-2 ease-out',
              activeLetter === letter
                ? 'scale-125 text-leaf'
                : 'text-ink-3 [@media(hover:hover)]:hover:text-ink'
            )}
          >
            {letter}
          </button>
        ))}
      </div>
    </div>
  )
}
