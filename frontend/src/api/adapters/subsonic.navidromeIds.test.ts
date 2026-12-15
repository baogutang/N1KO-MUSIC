/**
 * Navidrome 0.64 把旧 ID 改写成了新编码，客户端盘上的旧 ID 拿去取流只会得到 70。
 * 适配器认出服务器是新 ID 的 Navidrome 后，发出去的每个条目 ID 都要换算；
 * 认不出、或者是老版本 / 别家服务器时一个字都不能动。
 */
import { describe, expect, it, vi } from 'vitest'
import { SubsonicAdapter, type SubsonicServerInfo } from '@/api/adapters/subsonic'

const OLD = 'RLoET2UCNdx91vhgoBlBnt'
const NEW = '72s8m22uwKiskaWaXJVPdq'

function makeAdapter(opts: {
  serverProduct?: string
  serverVersion?: string
  respondWith?: Record<string, unknown>
  onServerInfo?: (info: SubsonicServerInfo) => void
} = {}) {
  const calls: Array<{ method: string; url: string; params: Record<string, unknown> }> = []
  const adapter = new SubsonicAdapter({
    url: 'https://example.test',
    username: 'u',
    token: 't',
    salt: 's',
    serverId: 'srv-a',
    serverProduct: opts.serverProduct,
    serverVersion: opts.serverVersion,
    onServerInfo: opts.onServerInfo,
  })
  const reply = (url: string, config: { params: Record<string, unknown> }, method: string) => {
    calls.push({ method, url, params: config.params })
    return { status: 200, data: { 'subsonic-response': { status: 'ok', ...(opts.respondWith ?? {}) } } }
  }
  ;(adapter as unknown as { client: unknown }).client = {
    get: async (url: string, config: { params: Record<string, unknown> }) => reply(url, config, 'get'),
    post: async (url: string, _body: unknown, config: { params: Record<string, unknown> }) => reply(url, config, 'post'),
  }
  return { adapter, calls }
}

const idOf = (url: string) => new URL(url).searchParams.get('id')

describe('新 ID 的 Navidrome：发出去的旧 ID 一律换算', () => {
  const navidrome065 = { serverProduct: 'navidrome', serverVersion: '0.65.0 (b2debbb3)' }

  it('取流、封面地址里的旧 ID 换成新的', () => {
    const { adapter } = makeAdapter(navidrome065)
    expect(idOf(adapter.getStreamUrl(OLD, 0))).toBe(NEW)
    expect(idOf(adapter.getCoverUrl(`mf-${OLD}_67a1b2c3`))).toBe(`mf-${NEW}_67a1b2c3`)
    expect(idOf(adapter.getCoverUrl(OLD))).toBe(NEW)
  })

  it('新 ID 原样发出', () => {
    const { adapter } = makeAdapter(navidrome065)
    expect(idOf(adapter.getStreamUrl(NEW, 0))).toBe(NEW)
    expect(idOf(adapter.getCoverUrl('al-6b3FD9USy0R7qgRm6ZcUYQ_0'))).toBe('al-6b3FD9USy0R7qgRm6ZcUYQ_0')
  })

  it('请求参数里的条目 ID（含多值）都换算，别的参数不动', async () => {
    const { adapter, calls } = makeAdapter(navidrome065)
    await adapter.getSong(OLD)
    await adapter.scrobble(OLD)
    await adapter.savePlayQueue([OLD, NEW], OLD, 1000)
    await adapter.addSongsToPlaylist('pl1', [OLD])
    expect(calls[0].params.id).toBe(NEW)
    expect(calls[1].params.id).toBe(NEW)
    expect(calls[2].params.id).toEqual([NEW, NEW])
    expect(calls[2].params.current).toBe(NEW)
    expect(calls[2].params.position).toBe(1000)
    expect(calls[3].params.songIdToAdd).toEqual([NEW])
    expect(calls[3].params.playlistId).toBe('pl1')
  })
})

describe('老版本、别家服务器、还没认出来：不换算', () => {
  it.each([
    [{ serverProduct: 'navidrome', serverVersion: '0.55.1 (abc)' }],
    [{ serverProduct: 'supysonic', serverVersion: '0.70.0' }],
    [{}],
  ])('%o', async (info) => {
    const { adapter, calls } = makeAdapter(info)
    expect(idOf(adapter.getStreamUrl(OLD, 0))).toBe(OLD)
    expect(idOf(adapter.getCoverUrl(`mf-${OLD}_1`))).toBe(`mf-${OLD}_1`)
    await adapter.getSong(OLD)
    expect(calls[0].params.id).toBe(OLD)
  })
})

describe('从响应里认出服务器', () => {
  it('第一个响应带 type / serverVersion：记下来、通知一次，之后的 ID 开始换算', async () => {
    const onServerInfo = vi.fn()
    const { adapter } = makeAdapter({
      respondWith: { type: 'navidrome', serverVersion: '0.65.0 (b2debbb3)' },
      onServerInfo,
    })
    expect(idOf(adapter.getStreamUrl(OLD, 0))).toBe(OLD)
    await adapter.ping()
    await adapter.ping()
    expect(onServerInfo).toHaveBeenCalledTimes(1)
    expect(onServerInfo).toHaveBeenCalledWith({ product: 'navidrome', version: '0.65.0 (b2debbb3)' })
    expect(adapter.getServerInfo()).toEqual({ product: 'navidrome', version: '0.65.0 (b2debbb3)' })
    expect(idOf(adapter.getStreamUrl(OLD, 0))).toBe(NEW)
  })

  it('存着的是新版、服务器回滚到老版：响应一来就停止换算', async () => {
    const { adapter } = makeAdapter({
      serverProduct: 'navidrome',
      serverVersion: '0.65.0',
      respondWith: { type: 'navidrome', serverVersion: '0.55.1' },
    })
    expect(idOf(adapter.getStreamUrl(OLD, 0))).toBe(NEW)
    await adapter.ping()
    expect(idOf(adapter.getStreamUrl(OLD, 0))).toBe(OLD)
  })

  it('响应里没有 type / serverVersion（老 Subsonic）：不通知', async () => {
    const onServerInfo = vi.fn()
    const { adapter } = makeAdapter({ onServerInfo })
    await adapter.ping()
    expect(onServerInfo).not.toHaveBeenCalled()
    expect(adapter.getServerInfo()).toBeUndefined()
  })
})
