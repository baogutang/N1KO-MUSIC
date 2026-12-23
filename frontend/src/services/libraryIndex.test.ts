import { describe, expect, it } from 'vitest'
import type { Album, Artist, Song } from '@/api/types'
import {
  addedDatesAreUsable, copiesOf, createMatcher, duetsOf, joinSongs, mergeAlbums, realArtists, songsPerArtist, viewAlbums, viewArtists, viewSongs,
} from './libraryIndex'

const song = (id: string, title: string, artist: string, extra: Partial<Song> = {}): Song =>
  ({ id, title, artist, album: '专辑', duration: 200, serverId: 'nas', ...extra })
const artist = (name: string): Artist => ({ id: name, name, serverId: 'nas' })
const album = (id: string, name: string, by: string, songCount = 1, extra: Partial<Album> = {}): Album =>
  ({ id, name, artist: by, songCount, serverId: 'nas', ...extra })

describe('找', () => {
  const match = (q: string, ...texts: string[]) => createMatcher(q)!(...texts)

  it('名字里有就算，不分大小写和标点', () => {
    expect(match('gem', 'G.E.M.邓紫棋')).toBe(true)
    expect(match('紫棋', 'G.E.M.邓紫棋')).toBe(true)
    expect(match('周深', '周杰伦')).toBe(false)
  })

  it('只打拼音首字母也行，但不去匹配英文名里的字母', () => {
    expect(match('syz', '孙燕姿')).toBe(true)
    expect(match('zjl', '周杰伦')).toBe(true)
    expect(match('dzq', 'G.E.M.邓紫棋')).toBe(true)
    expect(match('syz', '林俊杰 • 孙燕姿')).toBe(true)
    expect(match('tyf', 'The Way You Felt')).toBe(false)
    // 要从一个词的开头对起，中间凑巧连上的不算
    expect(match('syz', '阿桑 - 一直很安静')).toBe(false)
    expect(match('syz', '我是一只鱼')).toBe(false)
  })

  it('什么都没打就是不筛', () => {
    expect(createMatcher('  ')).toBeNull()
  })
})

describe('歌的排法', () => {
  const songs = [song('1', '晴天', '周杰伦'), song('2', '安静', '周杰伦'), song('3', '后来', '刘若英'), song('4', '无名', '')]

  it('按歌手：同一位歌手里按歌名，没有歌手的放最后，字母记着从第几行开始', () => {
    const view = viewSongs(songs, 'artist', null, () => 0)
    expect(view.songs.map(s => s.id)).toEqual(['3', '2', '1', '4'])
    expect(view.stops).toEqual([{ letter: 'L', index: 0 }, { letter: 'Z', index: 1 }, { letter: '#', index: 3 }])
  })

  it('听得最多的在前：没有字母', () => {
    const view = viewSongs(songs, 'plays', null, s => (s.id === '3' ? 9 : 1))
    expect(view.songs[0].id).toBe('3')
    expect(view.stops).toEqual([])
  })
})

describe('加入日期可不可信', () => {
  const day = 86_400_000
  it('四成以上是同一天加的就不可信', () => {
    expect(addedDatesAreUsable([1 * day, 1 * day, 1 * day, 5 * day, 9 * day])).toBe(false)
    expect(addedDatesAreUsable([1, 2, 3, 4, 5].map(n => n * day))).toBe(true)
    expect(addedDatesAreUsable([undefined, undefined])).toBe(false)
  })
})

describe('歌手', () => {
  it('合唱条目：每个人都单独在列表里时不再占一格', () => {
    const list = realArtists(['周杰伦', '费玉清', '周杰伦,费玉清', '伍佰 & China Blue', '周杰伦、没有单独条目的人', '${artist}'].map(artist))
    expect(list.map(a => a.name)).toEqual(['周杰伦', '费玉清', '伍佰 & China Blue', '周杰伦、没有单独条目的人'])
  })

  it('按拼音分段', () => {
    const wall = viewArtists(['周深', 'Adele', '阿杜', '周杰伦'].map(artist), null)
    expect(wall.map(s => [s.letter, s.items.map(a => a.name)])).toEqual([['A', ['阿杜', 'Adele']], ['Z', ['周杰伦', '周深']]].map(([l, n]) => [l, expect.arrayContaining(n as string[])]))
  })

  it('合唱的歌算在每个人头上，也能单独列出来', () => {
    const songs = [song('1', '晴天', '周杰伦'), song('2', '千里之外', '周杰伦 • 费玉清')]
    expect(songsPerArtist(songs).get('周杰伦')?.count).toBe(2)
    expect(duetsOf('费玉清', songs, []).map(s => s.id)).toEqual(['2'])
    expect(duetsOf('周杰伦', songs, [songs[0]]).map(s => s.id)).toEqual(['2'])
  })
})

describe('合并专辑', () => {
  it('同一位主唱、同名的合成一张，歌数相加，代表是歌最多的那条', () => {
    const groups = mergeAlbums([
      album('a', '依然范特西', '周杰伦,费玉清', 1),
      album('b', '依然范特西', '周杰伦', 9),
      album('c', '依然范特西', '别人', 3),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({ songCount: 10, album: { id: 'b', artist: '周杰伦', songCount: 10 } })
  })

  it('从其中任何一条都能找到全部几条，歌拼回一张、按曲目号排', () => {
    const albums = [album('a', '依然范特西', '周杰伦,费玉清', 1), album('b', '依然范特西', '周杰伦', 9), album('c', '七里香', '周杰伦', 10)]
    expect(copiesOf(albums, 'a').map(a => a.id)).toEqual(['b', 'a'])
    expect(copiesOf(albums, 'c').map(a => a.id)).toEqual(['c'])
    expect(copiesOf(undefined, 'a')).toEqual([])
    const [one, two, three] = [1, 2, 3].map(n => song(`s${n}`, `第${n}首`, '周杰伦', { track: n }))
    expect(joinSongs([[one, three], [two, one]]).map(s => s.id)).toEqual(['s1', 's2', 's3'])
    // 多张碟的曲目号会重复，这时按来的顺序接着放，不打乱
    expect(joinSongs([[one, three], [song('x', '第二张碟', '周杰伦', { track: 1 })]]).map(s => s.id)).toEqual(['s1', 's3', 'x'])
  })

  it('没有歌手的各算各的', () => {
    expect(mergeAlbums([album('a', '精选', ''), album('b', '精选', '')])).toHaveLength(2)
  })

  it('按年份排时不分字母，新的在前', () => {
    const groups = mergeAlbums([album('a', '甲', 'X', 2, { year: 2001 }), album('b', '乙', 'Y', 2, { year: 2020 })])
    const wall = viewAlbums(groups, 'year', null)
    expect(wall).toHaveLength(1)
    expect(wall[0].letter).toBeUndefined()
    expect(wall[0].items.map(g => g.album.id)).toEqual(['b', 'a'])
  })
})
