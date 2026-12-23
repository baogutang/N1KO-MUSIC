/**
 * 歌词开头那一串「作词 / 作曲 / 编曲……」。
 *
 * 它们带着时间戳混在歌词里，前奏时会一行一行地被当成歌词唱过去，把真正的第一句挤到屏幕外面。
 * 这里只认开头连续的那一段：中间出现的「某某：」多半是对唱标记，不动。
 */

import type { LyricLine } from '@/api/types'

const ROLE = /^\s*((作?词|作?曲|编曲|制作|监制|出品|统筹|策划|吉他|木吉他|电吉他|贝斯|鼓|键盘|钢琴|弦乐|和声|和音|录音|混音|母带|人声|配唱|艺人|发行|企划|营销|音乐|封面|特别|原唱|翻唱|演唱|歌手)[^:：]{0,20}|(OP|SP|ISRC|Lyrics?|Composed|Written|Produced|Producers?|Arrang\w*|Mix\w*|Master\w*|Record\w*|Vocals?|Guitars?|Bass|Drums|Keyboards?|Engineer\w*)\b[^:：]{0,26})[:：]\s*(.*)$/i

/** 只在前面这么多行里找 */
const HEAD_LINES = 40

export interface LyricCredit {
  role: string
  name: string
}

export function splitCredits(lines: LyricLine[], title?: string): { credits: LyricCredit[]; lines: LyricLine[] } {
  const credits: LyricCredit[] = []
  let start = 0
  for (; start < Math.min(lines.length, HEAD_LINES); start++) {
    const text = lines[start].text.trim()
    const found = ROLE.exec(text)
    if (found) {
      const name = found[4].trim()
      if (name) credits.push({ role: found[1].trim(), name })
      continue
    }
    // 「歌名 - 歌手」那一行：标题区已经写着了
    if (start < 2 && title && text.startsWith(title) && /[-—–]/.test(text.slice(title.length))) continue
    if (!text) continue
    break
  }
  // 一句歌词都不剩（纯音乐只写了作曲）：原样显示，别弄成一片空白
  if (!credits.length || start >= lines.length) return { credits: [], lines }
  return { credits, lines: lines.slice(start) }
}
