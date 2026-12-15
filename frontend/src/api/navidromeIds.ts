/**
 * Navidrome 0.64 的 ID 统一编码（上游迁移 20260720015443_uniform_canonical_ids）。
 *
 * 0.64 起服务器里所有 ID 都是「128 位值的 22 位 base62（不足补 0）」。升级时数据库
 * 里不合这个形状的旧 ID 被就地改写，规则是确定的：
 * - 22 位 base62、值超过 128 位：新 ID = md5(旧 ID) 再编码成 22 位
 * - 32 位十六进制：按 16 字节编码成 22 位
 * - 36 位 UUID：去掉横线后同上
 * - 其余形状（含分享 ID）原样不动
 *
 * 服务器自己的收藏、歌单、播放队列都跟着迁了，但客户端盘上还存着旧 ID（队列、
 * 收听历史、推荐缓存……），拿去要歌只会得到 70「不存在」。规则是确定的，所以
 * 不用按歌名重新匹配，直接换算就行；而且它对新 ID 是恒等的，可以放心地对
 * 每一个发出去的 ID 都换算一遍。只有服务器真是 Navidrome ≥ 0.64 时才能这么做：
 * 老版本还认旧 ID，别家服务器（如 Supysonic 用 UUID）根本不是这套规则。
 */

import md5 from 'md5'
import type { Song } from '@/api/types'

/** Go big.Int 的 Text(62) 用的字母表：数字、小写、大写 */
const BASE62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
const MAX_128 = (1n << 128n) - 1n
const HEX32 = /^[0-9a-fA-F]{32}$/
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
/** 封面 ID：`al-<id>`、`mf-<id>_<hash>`、`dc-<专辑 id>:<碟号>` 之类，前缀是两个小写字母 */
const ARTWORK = /^([a-z]{2})-([^_]+)(_.*)?$/

function decodeBase62(s: string): bigint | null {
  let v = 0n
  for (const c of s) {
    const i = BASE62.indexOf(c)
    if (i < 0) return null
    v = v * 62n + BigInt(i)
  }
  return v
}

function encode128(hex: string): string {
  let v = BigInt(`0x${hex}`)
  let out = ''
  while (v > 0n) {
    out = BASE62[Number(v % 62n)] + out
    v /= 62n
  }
  return out.padStart(22, '0')
}

/** 旧 ID → 0.64 的新 ID；已经是新 ID 或认不出形状的原样返回 */
export function canonicalNavidromeId(id: string): string {
  switch (id.length) {
    case 22: {
      const v = decodeBase62(id)
      if (v === null || v <= MAX_128) return id
      return encode128(md5(id))
    }
    case 32:
      return HEX32.test(id) ? encode128(id) : id
    case 36:
      return UUID.test(id) ? encode128(id.replace(/-/g, '')) : id
    default:
      return id
  }
}

/** 封面 ID 只换算里面的条目 ID，前缀和 `_` 后面的缓存戳保持原样 */
export function canonicalNavidromeCoverArtId(coverArt: string): string {
  const m = ARTWORK.exec(coverArt)
  if (!m) return canonicalNavidromeId(coverArt)
  const [, kind, rest, suffix = ''] = m
  // 碟片封面是「专辑 id:碟号」
  const colon = rest.indexOf(':')
  const itemId = colon >= 0
    ? `${canonicalNavidromeId(rest.slice(0, colon))}${rest.slice(colon)}`
    : canonicalNavidromeId(rest)
  return `${kind}-${itemId}${suffix}`
}

/**
 * 服务器是不是已经换成新 ID 的 Navidrome。
 * `product` 是 Subsonic 响应里的 `type`，`version` 是 `serverVersion`（如「0.65.0 (b2debbb3)」）。
 */
export function usesCanonicalNavidromeIds(product?: string, version?: string): boolean {
  if (product?.toLowerCase() !== 'navidrome' || !version) return false
  const m = /^(\d+)\.(\d+)/.exec(version.trim())
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  return major > 0 || minor >= 64
}

/**
 * 盘上存着的一首歌（队列、收听历史……）换成新 ID：歌、封面、专辑、歌手的 ID 都过一遍。
 * 什么都没变时返回原对象，调用方据此判断要不要写回。
 */
export function canonicalNavidromeSong<T extends Song>(song: T): T {
  const id = canonicalNavidromeId(song.id)
  const coverArt = song.coverArt ? canonicalNavidromeCoverArtId(song.coverArt) : song.coverArt
  const albumId = song.albumId ? canonicalNavidromeId(song.albumId) : song.albumId
  const artistId = song.artistId ? canonicalNavidromeId(song.artistId) : song.artistId
  if (id === song.id && coverArt === song.coverArt && albumId === song.albumId && artistId === song.artistId) {
    return song
  }
  return { ...song, id, coverArt, albumId, artistId }
}
