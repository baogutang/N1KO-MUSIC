/**
 * 这台设备上次停在哪里。
 *
 * 播放队列会随 playerStore 落盘，进度不会：以前重新打开 App，歌还在，进度条却回到 0:00，
 * 想接着听只能靠服务器上存的那一份（别的设备也往里写，插件音源和不支持的服务器则根本没有）。
 * 这里只记一条：歌、秒数、什么时候记的。
 */

import { STORAGE_KEYS } from '@/services/storageKeys'
import type { Song } from '@/api/types'

export interface ResumePoint {
  songId: string
  serverId: string
  seconds: number
  /** 记下这一条的时间：和服务器上那份比谁新 */
  at: number
}

/** 刚开头几秒，从头放就行 */
const MIN_SECONDS = 5
/** 快放完了，接着听只剩一个尾巴，从头放 */
const TAIL_SECONDS = 10

export function readResumePoint(): ResumePoint | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.resumePoint) ?? 'null')
    if (!raw || typeof raw !== 'object') return null
    const p = raw as Partial<ResumePoint>
    if (typeof p.songId !== 'string' || typeof p.serverId !== 'string') return null
    if (!Number.isFinite(p.seconds) || !Number.isFinite(p.at)) return null
    return p as ResumePoint
  } catch {
    return null
  }
}

export function saveResumePoint(song: Pick<Song, 'id' | 'serverId'>, seconds: number, now = Date.now()): void {
  try {
    localStorage.setItem(STORAGE_KEYS.resumePoint, JSON.stringify({
      songId: song.id,
      serverId: song.serverId ?? '',
      seconds: Math.max(0, Math.floor(seconds)),
      at: now,
    } satisfies ResumePoint))
  } catch {
    // 存满了：丢一次进度，不影响播放
  }
}

/** 这首歌上次停在第几秒；没记过、停在开头或快放完都算 0 */
export function resumeSecondsFor(song: Pick<Song, 'id' | 'serverId' | 'duration'> | null | undefined): number {
  if (!song) return 0
  const point = readResumePoint()
  if (!point || point.songId !== song.id || point.serverId !== (song.serverId ?? '')) return 0
  if (point.seconds < MIN_SECONDS) return 0
  if (song.duration > 0 && point.seconds > song.duration - TAIL_SECONDS) return 0
  return point.seconds
}
