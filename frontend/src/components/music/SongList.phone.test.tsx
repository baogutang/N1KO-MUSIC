/**
 * @vitest-environment happy-dom
 *
 * 手机上的歌曲行：序号、爱心和时长加起来占掉大半行，歌名只剩四五个字母。
 * 窄屏一律只留封面、歌名、歌手和「更多」；收藏在「更多」里照样能点到。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Song } from '@/api/types'

const { windowClass } = vi.hoisted(() => ({ windowClass: { value: 'compact' } }))
vi.mock('@/lib/platform', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/platform')>()),
  useWindowClass: () => windowClass.value,
}))
vi.mock('@/hooks/useSourceQueries', async importOriginal => ({
  ...(await importOriginal<typeof import('@/hooks/useSourceQueries')>()),
  useSourceCapabilities: () => ({
    nas: { search: true, favorites: true, playlists: true, scrobble: true, smartPlaylists: false, shares: false, lyrics: true, radio: false, rating: false },
  }),
}))

import { SongList } from './SongList'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement
afterEach(() => { act(() => root?.unmount()); root = null; host.remove() })

const songs = [{ id: 's0', title: '再度重相逢', artist: '伍佰', album: 'AL', serverId: 'nas', duration: 209 } as Song]

function render(size: string, props: Partial<React.ComponentProps<typeof SongList>> = {}) {
  windowClass.value = size
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><SongList songs={songs} selectable={false} {...props} /></MemoryRouter>
      </QueryClientProvider>
    )
  })
  return host.textContent ?? ''
}

const FAVORITE = /收藏|喜欢|favourite|favorite/i

describe('手机上的歌曲行', () => {
  it('宽屏：序号、时长都在', () => {
    const text = render('wide')
    expect(text).toContain('01')
    expect(text).toContain('3:29')
  })

  it('手机：序号和时长让位给歌名，收藏还在「更多」里', async () => {
    const text = render('compact')
    expect(text).not.toContain('01')
    expect(text).not.toContain('3:29')
    const more = host.querySelector<HTMLElement>('[aria-haspopup="menu"]')!
    await act(async () => {
      more.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
    })
    const items = [...document.body.querySelectorAll('[role="menuitem"]')].map(el => el.textContent?.trim() ?? '')
    expect(items.some(label => FAVORITE.test(label)), items.join(' / ')).toBe(true)
  })

  it('没有封面的行（专辑曲目）和榜单名次：序号留着', () => {
    expect(render('compact', { showCover: false })).toContain('01')
    act(() => root!.unmount()); host.remove()
    expect(render('compact', { ranked: true })).toContain('01')
  })

  it('右边那格换成了别的话：挪到歌手后面，不丢', () => {
    const text = render('compact', { metaOf: () => '17:22', noteOf: () => '没听完就切了' })
    expect(text).toContain('17:22')
    expect(text).toContain('没听完就切了')
  })
})
