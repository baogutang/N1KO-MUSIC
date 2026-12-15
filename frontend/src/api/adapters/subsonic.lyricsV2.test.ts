/**
 * OpenSubsonic 歌词 v2（enhanced=true）：翻译层挂到原文行上，逐字时间从 cueLine 来。
 * Navidrome 0.65 把增强 LRC 的逐字标签解析进 cue、从 line.value 里删掉了，
 * 不读 cueLine 就没有逐字；不带 enhanced 它也不给翻译层。
 */
import { describe, expect, it } from 'vitest'
import { SubsonicAdapter } from '@/api/adapters/subsonic'

function makeAdapter(structured: unknown) {
  const calls: Array<{ url: string; params: Record<string, unknown> }> = []
  const adapter = new SubsonicAdapter({
    url: 'https://example.test', username: 'u', token: 't', salt: 's', serverId: 'srv-a',
  })
  ;(adapter as unknown as { client: unknown }).client = {
    get: async (url: string, config: { params: Record<string, unknown> }) => {
      calls.push({ url, params: config.params })
      return { status: 200, data: { 'subsonic-response': { status: 'ok', lyricsList: structured } } }
    },
  }
  return { adapter, calls }
}

describe('歌词 v2：翻译层', () => {
  it('请求带 enhanced=true，翻译按时间挂到对应的原文行', async () => {
    const { adapter, calls } = makeAdapter({
      structuredLyrics: [
        {
          kind: 'main', lang: 'eng', synced: true,
          line: [{ start: 1000, value: 'Hello' }, { start: 3000, value: 'World' }, { start: 5000, value: 'Bye' }],
        },
        {
          kind: 'translation', lang: 'zh-hans', synced: true,
          line: [{ start: 1000, value: '你好' }, { start: 3010, value: '世界' }],
        },
      ],
    })
    const lyrics = await adapter.getLyrics('s1')
    expect(calls[0].url).toBe('/getLyricsBySongId')
    expect(calls[0].params.enhanced).toBe(true)
    expect(lyrics?.lines).toEqual([
      { time: 1000, text: 'Hello', translation: '你好' },
      { time: 3000, text: 'World', translation: '世界' },
      { time: 5000, text: 'Bye' },
    ])
  })

  it('原文取 main（不是排在前面的翻译层）', async () => {
    const { adapter } = makeAdapter({
      structuredLyrics: [
        { kind: 'translation', lang: 'zh', synced: true, line: [{ start: 1000, value: '你好' }] },
        { kind: 'main', lang: 'eng', synced: true, line: [{ start: 1000, value: 'Hello' }] },
      ],
    })
    const lyrics = await adapter.getLyrics('s1')
    expect(lyrics?.lines).toEqual([{ time: 1000, text: 'Hello', translation: '你好' }])
  })

  it('读音层（pronunciation）不当翻译', async () => {
    const { adapter } = makeAdapter({
      structuredLyrics: [
        { kind: 'main', lang: 'jpn', synced: true, line: [{ start: 1000, value: '月' }] },
        { kind: 'pronunciation', lang: 'jpn-Latn', synced: true, line: [{ start: 1000, value: 'tsuki' }] },
      ],
    })
    const lyrics = await adapter.getLyrics('s1')
    expect(lyrics?.lines).toEqual([{ time: 1000, text: '月' }])
  })
})

describe('歌词 v2：cueLine 逐字', () => {
  it('按字节偏移切词，词间空格留在前一个词尾；offset 同样生效', async () => {
    const { adapter } = makeAdapter({
      structuredLyrics: [{
        kind: 'main', synced: true, offset: 100,
        line: [{ start: 10_000, value: 'He made it' }, { start: 12_000, value: '你好' }],
        cueLine: [
          {
            index: 0, start: 10_000, end: 11_000, value: 'He made it',
            cue: [
              { start: 10_000, end: 10_300, value: 'He', byteStart: 0, byteEnd: 1 },
              { start: 10_300, end: 10_700, value: 'made', byteStart: 3, byteEnd: 6 },
              { start: 10_700, end: 11_000, value: 'it', byteStart: 8, byteEnd: 9 },
            ],
          },
          {
            index: 1, start: 12_000, value: '你好',
            cue: [
              { start: 12_000, value: '你', byteStart: 0, byteEnd: 2 },
              { start: 12_400, value: '好', byteStart: 3, byteEnd: 5 },
            ],
          },
        ],
      }],
    })
    const lyrics = await adapter.getLyrics('s1')
    expect(lyrics?.lines[0]).toEqual({
      time: 9_900,
      text: 'He made it',
      words: [
        { time: 9_900, duration: 300, text: 'He ' },
        { time: 10_200, duration: 400, text: 'made ' },
        { time: 10_600, duration: 300, text: 'it' },
      ],
    })
    // 没给 end：前一个词到下一个词开始，最后一个词按「没有下一行」补 1 秒
    expect(lyrics?.lines[1].words).toEqual([
      { time: 11_900, duration: 400, text: '你' },
      { time: 12_300, duration: 1000, text: '好' },
    ])
  })

  it('偏移切在一个字中间：这一行不出逐字，文字照旧', async () => {
    const { adapter } = makeAdapter({
      structuredLyrics: [{
        kind: 'main', synced: true,
        line: [{ start: 1000, value: '你好' }],
        cueLine: [{
          index: 0, value: '你好',
          cue: [{ start: 1000, value: '你', byteStart: 0, byteEnd: 2 }, { start: 1400, value: '好', byteStart: 2, byteEnd: 5 }],
        }],
      }],
    })
    const lyrics = await adapter.getLyrics('s1')
    expect(lyrics?.lines).toEqual([{ time: 1000, text: '你好' }])
  })
})

describe('歌词 v2：多个演唱者', () => {
  it('第一条 cueLine 只盖住主唱那几个字：不逐字，整行文字不丢', async () => {
    const { adapter } = makeAdapter({
      structuredLyrics: [{
        kind: 'main', synced: true,
        line: [{ start: 1000, value: 'Hey (hey)' }],
        cueLine: [
          { index: 0, value: 'Hey', agentId: 'v1', cue: [{ start: 1000, value: 'Hey', byteStart: 0, byteEnd: 2 }] },
          { index: 0, value: '(hey)', agentId: 'bg', cue: [{ start: 1500, value: '(hey)', byteStart: 0, byteEnd: 4 }] },
        ],
      }],
    })
    const lyrics = await adapter.getLyrics('s1')
    expect(lyrics?.lines).toEqual([{ time: 1000, text: 'Hey (hey)' }])
  })
})
