/**
 * 曲库页的排序、筛选与合并，全是纯计算：输入是一次取全的歌 / 歌手 / 专辑列表。
 *
 * 服务器给的顺序对中文曲库没有用（中文歌手全挤在「#」下面），所以整份取回来在本地排。
 */

import type { Album, Artist, Song } from '@/api/types'
import { matchesInitials, sortByLetter } from '@/utils/pinyin'
import { artistKey, normalizeText } from '@/utils/songIdentity'
import { startOfLocalDay } from '@/services/listeningStats'

/** 「A,B」「A、B」「A • B」「A / B」「A _ B」：几个人合唱时标签里的写法。& 不拆：伍佰 & China Blue 是一个乐队 */
const PEOPLE_SEPARATOR = /\s*[,，、;；•/]\s*|\s_\s/

export function splitPeople(artist: string): string[] {
  return artist.split(PEOPLE_SEPARATOR).map(s => s.trim()).filter(Boolean)
}

export function mainArtist(artist: string): string {
  return splitPeople(artist)[0] ?? artist
}

/** 标签没写好的歌手名（空的、未替换的模板变量、unknown），一律当作没有 */
export function isUnknownArtist(name: string): boolean {
  return /^\s*$|^\$\{|^(unknown|\[unknown|未知)/i.test(name)
}

/* ---------- 筛选 ---------- */

export type Matcher = (...texts: Array<string | undefined>) => boolean

/** 打字找：名字里含有就算；只打了字母时，拼音首字母对得上也算（「syz」→ 孙燕姿） */
export function createMatcher(query: string): Matcher | null {
  const needle = normalizeText(query)
  if (!needle) return null
  const letters = /^[a-z]{2,}$/.test(needle) ? needle.toUpperCase() : null
  return (...texts) => texts.some(text => {
    if (!text) return false
    if (normalizeText(text).includes(needle)) return true
    return letters !== null && matchesInitials(text, letters)
  })
}

/* ---------- 歌 ---------- */

export type SongSort = 'artist' | 'title' | 'plays' | 'added'

export interface LetterStop {
  letter: string
  index: number
}

export interface SongView {
  songs: Song[]
  /** 每个字母的第一首在第几行 */
  stops: LetterStop[]
}

/** 把「最近加的在前」摆出来有没有意义：一天之内加了四成以上，多半是服务器重建过，日期不可信 */
export function addedDatesAreUsable(dates: ReadonlyArray<number | undefined>): boolean {
  const known = dates.filter((d): d is number => d !== undefined)
  if (known.length < dates.length * 0.5 || !known.length) return false
  const perDay = new Map<number, number>()
  let most = 0
  for (const date of known) {
    const day = startOfLocalDay(date)
    const count = (perDay.get(day) ?? 0) + 1
    perDay.set(day, count)
    most = Math.max(most, count)
  }
  return most < known.length * 0.4
}

export function viewSongs(
  songs: readonly Song[],
  sort: SongSort,
  match: Matcher | null,
  playsOf: (song: Song) => number
): SongView {
  const picked = match ? songs.filter(s => match(s.title, s.artist, s.album)) : songs
  if (sort === 'plays') {
    return { songs: [...picked].sort((a, b) => playsOf(b) - playsOf(a)), stops: [] }
  }
  if (sort === 'added') {
    return { songs: [...picked].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)), stops: [] }
  }
  const byTitle = sortByLetter(picked, s => s.title)
  const sorted = sort === 'title'
    ? byTitle
    // 先按歌名排过一遍，歌手相同的自然按歌名排（sort 是稳定的）
    : sortByLetter(byTitle.map(k => k.item), s => (isUnknownArtist(s.artist) ? '' : s.artist), true)
  const stops: LetterStop[] = []
  sorted.forEach(({ letter }, index) => {
    if (stops.at(-1)?.letter !== letter) stops.push({ letter, index })
  })
  return { songs: sorted.map(k => k.item), stops }
}

/* ---------- 歌手 / 专辑：按字母分段的墙 ---------- */

export interface WallSection<T> {
  id: string
  /** 段头的字母；不按字母排时没有 */
  letter?: string
  items: T[]
}

function toSections<T>(keyed: Array<{ item: T; letter: string }>): WallSection<T>[] {
  const sections: WallSection<T>[] = []
  for (const { item, letter } of keyed) {
    const last = sections.at(-1)
    if (last?.letter === letter) last.items.push(item)
    else sections.push({ id: letter, letter, items: [item] })
  }
  return sections
}

/**
 * 曲库里真正的「歌手」。
 *
 * 合唱的歌会让服务器多出一位叫「A,B」的歌手：A 和 B 各自都在列表里时，
 * 这种条目不单独占一格（那些歌在两个人各自的页面里都找得到）。
 */
export function realArtists(artists: readonly Artist[]): Artist[] {
  const alone = new Set(artists.filter(a => splitPeople(a.name).length === 1).map(a => artistKey(a.name)))
  return artists.filter(artist => {
    if (isUnknownArtist(artist.name)) return false
    const people = splitPeople(artist.name)
    return people.length < 2 || !people.every(p => alone.has(artistKey(p)))
  })
}

export function viewArtists(artists: readonly Artist[], match: Matcher | null): WallSection<Artist>[] {
  const picked = match ? artists.filter(a => match(a.name)) : artists
  return toSections(sortByLetter(picked, a => a.name, true))
}

/** 每位歌手有几首歌（合唱的歌算在每个人头上），顺带记一首歌当没有照片时的封面 */
export function songsPerArtist(songs: readonly Song[]): Map<string, { count: number; song: Song }> {
  const map = new Map<string, { count: number; song: Song }>()
  for (const song of songs) {
    for (const key of new Set(splitPeople(song.artist).map(artistKey))) {
      const entry = map.get(key)
      if (entry) entry.count++
      else map.set(key, { count: 1, song })
    }
  }
  return map
}

export type AlbumSort = 'name' | 'artist' | 'year' | 'added'

/** 一张唱片：服务器上可能拆成了好几条 */
export interface AlbumGroup {
  key: string
  /** 代表这张唱片的那一条：歌最多的 */
  album: Album
  songCount: number
}

/** 两条专辑是不是同一张：主唱相同、名字相同。没有名字或没有歌手的认不出来，各算各的 */
function albumKey(album: Album): string {
  const name = normalizeText(album.name)
  return name && !isUnknownArtist(album.artist)
    ? `${artistKey(mainArtist(album.artist))}|${name}`
    : `id:${album.id}`
}

const byFullness = (a: Album, b: Album) => (b.songCount ?? 0) - (a.songCount ?? 0)

/**
 * 同一位主唱、同名的专辑合成一张。
 *
 * 合唱歌的「专辑歌手」标签各写各的，服务器会把一张唱片拆成几条，每条只有几首歌。
 */
export function mergeAlbums(albums: readonly Album[]): AlbumGroup[] {
  const groups = new Map<string, Album[]>()
  for (const album of albums) {
    const key = albumKey(album)
    const group = groups.get(key)
    if (group) group.push(album)
    else groups.set(key, [album])
  }
  return [...groups].map(([key, copies]) => {
    const [album] = [...copies].sort(byFullness)
    const songCount = copies.reduce((sum, a) => sum + (a.songCount ?? 0), 0)
    return {
      key,
      album: copies.length > 1 ? { ...album, artist: mainArtist(album.artist), songCount } : album,
      songCount,
    }
  })
}

/** 这张专辑在服务器上的全部几条，歌最多的在前；没拆过就只有它自己 */
export function copiesOf(albums: readonly Album[] | undefined, id: string): Album[] {
  const album = albums?.find(a => a.id === id)
  if (!album || !albums) return []
  const key = albumKey(album)
  return albums.filter(a => albumKey(a) === key).sort(byFullness)
}

export function viewAlbums(
  groups: readonly AlbumGroup[],
  sort: AlbumSort,
  match: Matcher | null
): WallSection<AlbumGroup>[] {
  const picked = match ? groups.filter(g => match(g.album.name, g.album.artist)) : [...groups]
  if (sort === 'name') return toSections(sortByLetter(picked, g => g.album.name))
  if (sort === 'artist') {
    const byName = sortByLetter(picked, g => g.album.name).map(k => k.item)
    return toSections(sortByLetter(byName, g => (isUnknownArtist(g.album.artist) ? '' : g.album.artist), true))
  }
  const value = (g: AlbumGroup) => (sort === 'year' ? g.album.year : g.album.addedAt) ?? 0
  const items = [...picked].sort((a, b) => value(b) - value(a))
  return items.length ? [{ id: 'all', items }] : []
}

/** 和别人一起唱、所以不在这位歌手名下的歌 */
export function duetsOf(name: string, songs: readonly Song[], alreadyShown: readonly Song[]): Song[] {
  const key = artistKey(name)
  const shown = new Set(alreadyShown.map(s => s.id))
  return songs.filter(song => {
    if (shown.has(song.id)) return false
    const people = splitPeople(song.artist)
    return people.length > 1 && people.some(p => artistKey(p) === key)
  })
}

/** 一张唱片被拆成几条时，把几条的歌拼回一张：曲目号不重复就按曲目号排，重复（多张碟）就接在后面 */
export function joinSongs(lists: readonly Song[][]): Song[] {
  const seen = new Set<string>()
  const songs = lists.flat().filter(s => !seen.has(s.id) && seen.add(s.id))
  const tracks = songs.map(s => s.track)
  const sortable = tracks.every(Boolean) && new Set(tracks).size === tracks.length
  return sortable && lists.length > 1 ? songs.sort((a, b) => a.track! - b.track!) : songs
}
