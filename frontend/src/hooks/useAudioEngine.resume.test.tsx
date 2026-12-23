/**
 * @vitest-environment happy-dom
 *
 * 重新打开 App：停在上次那一秒，按播放从那里接着放。
 * 只有「刚打开、还没开始放」这一次算数：打开之后自己点的歌一律从头。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'

/* ── 引擎依赖全部换成可控桩（vi.hoisted：mock 工厂在 import 前执行） ── */
const { scrobble, upsertListeningEvent, reportPlayback, fakeAdapter } = vi.hoisted(() => {
  const scrobble = vi.fn(async () => undefined)
  const upsertListeningEvent = vi.fn(async (_event: unknown) => 0)
  const reportPlayback = vi.fn(async (_songId: string, _state: unknown) => undefined)
  const fakeAdapter = {
    type: 'plugin' as const,
    resolveStreamUrl: async () => ({ url: 'https://cdn.test/a.mp3', expiresAt: Date.now() + 60_000 }),
    scrobble,
    reportPlayback,
    ping: async () => true,
    searchAll: async () => ({ songs: [], albums: [], artists: [] }),
    getStarred: async () => ({ songs: [], albums: [], artists: [] }),
  }
  return { scrobble, upsertListeningEvent, reportPlayback, fakeAdapter }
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
  return { ...real, upsertListeningEvent, isQualifiedListeningEvent: () => true }
})

vi.mock('@/components/ui/use-toast', () => ({ toast: vi.fn() }))
vi.mock('@/lib/network', () => ({
  isMeteredConnection: () => false,
  onConnectionChange: () => () => undefined,
}))
vi.mock('@/lib/queryClient', () => ({
  queryClient: { getQueryData: () => undefined, setQueryData: () => undefined, cancelQueries: async () => undefined },
}))

import { QueryClientProvider } from '@tanstack/react-query'
import { QueryClient } from '@tanstack/react-query'
import { useAudioEngine } from './useAudioEngine'
import { saveResumePoint } from '@/services/resumePoint'
import { usePlayerStore } from '@/store/playerStore'
import { useServerStore } from '@/store/serverStore'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function Probe() {
  useAudioEngine()
  return null
}

function ProbeTree() {
  return (
    <QueryClientProvider client={queryClient}>
      <Probe />
    </QueryClientProvider>
  )
}

let root: Root | null = null
let audio: HTMLAudioElement | null = null

beforeEach(() => {
  // 捕获模块级 audioEl：引擎 play() 时记录 this
  const realPlay = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (this: HTMLAudioElement) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 测试要捕获引擎内部的模块级元素
    audio = this
    return Promise.resolve()
  }
  HTMLMediaElement.prototype.pause = function () { /* noop */ }
  HTMLMediaElement.prototype.load = function (this: HTMLAudioElement) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 同上：没按播放之前只有 load
    audio ??= this
  }

  usePlayerStore.setState({
    currentSong: { id: 's1', title: '上次那首', artist: 'A', album: 'AL', duration: 240, serverId: 'srv' },
    queue: [{ id: 's1', title: '上次那首', artist: 'A', album: 'AL', duration: 240, serverId: 'srv' }],
    queueIndex: 0,
    isPlaying: false,
    playVersion: 1,
    repeatMode: 'none',
    repeatSeekToken: 0,
    currentTime: 0,
    duration: 240,
  } as never)
  useServerStore.setState({
    isConnected: true,
    activeServerId: 'srv',
    connectedServerIds: ['srv'],
    startupConnectSettled: true,
    servers: [{ id: 'srv', name: 'srv', type: 'plugin', pluginId: 'p' } as never],
  } as never)

  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  HTMLMediaElement.prototype.play = realPlayRef
  act(() => { root?.unmount() })
  document.body.innerHTML = ''
  audio = null
  localStorage.clear()
  vi.clearAllMocks()
})
const realPlayRef = HTMLMediaElement.prototype.play

const settle = () => act(async () => { for (let i = 0; i < 50; i++) await Promise.resolve() })
const SONG = { id: 's1', serverId: 'srv' }

describe('重新打开 App：从上次停下的地方接着', () => {
  it('还没按播放，进度条就停在上次那一秒；按了播放，声音也从那里起', async () => {
    saveResumePoint(SONG, 83)
    act(() => { root!.render(<ProbeTree />) })
    await settle()
    expect(usePlayerStore.getState().currentTime).toBe(83)
    expect(usePlayerStore.getState().isPlaying, '只是停在那里，不自己响').toBe(false)

    act(() => { usePlayerStore.getState().togglePlay() })
    await settle()
    expect(audio, '引擎挂上了流').not.toBeNull()
    act(() => {
      Object.defineProperty(audio!, 'duration', { configurable: true, value: 240 })
      Object.defineProperty(audio!, 'readyState', { configurable: true, value: 4 })
      Object.defineProperty(audio!, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 240 } })
      audio!.dispatchEvent(new Event('loadedmetadata'))
      audio!.dispatchEvent(new Event('canplay'))
    })
    // 往回让一点点，接得上气口
    expect(audio!.currentTime).toBeGreaterThan(82)
    expect(audio!.currentTime).toBeLessThanOrEqual(83)
  })

  it('没有记过，或者记的是另一首：从 0:00 起', async () => {
    saveResumePoint({ id: 'other', serverId: 'srv' }, 83)
    act(() => { root!.render(<ProbeTree />) })
    await settle()
    expect(usePlayerStore.getState().currentTime).toBe(0)
  })

  it('一打开就点了这首歌来放（已经在播放状态）：那是要从头听', async () => {
    saveResumePoint(SONG, 83)
    usePlayerStore.setState({ isPlaying: true } as never)
    act(() => { root!.render(<ProbeTree />) })
    await settle()
    expect(usePlayerStore.getState().currentTime).toBe(0)
  })
})
