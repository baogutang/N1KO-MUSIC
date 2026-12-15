import { describe, expect, it } from 'vitest'
import {
  canonicalNavidromeCoverArtId,
  canonicalNavidromeId,
  usesCanonicalNavidromeIds,
} from '@/api/navidromeIds'

/**
 * 旧 → 新的四组是在一台从 0.55 升到 0.65 的真实 Navidrome 上逐首用 getSong
 * 核对过的：旧 ID 报 70，新 ID 拿得到同一首歌。
 */
describe('canonicalNavidromeId', () => {
  it.each([
    ['RLoET2UCNdx91vhgoBlBnt', '72s8m22uwKiskaWaXJVPdq'],
    ['XUOXdRka07YpyT6qZE10wH', '5f8BkFwqI8U4jzycHc0Xs5'],
    ['RniswJYuzSqqVoY1hq9xFJ', '3MOb61Co4LT5L92OfjKYvn'],
    ['arIV9Q2qsVGPEKW5oChJmW', '3aYaH9a5fOs0q3y1h48DCh'],
  ])('超出 128 位的旧 ID %s 换成 md5 编码 %s', (old, next) => {
    expect(canonicalNavidromeId(old)).toBe(next)
  })

  it('对新 ID 恒等（所以可以对每个发出去的 ID 都换算）', () => {
    for (const id of ['72s8m22uwKiskaWaXJVPdq', '6b3FD9USy0R7qgRm6ZcUYQ', '7N42dgm5tFLK9N8MT7fHC7', '0000000000000000000001']) {
      expect(canonicalNavidromeId(id)).toBe(id)
      expect(canonicalNavidromeId(canonicalNavidromeId(id))).toBe(id)
    }
  })

  it('32 位十六进制与 UUID 按 16 字节编码', () => {
    expect(canonicalNavidromeId('ffffffffffffffffffffffffffffffff')).toBe('7N42dgm5tFLK9N8MT7fHC7')
    expect(canonicalNavidromeId('0123456789abcdef0123456789abcdef')).toBe('0296TIIbB3u904riPYGPJJ')
    expect(canonicalNavidromeId('550e8400-e29b-41d4-a716-446655440000')).toBe('2AuYQJcZeiIeCymkJ7tzTW')
  })

  it('认不出的形状原样返回', () => {
    for (const id of ['', '42', 'tr-123', 'abcdefghij', 'zzzzzzzzzzzzzzzzzzzzz!', 'g123456789abcdef0123456789abcdef']) {
      expect(canonicalNavidromeId(id)).toBe(id)
    }
  })
})

describe('canonicalNavidromeCoverArtId', () => {
  it('只换算条目 ID，前缀与缓存戳不动', () => {
    expect(canonicalNavidromeCoverArtId('mf-RLoET2UCNdx91vhgoBlBnt_6789abcd'))
      .toBe('mf-72s8m22uwKiskaWaXJVPdq_6789abcd')
    expect(canonicalNavidromeCoverArtId('mf-RLoET2UCNdx91vhgoBlBnt')).toBe('mf-72s8m22uwKiskaWaXJVPdq')
    expect(canonicalNavidromeCoverArtId('al-6b3FD9USy0R7qgRm6ZcUYQ_0')).toBe('al-6b3FD9USy0R7qgRm6ZcUYQ_0')
  })

  it('碟片封面换算冒号前的专辑 ID', () => {
    expect(canonicalNavidromeCoverArtId('dc-ffffffffffffffffffffffffffffffff:2'))
      .toBe('dc-7N42dgm5tFLK9N8MT7fHC7:2')
  })

  it('没有前缀的按普通 ID 换算；UUID 不会被当成封面前缀', () => {
    expect(canonicalNavidromeCoverArtId('RLoET2UCNdx91vhgoBlBnt')).toBe('72s8m22uwKiskaWaXJVPdq')
    expect(canonicalNavidromeCoverArtId('550e8400-e29b-41d4-a716-446655440000')).toBe('2AuYQJcZeiIeCymkJ7tzTW')
  })
})

describe('usesCanonicalNavidromeIds', () => {
  it('只有 Navidrome 0.64 及以后', () => {
    expect(usesCanonicalNavidromeIds('navidrome', '0.65.0 (b2debbb3)')).toBe(true)
    expect(usesCanonicalNavidromeIds('navidrome', '0.64.0')).toBe(true)
    expect(usesCanonicalNavidromeIds('Navidrome', '1.0.0')).toBe(true)
    expect(usesCanonicalNavidromeIds('navidrome', '0.63.2 (abc)')).toBe(false)
    expect(usesCanonicalNavidromeIds('navidrome', '0.55.1')).toBe(false)
    expect(usesCanonicalNavidromeIds('supysonic', '0.70.0')).toBe(false)
    expect(usesCanonicalNavidromeIds('navidrome', 'dev')).toBe(false)
    expect(usesCanonicalNavidromeIds(undefined, '0.65.0')).toBe(false)
    expect(usesCanonicalNavidromeIds('navidrome', undefined)).toBe(false)
  })
})
