/**
 * 汉字的拼音首字母与按拼音排序。
 *
 * 不带字典：系统自带的中文排序规则（ICU 的 pinyin）已经知道每个字读什么，
 * 拿每个字母段的第一个字当刻度去比，就能反推出首字母。
 * 多音字按最常见的读音算；姓氏里读音不同的那几个单列（单、曾、解……）。
 */

const collator = new Intl.Collator('zh-Hans-CN-u-co-pinyin', { sensitivity: 'base', numeric: true })

/** 各字母段在拼音排序里的第一个字，与 LETTERS 一一对应（汉语拼音没有 I、U、V 开头的音节） */
const EDGES = [...'阿八嚓哒妸发旮哈讥咔垃妈拏噢妑七呥仨他哇夕丫帀']
const LETTERS = 'ABCDEFGHJKLMNOPQRSTWXYZ'

/** 作姓氏时读音不同的字 */
const SURNAMES: Record<string, string> = {
  曾: 'Z', 单: 'S', 解: 'X', 仇: 'Q', 朴: 'P', 查: 'Z', 区: 'O', 盖: 'G', 冼: 'X', 乐: 'Y',
}

/** 归不进 A–Z 的（数字、假名、谚文、符号） */
export const OTHER_LETTER = '#'

const cache = new Map<string, string>()

/** 一个字符的首字母（大写）；不是字母也不是汉字就是空串 */
function letterOf(char: string): string {
  const known = cache.get(char)
  if (known !== undefined) return known
  let letter = ''
  if (/[a-z]/i.test(char)) letter = char.toUpperCase()
  else if (/[\u00c0-\u024f]/.test(char)) {
    const base = char.normalize('NFD')[0].toUpperCase()
    letter = /[A-Z]/.test(base) ? base : ''
  } else if (/[\u3400-\u9fff]/.test(char)) {
    for (let i = EDGES.length - 1; i >= 0; i--) {
      if (collator.compare(EDGES[i], char) <= 0) { letter = LETTERS[i]; break }
    }
  }
  cache.set(char, letter)
  return letter
}

/** 每个字的首字母连起来：「孙燕姿」→「SYZ」，西文原样保留字母 */
export function initialsOf(text: string): string {
  return [...text].map((char, i) => (i === 0 && SURNAMES[char]) || letterOf(char)).join('')
}

const HAN = /[\u3400-\u9fff]/

/**
 * 打的拼音首字母对不对得上：要从一个词的开头对起。
 * 「syz」对得上「孙燕姿」「林俊杰 • 孙燕姿」，对不上「阿桑 一直很安静」中间那三个字；
 * 没有汉字的名字不算，不然「so」会把所有英文名都捞出来。
 */
export function matchesInitials(text: string, letters: string): boolean {
  const chars = [...text]
  return chars.some((char, i) => {
    if (!HAN.test(char)) return false
    const before = chars[i - 1]
    if (before !== undefined && HAN.test(before)) return false
    return initialsOf(chars.slice(i).join('')).startsWith(letters)
  })
}

/** 开头的引号、括号、空格不参与归类 */
const LEADING_NOISE = /^[\p{P}\p{S}\p{Z}]+/u

/** 归到哪个字母下面。name 为真时按姓氏读音算（歌手名） */
export function indexLetter(text: string, name = false): string {
  const first = [...text.replace(LEADING_NOISE, '')][0]
  if (!first) return OTHER_LETTER
  return (name && SURNAMES[first]) || letterOf(first) || OTHER_LETTER
}

export interface Keyed<T> {
  item: T
  text: string
  letter: string
}

/** 按「字母 → 字母内拼音」排好，归不进字母的放最后；每项带着自己的字母 */
export function sortByLetter<T>(items: readonly T[], textOf: (item: T) => string, name = false): Keyed<T>[] {
  return items
    .map(item => {
      const text = textOf(item).replace(LEADING_NOISE, '')
      return { item, text, letter: indexLetter(text, name) }
    })
    .sort((a, b) => {
      if (a.letter !== b.letter) {
        if (a.letter === OTHER_LETTER) return 1
        if (b.letter === OTHER_LETTER) return -1
        return a.letter < b.letter ? -1 : 1
      }
      return collator.compare(a.text, b.text)
    })
}
