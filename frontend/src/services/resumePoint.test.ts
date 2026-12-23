/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it } from 'vitest'
import { readResumePoint, resumeSecondsFor, saveResumePoint } from './resumePoint'
import { STORAGE_KEYS } from './storageKeys'

const song = { id: 's1', serverId: 'nas', duration: 240 }

beforeEach(() => localStorage.clear())

describe('上次停在哪里', () => {
  it('记下来，再打开还在同一秒', () => {
    saveResumePoint(song, 83.7, 1000)
    expect(readResumePoint()).toEqual({ songId: 's1', serverId: 'nas', seconds: 83, at: 1000 })
    expect(resumeSecondsFor(song)).toBe(83)
  })

  it('换了首歌、或者另一个音源里碰巧同一个 id：不算', () => {
    saveResumePoint(song, 83)
    expect(resumeSecondsFor({ ...song, id: 's2' })).toBe(0)
    expect(resumeSecondsFor({ ...song, serverId: 'other' })).toBe(0)
    expect(resumeSecondsFor(null)).toBe(0)
  })

  it('停在开头几秒、快放完了：从头放', () => {
    saveResumePoint(song, 3)
    expect(resumeSecondsFor(song)).toBe(0)
    saveResumePoint(song, 235)
    expect(resumeSecondsFor(song)).toBe(0)
  })

  it('存坏了：当作没记过，不抛错', () => {
    for (const bad of ['{', '"x"', '{"songId":"s1"}', '{"songId":"s1","serverId":"nas","seconds":"9","at":1}']) {
      localStorage.setItem(STORAGE_KEYS.resumePoint, bad)
      expect(readResumePoint(), bad).toBeNull()
    }
  })
})
