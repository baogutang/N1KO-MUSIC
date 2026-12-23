/** 曲库各页看的是哪个音源：?src= 指定的 > 主库 > 第一个能浏览的 */

import { useSearchParams } from 'react-router-dom'
import { useBrowseSource, useSourceCapabilities } from '@/hooks/useSourceQueries'
import { sourceParam } from '@/lib/sourceParam'
import { useServerStore } from '@/store/serverStore'

export function useLibrarySource() {
  const [params] = useSearchParams()
  const source = useBrowseSource(sourceParam(params))
  const caps = useSourceCapabilities()
  const activeServerId = useServerStore(s => s.activeServerId)
  const current = source.current?.serverId
  return {
    source,
    /**
     * 有没有能列出全部歌曲的音源（PROTOCOL §6 libraryBrowse，流媒体插件一般没有）。
     * 还没连上、能力未知时按有算，免得启动瞬间闪一下「没有可浏览的音源」。
     */
    canBrowse: current !== undefined || !caps[activeServerId ?? ''],
    /** 传给查询的来源：主库不传，那样才会套用用户选的音乐库范围 */
    serverId: current === activeServerId ? undefined : current,
  }
}
