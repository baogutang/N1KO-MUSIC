import { describe, expect, it, vi } from 'vitest'
import { loadAllPages, WHOLE_LIBRARY_CAP } from './useWholeLibrary'

const rows = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => ({ id: `s${from + i}` }))

describe('一次取全：loadAllPages', () => {
  it('报了总数：取够就停，不多问一页', async () => {
    const page = vi.fn(async (offset: number) => ({ items: rows(offset, Math.min(offset + 500, 1000)), total: 1000, offset, size: 500 }))
    expect(await loadAllPages(page)).toHaveLength(1000)
    expect(page).toHaveBeenCalledTimes(2)
  })

  it('没报总数：取到比第一页短的那页为止，边取边报数', async () => {
    const seen: number[] = []
    const all = await loadAllPages(
      async offset => ({ items: rows(offset, Math.min(offset + 500, 1200)), offset, size: 500 }),
      n => seen.push(n)
    )
    expect(all).toHaveLength(1200)
    expect(seen).toEqual([500, 1000, 1200])
  })

  it('服务器每页给得比要的少：照样取全', async () => {
    const all = await loadAllPages(async offset => ({ items: rows(offset, Math.min(offset + 100, 250)), offset, size: 500 }))
    expect(all).toHaveLength(250)
  })

  it('服务器不认 offset、每次都给同一页：不重复、不死循环', async () => {
    const page = vi.fn(async (offset: number) => ({ items: rows(0, 500), offset, size: 500 }))
    expect(await loadAllPages(page)).toHaveLength(500)
    expect(page).toHaveBeenCalledTimes(2)
  })

  it('永远有下一页：到上限为止', async () => {
    const all = await loadAllPages(async offset => ({ items: rows(offset, offset + 500), offset, size: 500 }))
    expect(all).toHaveLength(WHOLE_LIBRARY_CAP)
  })
})
