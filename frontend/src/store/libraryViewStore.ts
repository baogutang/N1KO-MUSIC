/** 曲库页选的排法：下次打开还是上次那样。没选过的是 null，由页面按曲库的实际情况给默认值 */

import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createPersistStorage } from '@/store/persistStorage'
import { STORAGE_KEYS } from '@/services/storageKeys'
import type { AlbumSort, SongSort } from '@/services/libraryIndex'

interface LibraryViewState {
  songSort: SongSort | null
  albumSort: AlbumSort | null
  /** 只有一首歌的专辑要不要摆出来 */
  showSingles: boolean | null
  setView: (patch: Partial<Pick<LibraryViewState, 'songSort' | 'albumSort' | 'showSingles'>>) => void
}

export const useLibraryViewStore = create<LibraryViewState>()(
  persist(
    set => ({
      songSort: null,
      albumSort: null,
      showSingles: null,
      setView: patch => set(patch),
    }),
    {
      name: STORAGE_KEYS.libraryView,
      storage: createPersistStorage({ debounceMs: 0 }),
      partialize: ({ songSort, albumSort, showSingles }) => ({ songSort, albumSort, showSingles }) as LibraryViewState,
    }
  )
)
