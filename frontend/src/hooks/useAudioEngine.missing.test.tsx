/**
 * @vitest-environment happy-dom
 *
 * 音乐服务器上的文件没了（Navidrome 还留着条目）：`<audio>` 只报 code 4。
 * 用户要看到的是一句人话，然后音乐接着放；不该看到服务器地址，也不该停在原地。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'

const { checkSongFile, toast, fakeAdapter } = vi.hoisted(() => {
  const checkSongFile = vi.fn(async (id: string) => (id.startsWith('x') ? 'missing' : 'present') as string)
  const dismiss = vi.fn()
  return {
    checkSongFile,
    toast: vi.fn((_options: { title?: string; description?: string }) => ({ id: '1', dismiss, update: vi.fn() })),
    fakeAdapter: {
      type: 'subsonic' as const,
      checkSongFile,
      getStreamUrl: (id: string, _rate: number, format = '') =>
        `https://nas.test/rest/stream?id=${id}&u=niko&t=token${format ? `&format=${format}` : ''}`,
      scrobble: vi.fn(async () => undefined),
      ping: async () => true,
      searchAll: async () => ({ songs: [], albums: [], artists: [] }),
      getStarred: async () => ({ songs: [], albums: [], artists: [] }),
    },
  }
})
vi.mock('@/api', () => ({
  getAdapterFor: () => fakeAdapter,
  hasAdapterFor: () => true,
  adapterForSource: () => fakeAdapter,
  getAdapter: () => fakeAdapter,
  hasAdapter: () => true,
  findAdapterFor: () => fakeAdapter,
  listAdapters: () => [],
}))
vi.mock('@/services/listeningHistory', async importOriginal => {
  const real = await importOriginal<typeof import('@/services/listeningHistory')>()
  return { ...real, upsertListeningEvent: vi.fn(async () => 0), isQualifiedListeningEvent: () => true }
})
vi.mock('@/components/ui/use-toast', () => ({ toast }))
vi.mock('@/lib/network', () => ({
  isMeteredConnection: () => false,
  onConnectionChange: () => () => undefined,
}))
vi.mock('@/lib/queryClient', () => ({
  queryClient: { getQueryData: () => undefined, setQueryData: () => undefined, cancelQueries: async () => undefined },
}))

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAudioEngine } from './useAudioEngine'
import { usePlayerStore } from '@/store/playerStore'
import { useServerStore } from '@/store/serverStore'
import { useMissingFilesStore } from '@/store/missingFilesStore'
import type { Song } from '@/api/types'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})
function Probe() {
  useAudioEngine()
  return null
}

const song = (id: string): Song => ({ id, title: `歌${id}`, artist: 'A', album: 'AL', duration: 200, serverId: 'nas' })
const proto = HTMLMediaElement.prototype
const real = { play: proto.play, pause: proto.pause, load: proto.load }

let root: Root | null = null
let el: HTMLAudioElement | null = null
/** 每次设好 src 后 load()：文件没了的歌随即报 code 4，和浏览器收到一段 JSON 时一样 */
const loaded: string[] = []

beforeEach(() => {
  vi.useFakeTimers()
  loaded.length = 0
  proto.play = function () { return Promise.resolve() }
  proto.pause = function () { /* noop */ }
  proto.load = function (this: HTMLAudioElement) {
    const id = new URL(this.src || 'https://none.test/').searchParams.get('id')
    if (!id) return
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 测试要捕获引擎内部的模块级元素
    el = this
    loaded.push(this.src)
    const bad = id.startsWith('x') || id.startsWith('d')
    Object.defineProperty(this, 'error', {
      configurable: true, get: () => (bad ? { code: 4, message: 'Format error' } : null),
    })
    if (bad) setTimeout(() => this.dispatchEvent(new Event('error')), 5)
  }
  useMissingFilesStore.setState({ missing: {} })
  useServerStore.setState({
    isConnected: true,
    activeServerId: 'nas',
    connectedServerIds: ['nas'],
    startupConnectSettled: true,
    servers: [{ id: 'nas', name: 'nas', type: 'subsonic' } as never],
  } as never)
})
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  el = null
  document.body.innerHTML = ''
  Object.assign(proto, real)
  vi.useRealTimers()
  vi.clearAllMocks()
})

async function start(ids: string[], state: Record<string, unknown> = {}) {
  const queue = ids.map(song)
  usePlayerStore.setState({
    currentSong: queue[0], queue, queueIndex: 0, isPlaying: true, history: [],
    playVersion: 1, repeatMode: 'off', shuffle: false, currentTime: 0, duration: 200, ...state,
  } as never)
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root!.render(<QueryClientProvider client={queryClient}><Probe /></QueryClientProvider>) })
  await run(6000)
}
/** 分小步走：act 结束时 React 才提交，切歌的 effect 要靠它一轮一轮地跑 */
async function run(ms: number) {
  for (let t = 0; t < ms; t += 50) await act(async () => { await vi.advanceTimersByTimeAsync(50) })
}
const lastToast = () => toast.mock.calls.at(-1)?.[0]
const player = () => usePlayerStore.getState()

describe('文件不在音乐服务器上', () => {
  it('不再换格式重试，说清楚是哪首、接着放下一首', async () => {
    await start(['x1', 's2'])
    expect(player().currentSong?.id).toBe('s2')
    expect(player().isPlaying).toBe(true)
    expect(loaded.filter(url => url.includes('id=x1'))).toHaveLength(1)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(lastToast()?.title).toContain('歌x1')
    expect(useMissingFilesStore.getState().missing).toHaveProperty('nas:x1')
  })

  it('连着几首都没了：一路跳到能放的那首，合成一句说', async () => {
    await start(['x1', 'x2', 'x3', 's4'])
    expect(player().currentSong?.id).toBe('s4')
    expect(lastToast()?.title).toContain('3')
  })

  it('整个曲库都没了（硬盘没挂上）：跳满 10 首就停下', async () => {
    await start(Array.from({ length: 15 }, (_, i) => `x${i}`))
    expect(player().isPlaying).toBe(false)
    expect(player().queueIndex).toBe(9)
  })

  it('列表循环绕回来就停，不空转', async () => {
    await start(['x1', 'x2'], { repeatMode: 'all' })
    expect(player().isPlaying).toBe(false)
    expect(checkSongFile.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('刚打开应用、没在放：不弹提示也不跳，按播放才往下走', async () => {
    await start(['x1', 's2'], { isPlaying: false })
    expect(toast).not.toHaveBeenCalled()
    expect(player().currentSong?.id).toBe('x1')
    act(() => { player().resume() })
    await run(6000)
    expect(player().currentSong?.id).toBe('s2')
    expect(player().isPlaying).toBe(true)
  })

  it('文件回来了：能读到时长就从名单里抹掉', async () => {
    useMissingFilesStore.getState().mark([song('s1')])
    await start(['s1'])
    act(() => { el!.dispatchEvent(new Event('loadedmetadata')) })
    expect(useMissingFilesStore.getState().missing).toEqual({})
  })
})

describe('文件在、但就是解不了码', () => {
  it('照旧换格式重试；最后的报错不带服务器地址和用户名', async () => {
    await start(['d1', 's2'])
    expect(loaded.filter(url => url.includes('id=d1')).length).toBeGreaterThan(1)
    expect(player().isPlaying).toBe(false)
    const shown = JSON.stringify(lastToast())
    expect(shown).toContain('歌d1')
    expect(shown).not.toMatch(/nas\.test|niko|http/)
  })
})
