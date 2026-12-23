/**
 * @vitest-environment happy-dom
 *
 * 「从别处继续」接受后会在随后约 2 秒里反复定位到上次的位置。
 * 这期间用户换了歌，定位就不该再落到新歌上（原来新歌会被拽到 3 分多钟处）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'

const { seekHowl, getPlayQueue, checkSongFile } = vi.hoisted(() => ({
  checkSongFile: vi.fn(async () => 'present'),
  seekHowl: vi.fn(),
  getPlayQueue: vi.fn(),
}))
vi.mock('@/hooks/useAudioEngine', () => ({
  seekHowl,
  getAudioCurrentTime: () => 0,
}))
vi.mock('@/api', () => ({
  getAdapter: () => ({ getPlayQueue }),
  hasAdapter: () => true,
  getAdapterFor: () => ({ checkSongFile }),
  hasAdapterFor: () => true,
}))

import { useRemoteQueueOffer } from './useQueueSync'
import { usePlayerStore } from '@/store/playerStore'
import { useServerStore } from '@/store/serverStore'
import { saveResumePoint } from '@/services/resumePoint'
import type { Song } from '@/api/types'

const song = (id: string): Song => ({ id, title: `歌${id}`, artist: 'A', album: 'AL', duration: 300, serverId: 'nas' })

let root: Root | null = null
let offer: ReturnType<typeof useRemoteQueueOffer> | null = null
function Probe() {
  offer = useRemoteQueueOffer()
  return null
}

beforeEach(() => {
  vi.useFakeTimers()
  getPlayQueue.mockResolvedValue({ songs: [song('r1'), song('r2'), song('r3')], currentId: 'r1', positionMs: 200_000 })
  usePlayerStore.setState({ currentSong: null, queue: [], queueIndex: -1, isPlaying: false, history: [] } as never)
  useServerStore.setState({ isConnected: true, activeServerId: 'nas' } as never)
})
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  offer = null
  document.body.innerHTML = ''
  localStorage.clear()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('从别处继续：接受后的定位', () => {
  it('定到上次的位置', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => { root!.render(<Probe />) })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(offer?.offer).not.toBeNull()

    act(() => { offer!.accept() })
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })

    expect(seekHowl).toHaveBeenCalledWith(200)
  })

  it('定位重试期间换了歌：不再定到新歌上', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => { root!.render(<Probe />) })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })

    act(() => { offer!.accept() })
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    seekHowl.mockClear()

    vi.setSystemTime(Date.now() + 100)
    act(() => { usePlayerStore.getState().next() })
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) })

    expect(usePlayerStore.getState().currentSong?.id).toBe('r2')
    expect(seekHowl).not.toHaveBeenCalled()
  })
})

describe('从别处继续：什么时候不该提', () => {
  const mount = async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => { root!.render(<Probe />) })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  }

  it('停在开头几秒：没什么可接着听的', async () => {
    getPlayQueue.mockResolvedValue({ songs: [song('r1')], currentId: 'r1', positionMs: 0 })
    await mount()
    expect(offer?.offer).toBeNull()
  })

  it('要续的那首文件已经没了：不提', async () => {
    checkSongFile.mockResolvedValueOnce('missing')
    await mount()
    expect(checkSongFile).toHaveBeenCalledWith('r1')
    expect(offer?.offer).toBeNull()
  })
  it('这台设备后来又听过别的：不拿更早的那份来打断', async () => {
    usePlayerStore.setState({ currentSong: song('x'), queue: [song('x')], queueIndex: 0 } as never)
    saveResumePoint(song('x'), 90, 2_000)
    getPlayQueue.mockResolvedValue({ songs: [song('r1')], currentId: 'r1', positionMs: 200_000, changedAt: 1_000 })
    await mount()
    expect(offer?.offer).toBeNull()
  })

  it('反过来，别处是后来才停下的：照提', async () => {
    usePlayerStore.setState({ currentSong: song('x'), queue: [song('x')], queueIndex: 0 } as never)
    saveResumePoint(song('x'), 90, 1_000)
    getPlayQueue.mockResolvedValue({ songs: [song('r1')], currentId: 'r1', positionMs: 200_000, changedAt: 2_000 })
    await mount()
    expect(offer?.offer?.currentId).toBe('r1')
  })

  it('就是同一首、停在差不多的地方：不提', async () => {
    usePlayerStore.setState({ currentSong: song('r1'), queue: [song('r1')], queueIndex: 0, currentTime: 0 } as never)
    saveResumePoint(song('r1'), 195, 1_000)
    getPlayQueue.mockResolvedValue({ songs: [song('r1')], currentId: 'r1', positionMs: 200_000, changedAt: 2_000 })
    await mount()
    expect(offer?.offer).toBeNull()
  })
})
