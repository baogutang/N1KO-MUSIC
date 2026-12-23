/**
 * 外壳的导航表：侧栏（宽）、侧边导航条（中）、底部标签栏（窄）共用这一份，三档都是同样五格。
 *
 * 专辑、歌手、歌单是「曲库」里的四个分段，不再各占一格；推荐并进首页；
 * 最近播放、统计、本期合成「我的听歌」。放不下的只剩设置、车载这类动作，在工具栏的「更多」里。
 */
import type { Icon } from '@phosphor-icons/react'
import { House, Books, MagnifyingGlass, Heart, ChartBar } from '@phosphor-icons/react'

export interface NavItem {
  to: string
  labelKey: string
  icon: Icon
  /** 当前路径属于这个入口吗；缺省按前缀匹配 */
  match?: (pathname: string) => boolean
}

/** 曲库下的所有路由：四个分段，加上从里面点进去的单曲与榜单 */
const LIBRARY_PATHS = /^\/(library|albums|artists|playlists|songs|toplists)(\/|$)/

/** 首页点「看全部」进去的推荐页，仍然算在首页里 */
const HOME_PATHS = /^\/(recommendations(\/|$)|$)/

export const PRIMARY_NAV: NavItem[] = [
  { to: '/', labelKey: 'nav.home', icon: House, match: p => HOME_PATHS.test(p) },
  { to: '/search', labelKey: 'nav.search', icon: MagnifyingGlass },
  { to: '/library', labelKey: 'nav.library', icon: Books, match: p => LIBRARY_PATHS.test(p) },
  { to: '/favorites', labelKey: 'nav.favorites', icon: Heart },
  { to: '/listening', labelKey: 'nav.listening', icon: ChartBar },
]

export function isNavActive(item: NavItem, pathname: string): boolean {
  if (item.match) return item.match(pathname)
  return pathname === item.to || pathname.startsWith(item.to + '/')
}
