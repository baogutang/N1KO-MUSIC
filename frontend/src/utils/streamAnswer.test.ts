import { describe, expect, it } from 'vitest'
import { readStreamAnswer } from './streamAnswer'

const json = (code: number, message: string) => ({
  'subsonic-response': { status: 'failed', version: '1.16.1', error: { code, message } },
})
const GONE = 'Internal Server Error: open /music/a/b.flac: no such file or directory'

describe('服务器的回答是不是「文件没了」', () => {
  it('Navidrome 打不开文件：JSON 对象、JSON 字符串、XML 都认', () => {
    expect(readStreamAnswer(json(0, GONE))).toBe('missing')
    expect(readStreamAnswer(JSON.stringify(json(0, GONE)))).toBe('missing')
    expect(readStreamAnswer(
      `<?xml version="1.0"?>\n<subsonic-response xmlns="http://subsonic.org/restapi" status="failed" version="1.16.1"><error code="0" message="${GONE}"></error></subsonic-response>`
    )).toBe('missing')
  })

  it('条目不存在（70）也是没了', () => {
    expect(readStreamAnswer(json(70, 'data not found'))).toBe('missing')
  })

  it('凭据、权限、转码数超限：不知道文件在不在', () => {
    expect(readStreamAnswer(json(40, 'Wrong username or password'))).toBe('unknown')
    expect(readStreamAnswer(json(0, 'open /music/a.flac: permission denied'))).toBe('unknown')
  })

  it('反向代理回了一张网页：没问到', () => {
    expect(readStreamAnswer('<!doctype html><html><body>502</body></html>')).toBe('unknown')
  })

  it('音频字节：文件在', () => {
    expect(readStreamAnswer('fL')).toBe('present')
    expect(readStreamAnswer('ID')).toBe('present')
  })
})
