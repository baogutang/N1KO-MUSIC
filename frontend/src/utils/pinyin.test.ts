import { describe, expect, it } from 'vitest'
import { indexLetter, initialsOf, sortByLetter } from './pinyin'

describe('拼音首字母', () => {
  it('常见歌手名归到该去的字母', () => {
    const expected: Record<string, string> = {
      阿杜: 'A', 本兮: 'B', 陈奕迅: 'C', 邓紫棋: 'D', 鄧紫棋: 'D', 方大同: 'F', 郭顶: 'G', 韩红: 'H',
      金玟岐: 'J', 孔雀: 'K', 林俊杰: 'L', 毛不易: 'M', 那英: 'N', 潘玮柏: 'P', 齐秦: 'Q', 任贤齐: 'R',
      孙燕姿: 'S', 陶喆: 'T', 王菲: 'W', 薛之谦: 'X', 杨丞琳: 'Y', 周杰伦: 'Z', 周杰倫: 'Z',
    }
    for (const [name, letter] of Object.entries(expected)) expect(indexLetter(name, true), name).toBe(letter)
  })

  it('姓氏的读音和平常不一样', () => {
    expect(indexLetter('曾轶可', true)).toBe('Z')
    expect(indexLetter('单依纯', true)).toBe('S')
    expect(indexLetter('解忧邵帅', true)).toBe('X')
    // 歌名不按姓氏读
    expect(indexLetter('单车')).toBe('D')
    expect(indexLetter('曾经的你')).toBe('C')
  })

  it('开头的括号和书名号不算；数字、韩文归到最后', () => {
    expect(indexLetter('(G)I-DLE')).toBe('G')
    expect(indexLetter('《后来》')).toBe('H')
    expect(indexLetter('Élodie')).toBe('E')
    expect(indexLetter('5566')).toBe('#')
    expect(indexLetter('아이유')).toBe('#')
    expect(indexLetter('')).toBe('#')
  })

  it('首字母连起来', () => {
    expect(initialsOf('孙燕姿')).toBe('SYZ')
    expect(initialsOf('G.E.M.邓紫棋')).toBe('GEMDZQ')
  })

  it('排序：字母在前，归不进字母的放最后，同一个字母里中文按拼音、排在英文前面', () => {
    const sorted = sortByLetter(['张杰', '5566', 'Beyond', '本兮', '阿杜', '周深', '张学友'], s => s, true)
    expect(sorted.map(k => k.item)).toEqual(['阿杜', '本兮', 'Beyond', '张杰', '张学友', '周深', '5566'])
    expect(sorted.map(k => k.letter)).toEqual(['A', 'B', 'B', 'Z', 'Z', 'Z', '#'])
  })
})
