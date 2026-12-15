import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Song } from '@/api/types'
import {
  clearListeningEvents,
  readListeningEvents,
  remapListeningEventSongs,
  resetListeningHistoryCache,
  upsertListeningEvent,
  type ListeningEvent,
} from '@/services/listeningHistory'

class MemoryStorage implements Storage {
  private values = new Map<string, string>()
  get length() { return this.values.size }
  clear() { this.values.clear() }
  getItem(key: string) { return this.values.get(key) ?? null }
  key(index: number) { return Array.from(this.values.keys())[index] ?? null }
  removeItem(key: string) { this.values.delete(key) }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

const testSong: Song = {
  id: 'song-1',
  title: 'Song 1',
  artist: 'Artist',
  album: 'Album',
  duration: 200,
  serverId: 'srv-test',
}

function listeningEvent(serverId: string, eventId = 'event-1'): ListeningEvent {
  return {
    version: 2,
    eventId,
    serverId,
    song: { ...testSong, serverId },
    startedAt: 1000,
    endedAt: 101000,
    listenedSeconds: 100,
    completionRate: 0.5,
    outcome: 'qualified',
  }
}

beforeEach(() => {
  // 历史现在以模块级内存副本为读取源，用例之间必须重置
  resetListeningHistoryCache()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: new MemoryStorage(),
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { dispatchEvent: vi.fn() },
  })
  Object.defineProperty(globalThis, 'CustomEvent', {
    configurable: true,
    value: class {
      constructor(public type: string, public init?: unknown) {}
    },
  })
})

describe('listening history persistence', () => {
  it('keeps repeated plays as separate events but upserts the same session', () => {
    upsertListeningEvent(listeningEvent('server-a', 'play-1'))
    upsertListeningEvent(listeningEvent('server-a', 'play-2'))
    upsertListeningEvent({ ...listeningEvent('server-a', 'play-2'), listenedSeconds: 180 })

    const events = readListeningEvents('server-a')
    expect(events).toHaveLength(2)
    expect(events.find(event => event.eventId === 'play-2')?.listenedSeconds).toBe(180)
  })

  it('isolates history by server and clears only the active server', () => {
    upsertListeningEvent(listeningEvent('server-a', 'play-a'))
    upsertListeningEvent(listeningEvent('server-b', 'play-b'))

    expect(readListeningEvents('server-a').map(event => event.eventId)).toEqual(['play-a'])
    expect(readListeningEvents('server-b').map(event => event.eventId)).toEqual(['play-b'])

    clearListeningEvents('server-a')
    expect(readListeningEvents('server-a')).toEqual([])
    expect(readListeningEvents('server-b')).toHaveLength(1)
  })

  it('migrates legacy deduplicated entries into the active server scope', () => {
    // 旧格式数据的定义就是没有 serverId；JSON.stringify 会把 undefined 丢掉，正好还原旧形状
    localStorage.setItem('msp-play-history', JSON.stringify([
      { song: { ...testSong, serverId: undefined }, playedAt: 200000 },
    ]))

    const [migrated] = readListeningEvents('server-a')
    expect(migrated.serverId).toBe('server-a')
    expect(migrated.outcome).toBe('completed')
    expect(migrated.listenedSeconds).toBe(200)
  })
})

describe('remapListeningEventSongs', () => {
  it('只改这个来源、真的变了的记录，其余原样；返回改了几条', async () => {
    upsertListeningEvent(listeningEvent('server-a', 'a-1'))
    upsertListeningEvent({ ...listeningEvent('server-a', 'a-2'), song: { ...testSong, id: 'keep', serverId: 'server-a' } })
    upsertListeningEvent(listeningEvent('server-b', 'b-1'))
    const untouched = readListeningEvents('server-b')[0]

    const changed = await remapListeningEventSongs('server-a', s => (s.id === 'song-1' ? { ...s, id: 'song-1-new' } : s))
    expect(changed).toBe(1)
    expect(readListeningEvents('server-a').map(e => e.song.id).sort()).toEqual(['keep', 'song-1-new'])
    expect(readListeningEvents('server-b')[0]).toBe(untouched)
    // 落盘了：重读 localStorage 也是新 ID
    resetListeningHistoryCache()
    expect(readListeningEvents('server-a').map(e => e.song.id).sort()).toEqual(['keep', 'song-1-new'])
  })

  it('什么都没变时不写盘', async () => {
    upsertListeningEvent(listeningEvent('server-a', 'a-1'))
    const setItem = vi.spyOn(localStorage, 'setItem')
    expect(await remapListeningEventSongs('server-a', s => s)).toBe(0)
    expect(setItem).not.toHaveBeenCalled()
  })
})
