/**
 * @vitest-environment happy-dom
 *
 * 服务器升到 Navidrome 0.64+（全库换了 ID 编码）之后，头一回从响应里认出来的那一刻：
 * 产品与版本要落盘，这个来源在播放队列里的旧 ID 要当场换掉（「从别处继续」紧接着就拿它比对），
 * 别的来源一首都不能动；已经是新版、或者是老版本时什么都不改。
 */

import { beforeEach, describe, expect, it } from 'vitest'
import type { ServerConfig, Song } from '@/api/types'
import { usePlayerStore } from '@/store/playerStore'
import { useServerStore } from '@/store/serverStore'
import { remapServerScopedKeys } from '@/services/navidromeIdMigration'

const NAS = 'nas'
const WY = 'wy'
const OLD = 'RLoET2UCNdx91vhgoBlBnt'
const NEW = '72s8m22uwKiskaWaXJVPdq'
const OLD2 = 'XUOXdRka07YpyT6qZE10wH'
const NEW2 = '5f8BkFwqI8U4jzycHc0Xs5'

function server(id: string, extra: Partial<ServerConfig> = {}): ServerConfig {
  return { id, name: id, type: 'subsonic', url: '', username: '', token: '', isActive: false, createdAt: 0, ...extra }
}

function song(id: string, serverId: string, extra: Partial<Song> = {}): Song {
  return { id, title: `Song ${id}`, artist: 'A', album: 'B', duration: 200, serverId, ...extra }
}

function seed(serverExtra: Partial<ServerConfig> = {}) {
  useServerStore.setState({ servers: [server(NAS, serverExtra), server(WY, { type: 'plugin' })] })
  const queue = [
    song(OLD, NAS, { coverArt: `mf-${OLD}_67a1b2c3`, albumId: '6b3FD9USy0R7qgRm6ZcUYQ' }),
    song(OLD, WY),
    song(OLD2, NAS),
  ]
  usePlayerStore.setState({
    queue,
    queueIndex: 0,
    currentSong: queue[0],
    history: [song(OLD2, NAS)],
  })
}

beforeEach(() => {
  usePlayerStore.setState({ queue: [], queueIndex: -1, currentSong: null, history: [] })
})

describe('noteServerInfo', () => {
  it('头一回认出新 ID 的 Navidrome：落盘，并把这个来源的队列、当前曲、历史换成新 ID', () => {
    seed()
    useServerStore.getState().noteServerInfo(NAS, { product: 'navidrome', version: '0.65.0 (b2debbb3)' })

    const saved = useServerStore.getState().servers.find(s => s.id === NAS)
    expect(saved).toMatchObject({ serverProduct: 'navidrome', version: '0.65.0 (b2debbb3)' })

    const { queue, currentSong, history, queueIndex } = usePlayerStore.getState()
    expect(queue.map(s => s.id)).toEqual([NEW, OLD, NEW2])
    expect(queue[0].coverArt).toBe(`mf-${NEW}_67a1b2c3`)
    expect(queue[0].albumId).toBe('6b3FD9USy0R7qgRm6ZcUYQ')
    // 当前曲仍是队列里那一项本身
    expect(currentSong).toBe(queue[queueIndex])
    expect(history.map(s => s.id)).toEqual([NEW2])
  })

  it('老版本的 Navidrome：只落盘，ID 不动', () => {
    seed()
    const before = usePlayerStore.getState().queue
    useServerStore.getState().noteServerInfo(NAS, { product: 'navidrome', version: '0.55.1' })
    expect(useServerStore.getState().servers[0].version).toBe('0.55.1')
    expect(usePlayerStore.getState().queue).toBe(before)
  })

  it('本来就记着是新版（0.65 → 0.66）：只更新版本，不再改写', () => {
    seed({ serverProduct: 'navidrome', version: '0.65.0' })
    const before = usePlayerStore.getState().queue
    useServerStore.getState().noteServerInfo(NAS, { product: 'navidrome', version: '0.66.0' })
    expect(useServerStore.getState().servers[0].version).toBe('0.66.0')
    expect(usePlayerStore.getState().queue).toBe(before)
  })

  it('没变就什么都不做', () => {
    seed({ serverProduct: 'navidrome', version: '0.65.0' })
    const servers = useServerStore.getState().servers
    useServerStore.getState().noteServerInfo(NAS, { product: 'navidrome', version: '0.65.0' })
    expect(useServerStore.getState().servers).toBe(servers)
  })
})

describe('remapServerScopedKeys', () => {
  it('只换这个来源名下的键；新旧键都在时留新的；没变返回原对象', () => {
    const cache = {
      [`${NAS}:${OLD}`]: 'old-pick',
      [`${NAS}:${NEW2}`]: 'new-pick',
      [`${NAS}:${OLD2}`]: 'stale-pick',
      [`${WY}:${OLD}`]: 'other-source',
    }
    expect(remapServerScopedKeys(cache, NAS)).toEqual({
      [`${NAS}:${NEW}`]: 'old-pick',
      [`${NAS}:${NEW2}`]: 'new-pick',
      [`${WY}:${OLD}`]: 'other-source',
    })
    const clean = { [`${NAS}:${NEW}`]: 1 }
    expect(remapServerScopedKeys(clean, NAS)).toBe(clean)
  })
})
