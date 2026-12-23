/**
 * 按字母分段的封面墙（歌手、专辑共用）+ 右侧字母轨。
 *
 * 一段一段地画：快滚到的那几段才真的摆卡片，远处的只占住高度，
 * 上千张封面的库打开、跳字母都不卡。占位高度按已经画出来的行高算，跳过去位置不会差。
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { IndexRail } from '@/components/common/IndexRail'
import type { WallSection } from '@/services/libraryIndex'
import { findScrollParent } from '@/lib/scrollParent'
import { cn } from '@/lib/utils'

/** 离可见区还有这么远就先画好 */
const AHEAD_PX = 900
/** 一次画这么多行：太小会频繁补画，太大等于没分 */
const BLOCK_ROWS = 6

export function LetterWall<T>({ sections, keyOf, render, minColumn, gapX, gapY, caption }: {
  sections: WallSection<T>[]
  keyOf: (item: T) => string
  render: (item: T) => ReactNode
  /** 一列最窄多少 px，以及列、行之间的空 */
  minColumn: number
  gapX: number
  gapY: number
  /** 封面下面那两行字大约多高：还没画出任何一行时靠它估 */
  caption: number
}) {
  const wallRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = wallRef.current
    if (!el) return
    // 量不出宽度时（测试环境、还没布局好）先按一个常见宽度画，量到了再换
    const measure = () => setWidth(el.clientWidth || 1000)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const columns = Math.max(1, Math.floor((width + gapX) / (minColumn + gapX)))
  const [measured, setMeasured] = useState<{ width: number; row: number } | null>(null)
  const row = measured?.width === width ? measured.row : (width - gapX * (columns - 1)) / columns + caption
  const onRowHeight = useCallback((height: number) => {
    setMeasured(prev => (prev?.width === width && Math.abs(prev.row - height) < 1 ? prev : { width, row: height }))
  }, [width])

  const [active, setActive] = useState<string>()
  // 滚到整段的开头，而不是滚到段头那枚字母：它是吸顶的，往回跳时它停在自己那段的末尾
  const jump = useCallback((letter: string) => {
    wallRef.current?.querySelector(`section[data-letter="${letter}"]`)?.scrollIntoView({ block: 'start', behavior: 'auto' })
    setActive(letter)
  }, [])

  const letters = sections.flatMap(s => (s.letter ? [s.letter] : []))
  const letterKey = letters.join('')
  // 当前字母跟着滚动走：盯住每段本身（段头是吸顶的，盯它量不准）
  useEffect(() => {
    if (!letterKey || typeof IntersectionObserver === 'undefined') return
    const inView = new Set<string>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const letter = (entry.target as HTMLElement).dataset.letter
        if (!letter) continue
        if (entry.isIntersecting) inView.add(letter)
        else inView.delete(letter)
      }
      const top = [...letterKey].find(l => inView.has(l))
      if (top) setActive(top)
    }, { root: findScrollParent(wallRef.current), rootMargin: '-120px 0px -70% 0px' })
    wallRef.current?.querySelectorAll('section[data-letter]').forEach(el => observer.observe(el))
    return () => observer.disconnect()
  }, [letterKey])

  return (
    <div className="flex gap-2">
      <div ref={wallRef} className="min-w-0 flex-1">
        {width > 0 && sections.map((section, i) => (
          <section
            key={section.id}
            data-letter={section.letter}
            className={cn('scroll-mt-[calc(env(safe-area-inset-top)+60px)]', i > 0 && 'mt-7')}
          >
            {section.letter && (
              /* 字母头是一枚小玻璃片，吸在工具栏下面：封面从它底下滑过，
                 只有这一小块盖住内容（通栏的底会在光场上露出一条色带） */
              <h2 className="num sticky top-[calc(env(safe-area-inset-top)+60px)] z-raised mb-3 flex h-8 w-fit min-w-8 items-center justify-center rounded-pill bg-surface/80 px-3 font-display text-[15px] font-bold leading-none text-ink-2 shadow-sm backdrop-blur-xl">
                {section.letter}
              </h2>
            )}
            {blocksOf(section.items, columns * BLOCK_ROWS).map((items, n) => (
              <LazyGrid
                key={n}
                eager={i === 0 && n === 0}
                rows={Math.ceil(items.length / columns)}
                row={row}
                columns={columns}
                gapX={gapX}
                gapY={gapY}
                spaced={n > 0}
                onRowHeight={onRowHeight}
              >
                {() => items.map(item => <div key={keyOf(item)} className="min-w-0">{render(item)}</div>)}
              </LazyGrid>
            ))}
          </section>
        ))}
      </div>
      <IndexRail letters={letters} activeLetter={active} onJump={jump} className="-mr-2" />
    </div>
  )
}

function blocksOf<T>(items: T[], size: number): T[][] {
  const blocks: T[][] = []
  for (let i = 0; i < items.length; i += size) blocks.push(items.slice(i, i + size))
  return blocks
}

function LazyGrid({ eager, rows, row, columns, gapX, gapY, spaced, onRowHeight, children }: {
  eager: boolean
  rows: number
  row: number
  columns: number
  gapX: number
  gapY: number
  /** 前面还有同一段的卡片：留出一个行距 */
  spaced: boolean
  onRowHeight: (height: number) => void
  children: () => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(eager || typeof IntersectionObserver === 'undefined')

  useEffect(() => {
    if (near || !ref.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setNear(true)
    }, { root: findScrollParent(ref.current), rootMargin: `${AHEAD_PX}px 0px` })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [near])

  useLayoutEffect(() => {
    const cell = near ? ref.current?.firstElementChild?.firstElementChild : null
    if (cell instanceof HTMLElement && cell.offsetHeight > 0) onRowHeight(cell.offsetHeight)
  }, [near, onRowHeight])

  return (
    <div
      ref={ref}
      style={{
        marginTop: spaced ? gapY : undefined,
        height: near ? undefined : rows * row + (rows - 1) * gapY,
      }}
    >
      {near && (
        <div
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            columnGap: gapX,
            rowGap: gapY,
          }}
        >
          {children()}
        </div>
      )}
    </div>
  )
}
