/**
 * @vitest-environment happy-dom
 *
 * 歌词带译文：每句原文下面跟一行小字译文；设置里关掉就不显示。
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

function render(variant: 'fullscreen' | 'panel') {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(<LyricDisplay lines={LINES} currentTimeSec={6} variant={variant} />)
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
