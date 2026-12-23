import { describe, expect, it } from 'vitest'
import { splitCredits } from './lyricCredits'

const lines = (...texts: string[]) => texts.map((text, i) => ({ time: i * 1000, text }))

describe('歌词开头的制作名单', () => {
  it('收成一份名单，歌词从第一句开始', () => {
    const { credits, lines: sung } = splitCredits(
      lines('失恋无罪 - A-Lin (黄丽玲)', '词：林夕', '曲：刘勇志', '编曲：冯文甫', '你说我对你紧紧跟随', '你一句话就'),
      '失恋无罪'
    )
    expect(credits).toEqual([{ role: '词', name: '林夕' }, { role: '曲', name: '刘勇志' }, { role: '编曲', name: '冯文甫' }])
    expect(sung.map(l => l.text)).toEqual(['你说我对你紧紧跟随', '你一句话就'])
  })

  it('英文名单也认', () => {
    const { credits, lines: sung } = splitCredits(lines('Lyrics by：Audrey Mika', 'Composed by：Audrey Mika', 'Red Gatorade close my eyes'))
    expect(credits.map(c => c.role)).toEqual(['Lyrics by', 'Composed by'])
    expect(sung).toHaveLength(1)
  })

  it('对唱标记、以这些字开头的歌词不算', () => {
    const duet = lines('Miko：从来没想过', '不能再和你牵手')
    expect(splitCredits(duet).lines).toBe(duet)
    const plain = lines('鼓声响起的时候', 'Mixed feelings', '曲终人散')
    expect(splitCredits(plain).lines).toBe(plain)
  })

  it('只有名单、没有歌词：原样显示', () => {
    const only = lines('作曲 : 久石让')
    expect(splitCredits(only)).toEqual({ credits: [], lines: only })
  })
})
