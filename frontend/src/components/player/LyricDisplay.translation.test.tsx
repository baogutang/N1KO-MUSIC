/**
 * @vitest-environment happy-dom
 *
 * 歌词带译文：每句原文下面跟一行小字译文；设置里关掉就不显示。
 * 开头的制作名单收成一行；带连字符的英文长句要能折行。
 * 译文不能混进逐字填色（.lyric-w），也不能变成单独一行（那会把高亮和点击跳转错开一行）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'

vi.mock('@/hooks/useAudioEngine', () => ({ seekHowl: vi.fn(), getAudioCurrentTime: () => 0 }))

import { LyricDisplay } from './LyricDisplay'
import { useSettingsStore } from '@/store/settingsStore'
import type { LyricLine } from '@/api/types'

const LINES: LyricLine[] = [
  { time: 5_000, text: 'Hello', translation: '你好' },
  { time: 10_000, text: 'World' },
]

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(window, 'matchMedia').mockImplementation(q => ({
    matches: false, media: q, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList)
  HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  useSettingsStore.setState({ lyricsShowTranslation: true })
  vi.restoreAllMocks()
})

function render(variant: 'fullscreen' | 'panel', lines = LINES) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(<LyricDisplay lines={lines} currentTimeSec={6} variant={variant} />)
  })
  return host
}

describe('歌词译文', () => {
  it.each(['fullscreen', 'panel'] as const)('%s：译文跟在原文那一行里', variant => {
    const el = render(variant)
    const rows = Array.from(el.querySelectorAll('p.lyric-line'))
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelector('.lyric-trans')?.textContent).toBe('你好')
    expect(rows[1].querySelector('.lyric-trans')).toBeNull()
  })

  it('设置里关掉就不显示', () => {
    useSettingsStore.setState({ lyricsShowTranslation: false })
    const el = render('fullscreen')
    expect(el.querySelector('.lyric-trans')).toBeNull()
    expect(el.textContent).toContain('Hello')
  })
})

describe('开头的制作名单', () => {
  const CREDITS: LyricLine[] = ['作词 : 甲', '作曲 : 乙', '编曲 : 丙', '吉他 : 丁', '混音 : 戊']
    .map((text, i) => ({ time: i * 1000, text }))

  it('收成一行小字，不算歌词；多的折起来，点开才全列', () => {
    const el = render('fullscreen', [...CREDITS, ...LINES])
    expect([...el.querySelectorAll('p.lyric-line')].map(p => p.textContent)).toEqual(['Hello你好', 'World'])
    const list = el.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    expect(list.textContent).toMatch(/作词\s?甲/)
    expect(list.textContent).not.toContain('戊')
    act(() => list.click())
    expect(list.textContent).toContain('戊')
  })
})

describe('逐字歌词的折行', () => {
  it('拆成音节的词整个不折行，词与词之间的空格在外面（那里才折得了行）', () => {
    // happy-dom 没有 WAAPI；没有它组件就不逐字排
    Element.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), pause: vi.fn() })) as unknown as typeof Element.prototype.animate
    const words = ['Fah-', 'fah ', 'la-', 'la ', 'end'].map((text, i) => ({ time: 5000 + i * 200, duration: 200, text }))
    const el = render('fullscreen', [{ time: 5000, text: 'Fah-fah la-la end', words }])
    const groups = [...el.querySelectorAll('.lyric-line .whitespace-nowrap')]
    expect(groups).toHaveLength(2)
    for (const group of groups) {
      expect(group.lastChild!.textContent, '组里最后一个节点是词，不是空格').not.toBe(' ')
      expect(group.nextSibling?.textContent).toBe(' ')
    }
  })
})
