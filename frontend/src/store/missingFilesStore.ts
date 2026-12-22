/**
 * 已知「文件不在音乐服务器上」的歌。
 *
 * 只由服务器的明确答复写入（见 services/songFiles.ts），用来让推荐、重听、续播
 * 不再把放不出来的歌端出来。记录会过期：文件可能被放回去、硬盘可能只是没挂上，
 * 过一天就重新问，真能放出声音时当场抹掉。
 */

import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Song } from '@/api/types'
import { STORAGE_KEYS } from '@/services/storageKeys'

const DAY_MS = 24 * 60 * 60 * 1000
/** 最多记这么多首，超出丢最早的 */
const MAX_ENTRIES = 2000

type SongRef = Pick<Song, 'id' | 'serverId'>

interface MissingFilesState {
  /** `${serverId}:${songId}` → 发现时间 */
  missing: Record<string, number>
  mark: (songs: readonly SongRef[], now?: number) => void
  forget: (song: SongRef) => void
}

export const fileKey = (song: SongRef): string => `${song.serverId ?? ''}:${song.id}`

export const useMissingFilesStore = create<MissingFilesState>()(
  persist(
    set => ({
      missing: {},
      mark: (songs, now = Date.now()) => {
        if (!songs.length) return
        set(state => {
          const merged = { ...state.missing }
          for (const song of songs) merged[fileKey(song)] = now
          const live = Object.entries(merged)
            .filter(([, at]) => now - at < DAY_MS)
            .sort((a, b) => b[1] - a[1])
            .slice(0, MAX_ENTRIES)
          return { missing: Object.fromEntries(live) }
        })
      },
      forget: song => set(state => {
        const key = fileKey(song)
        if (!(key in state.missing)) return state
        const { [key]: _gone, ...rest } = state.missing
        return { missing: rest }
      }),
    }),
    { name: STORAGE_KEYS.missingFiles, partialize: state => ({ missing: state.missing }) }
  )
)

/** 此刻仍有效的缺失名单 */
export function liveMissingKeys(
  missing: Record<string, number> = useMissingFilesStore.getState().missing,
  now = Date.now()
): Set<string> {
  return new Set(Object.keys(missing).filter(key => now - missing[key] < DAY_MS))
}

export function isFileMissing(song: SongRef, now = Date.now()): boolean {
  const at = useMissingFilesStore.getState().missing[fileKey(song)]
  return at !== undefined && now - at < DAY_MS
}
