/**
 * 外壳的导航高亮：三档导航共用一张表，哪一格亮由 isNavActive 决定。
 *
 * 只有五格，所以每一条从里面点进去的页面都要归到某一格——
 * 否则从专辑页点进去，底部标签栏一格都不亮，人不知道自己在哪。
 */
import { describe, expect, it } from 'vitest'
import { PRIMARY_NAV, isNavActive } from './navItems'

const active = (path: string) => PRIMARY_NAV.filter(item => isNavActive(item, path)).map(item => item.to)

describe('PRIMARY_NAV（三档共用的五格）', () => {
  it('五格，顺序固定', () => {
    expect(PRIMARY_NAV.map(i => i.to)).toEqual(['/', '/search', '/library', '/favorites', '/listening'])
  })

  it('首页：根路径，以及从首页点进去的推荐页', () => {
    expect(active('/')).toEqual(['/'])
    expect(active('/recommendations')).toEqual(['/'])
  })

  it('曲库的四个分段和从里面点进去的页面都落在「曲库」', () => {
    for (const path of [
      '/library', '/albums', '/albums/al-1', '/artists', '/artists/ar-1', '/playlists', '/playlists/pl-1',
      '/songs/sg-1', '/toplists/srv/list',
    ]) {
      expect(active(path), path).toEqual(['/library'])
    }
  })

  it('搜索、收藏、我的听歌各亮各的', () => {
    for (const path of ['/search', '/favorites', '/listening']) expect(active(path)).toEqual([path])
  })

  it('设置不点亮任何一格', () => {
    expect(active('/settings')).toEqual([])
  })

  it('前缀相同但不是子路径的不误亮', () => {
    for (const path of ['/albumsx', '/recommendationsx', '/searching']) expect(active(path), path).toEqual([])
  })
})
