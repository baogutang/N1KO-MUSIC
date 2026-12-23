import { describe, expect, it } from 'vitest'
import type { Album, Song } from '@/api/types'
import { onePerArtist, recentlyAddedIsMeaningful } from './homeShelves'

const DAY = 86_400_000
const NOW = new Date(2026, 11, 22, 12).getTime()
const albums = (...ago: Array<number | undefined>) =>
  ago.map((d, i) => ({ id: `a${i}`, addedAt: d === undefined ? undefined : NOW - d * DAY }) as Album)
const song = (id: string, artist: string) => ({ id, artist, title: id }) as Song

describe('「最近添加」能不能信', () => {
  it('这几天陆续加的：显示', () => {
    expect(recentlyAddedIsMeaningful(albums(1, 2, 3, 8, 9, 20), NOW)).toBe(true)
  })
  it('所有专辑都是同一天加的（曲库重建过）：不显示', () => {
    expect(recentlyAddedIsMeaningful(albums(5, 5, 5, 5, 5, 5, 5), NOW)).toBe(false)
  })
  it('最新的一张也是几个月前的：不显示', () => {
    expect(recentlyAddedIsMeaningful(albums(120, 130, 200), NOW)).toBe(false)
  })
  it('服务器不给日期：没法判断，照旧显示；一张都没有：不显示', () => {
    expect(recentlyAddedIsMeaningful(albums(undefined, undefined), NOW)).toBe(true)
    expect(recentlyAddedIsMeaningful([], NOW)).toBe(false)
  })
})

describe('每位歌手先放一首', () => {
  it('同一个人的往后排，够数就不用了', () => {
    const list = [song('1', '甲'), song('2', '甲'), song('3', '乙'), song('4', '丙')]
    expect(onePerArtist(list, 3).map(s => s.id)).toEqual(['1', '3', '4'])
    expect(onePerArtist(list, 4).map(s => s.id)).toEqual(['1', '3', '4', '2'])
  })
})
