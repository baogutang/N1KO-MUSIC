/**
 * @vitest-environment happy-dom
 *
 * 曲库 · 歌曲页：整份列表一次取全，「播放全部」放的就是屏幕上这张列表。
 * 早先页头写的是全库总数，点下去却只播已加载的前 100 首。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Song } from '@/api/types'

const { adapter, playAllInOrder, playAllShuffled } = vi.hoisted(() => ({
  adapter: {
    getSongs: vi.fn(),
    getAlbums: vi.fn(),
    getArtists: vi.fn(),
  },
  playAllInOrder: vi.fn(),
  playAllShuffled: vi.fn(),
}))

vi.mock('@/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api')>()),
  getAdapter: vi.fn(() => adapter),
  adapterForSource: vi.fn(() => adapter),
  getAdapterFor: vi.fn(() => adapter),
  hasAdapter: vi.fn(() => true),
  hasAdapterFor: vi.fn(() => true),
}))
vi.mock('@/hooks/useSourceQueries', async importOriginal => ({
  ...(await importOriginal<typeof import('@/hooks/useSourceQueries')>()),
  useSourceCapabilities: vi.fn(() => ({})),
}))
// 列表本身与本测试无关（它是虚拟化的，happy-dom 里量不出高度）
vi.mock('@/components/music/SongList', () => ({ SongList: () => null }))
vi.mock('@/utils/playActions', () => ({ playAllInOrder, playAllShuffled }))

import Library from './Library'
import { useServerStore } from '@/store/serverStore'

const song = (i: number): Song => ({
  id: `s${i}`, title: `歌${i}`, artist: 'A', album: 'AL', serverId: 'nas', duration: 200,
})

/** 模拟 Subsonic 的分页：按 offset/size 切一个 total 首的库；total 为 undefined 时当作永远有下一页 */
function serveSongs(total: number | undefined, reportTotal = true) {
  adapter.getSongs.mockImplementation(async ({ offset = 0, size = 100 }: { offset?: number; size?: number }) => {
    const end = total == null ? offset + size : Math.min(offset + size, total)
    const items = Array.from({ length: Math.max(0, end - offset) }, (_, k) => song(offset + k))
    return { items, total: reportTotal ? total : undefined, offset, size }
  })
}

let root: Root | null = null

function mount() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  root = createRoot(host)
  act(() => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/library']}>
          <Library />
        </MemoryRouter>
      </QueryClientProvider>
    )
  })
}

async function flush(times = 8) {
  for (let i = 0; i < times; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  }
}

const button = (label: RegExp) =>
  [...document.querySelectorAll('button')].find(b => label.test(`${b.textContent} ${b.getAttribute('aria-label')}`)) as HTMLButtonElement | undefined
const playAllButton = () => button(/播放全部|Play all/i)

/** React 管着的输入框：要走原生 setter 才算真的打了字 */
function type(text: string) {
  const input = document.querySelector<HTMLInputElement>('input')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useServerStore.setState({
    activeServerId: 'nas', connectedServerIds: ['nas'], isConnected: true,
    servers: [{ id: 'nas', name: 'NAS', type: 'subsonic' }],
  } as never)
  adapter.getAlbums.mockResolvedValue({ items: [], total: 0, offset: 0, size: 50 })
  adapter.getArtists.mockResolvedValue([])
})
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('曲库页：播放全部要播全库', () => {
  it('1200 首的库：分三页取全，一页取完才取下一页，播的是全部 1200 首', async () => {
    let running = 0
    let most = 0
    serveSongs(1200)
    const real = adapter.getSongs.getMockImplementation()!
    adapter.getSongs.mockImplementation(async (p: object) => {
      most = Math.max(most, ++running)
      await Promise.resolve()
      running--
      return real(p)
    })
    mount()
    await flush()

    expect(adapter.getSongs.mock.calls.map(c => c[0].offset)).toEqual([0, 500, 1000])
    expect(most, '同一时间只发一个请求：家里的服务器经不起并发').toBe(1)

    await act(async () => { playAllButton()!.click() })
    const [list] = playAllInOrder.mock.calls[0]
    expect(list).toHaveLength(1200)
    expect(new Set(list.map((s: Song) => s.id)).size).toBe(1200)
  })

  it('筛过之后：只放筛出来的这些', async () => {
    serveSongs(60)
    mount()
    await flush()
    type('歌5')
    await flush()

    await act(async () => { playAllButton()!.click() })
    const titles = playAllInOrder.mock.calls[0][0].map((s: Song) => s.title)
    expect(titles).toHaveLength(11) // 歌5、歌50–歌59
    expect(titles.every((x: string) => x.startsWith('歌5'))).toBe(true)
  })

  it('还没取完：不摆能点的「播放全部」，免得只放前一截', async () => {
    serveSongs(1200)
    const real = adapter.getSongs.getMockImplementation()!
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    adapter.getSongs.mockImplementation(async (p: { offset?: number }) => {
      if (p.offset === 500) await gate
      return real(p)
    })
    mount()
    await flush()
    expect(playAllButton()).toBeUndefined()
    expect(document.body.textContent, '告诉人读到第几首了').toMatch(/500/)

    release()
    await flush()
    expect(playAllButton()!.disabled).toBe(false)
  })

  it('中途某页取失败：说出错、给重试，重试成功后是完整的一份', async () => {
    serveSongs(1200)
    const real = adapter.getSongs.getMockImplementation()!
    adapter.getSongs.mockImplementation(async (p: { offset?: number }) => {
      if (p.offset === 1000) throw new Error('boom')
      return real(p)
    })
    mount()
    await flush()
    const retry = button(/重试|Retry/i)
    expect(retry, '有重试按钮').toBeTruthy()
    expect(playAllButton()).toBeUndefined()

    adapter.getSongs.mockImplementation(real)
    await act(async () => { retry!.click() })
    await flush()
    await act(async () => { playAllButton()!.click() })
    expect(playAllInOrder.mock.calls[0][0]).toHaveLength(1200)
  })
})
