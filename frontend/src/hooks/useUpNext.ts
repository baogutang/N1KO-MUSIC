import { useMemo } from 'react'
import { usePlayerStore } from '@/store/playerStore'
import type { Song } from '@/api/types'

/** 按实际播放顺序往后数 count 首（开着随机就按随机序，与队列抽屉同一套判定） */
export function useUpNext(count: number): Array<{ index: number; song: Song }> {
  const queue = usePlayerStore(s => s.queue)
  const queueIndex = usePlayerStore(s => s.queueIndex)
  const shuffle = usePlayerStore(s => s.shuffle)
  const shuffledIndexes = usePlayerStore(s => s.shuffledIndexes)

  return useMemo(() => {
    const identity = queue.map((_, i) => i)
    const order = shuffle && shuffledIndexes.length === queue.length && new Set(shuffledIndexes).size === queue.length
      ? shuffledIndexes
      : identity
    const pos = order.indexOf(queueIndex)
    return order.slice(pos + 1, pos + 1 + count).map(i => ({ index: i, song: queue[i] }))
  }, [queue, queueIndex, shuffle, shuffledIndexes, count])
}
