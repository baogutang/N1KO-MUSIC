import { beforeEach, describe, expect, it, vi } from 'vitest'

const { checkSongFile, lists } = vi.hoisted(() => ({
  checkSongFile: vi.fn(async (_id: string) => 'present' as 'present' | 'missing' | 'unknown'),
  lists: { value: true },
}))
vi.mock('@/api', () => ({
  hasAdapterFor: (id: string) => id !== 'off',
  getAdapterFor: () => ({ checkSongFile, listsMissingFiles: () => lists.value }),
}))

import { checkSongFile as check, keepPlayable } from './songFiles'
import { isFileMissing, liveMissingKeys, useMissingFilesStore } from '@/store/missingFilesStore'
import { applyRecommendationConstraints } from '@/services/recommendationFilters'
import type { Song } from '@/api/types'

const song = (id: string, serverId = 'nas'): Song =>
  ({ id, title: id, artist: 'A', album: 'AL', duration: 200, serverId })
const ids = (songs: Song[]) => songs.map(s => s.id)

beforeEach(() => {
  checkSongFile.mockReset().mockResolvedValue('present')
  lists.value = true
  useMissingFilesStore.setState({ missing: {} })
})

describe('核对歌曲文件', () => {
  it('滤掉没了的、保持顺序、凑够就停', async () => {
    checkSongFile.mockImplementation(async id => (id.startsWith('x') ? 'missing' : 'present'))
    const songs = ['x1', 'a1', 'x2', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1'].map(id => song(id))
    expect(ids(await keepPlayable(songs, s => s, 3))).toEqual(['a1', 'b1', 'c1'])
    // 第三批（g1）不用问
    expect(checkSongFile.mock.calls.map(c => c[0])).not.toContain('g1')
    expect(isFileMissing(song('x1'))).toBe(true)
  })

  it('问不到就放行，而且不再逐首等', async () => {
    checkSongFile.mockResolvedValue('unknown')
    const songs = Array.from({ length: 12 }, (_, i) => song(`u${i}`))
    expect(await keepPlayable(songs, s => s)).toHaveLength(12)
    expect(checkSongFile).toHaveBeenCalledTimes(4)
  })

  it('不会保留失效条目的服务器、没连上的来源：不问', async () => {
    lists.value = false
    expect(await keepPlayable([song('p1'), song('p2', 'off')], s => s)).toHaveLength(2)
    expect(checkSongFile).not.toHaveBeenCalled()
  })

  it('文件回来了就从名单里抹掉', async () => {
    checkSongFile.mockResolvedValueOnce('missing')
    await check(song('back'))
    expect(isFileMissing(song('back'))).toBe(true)
    await check(song('back'))
    expect(isFileMissing(song('back'))).toBe(false)
  })

  it('名单一天后过期；同一个 id 在别的音源上不受影响', () => {
    const now = Date.now()
    useMissingFilesStore.getState().mark([song('m')], now)
    expect(liveMissingKeys(undefined, now).has('nas:m')).toBe(true)
    expect(liveMissingKeys(undefined, now + 25 * 60 * 60 * 1000).size).toBe(0)
    expect(isFileMissing(song('m', 'other'), now)).toBe(false)
  })

  it('推荐不再端出名单里的歌', () => {
    useMissingFilesStore.getState().mark([song('m')])
    expect(ids(applyRecommendationConstraints([song('m'), song('n')], { missingFiles: liveMissingKeys() })))
      .toEqual(['n'])
  })
})
