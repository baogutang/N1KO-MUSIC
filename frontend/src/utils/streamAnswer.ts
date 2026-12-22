/**
 * 服务器对「给我这首歌的头几个字节」的回答，是不是在说「文件没了」。
 *
 * 为什么要专门问一次：Navidrome 会把硬盘上已经不在的歌留在数据库里（播放队列、
 * 歌单、本地收听记录都还能点到它），真去取流时它回的是 HTTP 200 + 一段失败说明，
 * 而 `<audio>` 只会报「格式不支持」（code 4）。不拆开这段说明，用户看到的就是
 * 一句看不懂的报错，而真相是「这个文件不在了」。
 */

/** present：文件在；missing：服务器明确说文件 / 条目没了；unknown：没问清楚，别下结论 */
export type SongFileState = 'present' | 'missing' | 'unknown'

/** Navidrome（Go）在 Linux / macOS / Windows 上打不开文件时的原话 */
const NO_SUCH_FILE = /no such file or directory|cannot find the (file|path) specified/i

interface SubsonicFailure {
  code?: number
  message: string
}

/** 从 JSON（对象或字符串）或 XML 形式的 Subsonic 响应里取出失败说明；不是失败响应返回 null */
function readFailure(body: unknown): SubsonicFailure | null {
  let parsed = body
  if (typeof body === 'string') {
    const text = body.trimStart()
    if (text.startsWith('{')) {
      try {
        parsed = JSON.parse(text)
      } catch {
        return null
      }
    } else if (/^<(\?xml|subsonic-response)/.test(text)) {
      if (!/<subsonic-response[^>]*\bstatus="failed"/.test(text)) return null
      const error = /<error\b[^>]*>/.exec(text)?.[0] ?? ''
      const code = /\bcode="(\d+)"/.exec(error)?.[1]
      return {
        code: code === undefined ? undefined : Number(code),
        message: /\bmessage="([^"]*)"/.exec(error)?.[1] ?? '',
      }
    } else {
      return null
    }
  }
  const envelope = (parsed as { 'subsonic-response'?: {
    status?: string
    error?: { code?: number; message?: string }
  } } | null)?.['subsonic-response']
  if (!envelope || envelope.status !== 'failed') return null
  return { code: envelope.error?.code, message: envelope.error?.message ?? '' }
}

export function readStreamAnswer(body: unknown): SongFileState {
  const failure = readFailure(body)
  if (!failure) {
    // 一张网页（反向代理的登录页、错误页）：根本没问到音乐服务器
    return typeof body === 'string' && body.trimStart().startsWith('<') ? 'unknown' : 'present'
  }
  // 70 = 服务器上没有这个条目
  if (failure.code === 70 || NO_SUCH_FILE.test(failure.message)) return 'missing'
  // 凭据、转码数超限、没有权限……文件在不在不知道
  return 'unknown'
}
