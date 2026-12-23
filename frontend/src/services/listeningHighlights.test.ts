/**
 * 「我的听歌」的几条亮点：只由真实数据得出，没有依据就不出现。
 */
import { describe, expect, it } from 'vitest'
import { buildHighlights } from '@/services/listeningHighlights'
import type { ListeningEvent } from '@/services/listeningHistory'
import type { Song } from '@/api/types'
import { setLocale } from '@/i18n'

setLocale('zh-CN')

const NOW = new Date(2026, 7, 15, 12, 0, 0, 0).getTime()
const daysAgo = (days: number) => new Date(2026, 7, 15 - days, 11, 0, 0, 0).getTime()

function song(id: string, artist: string): Song {
  return { id, serverId: 's', title: `Song ${id}`, artist, album: 'A', albumId: 'A', duration: 200 }
}

function event(target: Song, at: number, listened = 200): ListeningEvent {
  return {
    version: 2,
    eventId: `${target.id}-${at}`,
    serverId: 's',
    song: target,
    startedAt: at - listened * 1000,
    endedAt: at,
    listenedSeconds: listened,
    completionRate: listened / target.duration,
    outcome: 'completed',
  }
}

describe('buildHighlights', () => {
  it('没有数据、数据太少时一条都不说', () => {
    expect(buildHighlights([], 30, NOW)).toEqual({ highlights: [], newArtists: [] })
    expect(buildHighlights([event(song('1', 'A'), daysAgo(1))], 30, NOW).highlights).toEqual([])
  })

  it('一首歌连着听了十五遍：一场、重复、那一天、那位歌手都有依据', () => {
    const events = Array.from({ length: 15 }, (_, i) => event(song('same', '张三'), daysAgo(3) + i * 200_000))
    const { highlights } = buildHighlights(events, 30, NOW)
    expect(highlights.map(h => h.label)).toEqual(['最长的一场', '单曲重复最多', '听得最久的一天', '陪伴最久的歌手'])
    // 15 首 × 200 秒，首尾相接
    expect(highlights[0].value).toBe('50 分钟')
    expect(highlights[1]).toMatchObject({ value: 'Song same', detail: '15 次' })
    expect(highlights[2].value).toBe('8月12日')
    expect(highlights[3].value).toBe('张三')
  })

  it('范围之外的收听不参与', () => {
    const events = Array.from({ length: 15 }, (_, i) => event(song('old', '张三'), daysAgo(60) + i * 200_000))
    expect(buildHighlights(events, 30, NOW).highlights).toEqual([])
    expect(buildHighlights(events, 180, NOW).highlights).toHaveLength(4)
  })

  it('第一次听到的歌手只算此前从没听过的', () => {
    const events = [
      event(song('x', '老王'), daysAgo(40)),
      event(song('a', '老王'), daysAgo(2)),
      event(song('b', '新人'), daysAgo(2)),
      event(song('c', '新人'), daysAgo(1)),
    ]
    expect(buildHighlights(events, 30, NOW).newArtists).toMatchObject([{ name: '新人', count: 2 }])
  })

  it('记录刚开始攒时不把每位歌手都说成新认识的', () => {
    expect(buildHighlights([event(song('b', '新人'), daysAgo(2))], 30, NOW).newArtists).toEqual([])
    expect(buildHighlights([event(song('b', '新人'), daysAgo(2))], 'all', NOW).newArtists).toEqual([])
  })
})
