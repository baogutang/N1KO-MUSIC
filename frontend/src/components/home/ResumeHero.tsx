/**
 * 首页最上面：上次停下的那首歌，一按就接着放。
 *
 * 说的是哪首歌，按这个顺序找：
 *   1. 别的设备上刚听到一半的（服务器上存着队列和秒数，见 useQueueSync），这台没在放歌时用它；
 *   2. 这台设备上正在放、或者上次停下的那首（重新打开时进度条就停在那儿，见 services/resumePoint）；
 *   3. 都没有：第一次用，只给大标题和「随便听听」。
 */

import { memo } from 'react'
import type { ReactNode } from 'react'
import { Pause, Play, Shuffle } from '@phosphor-icons/react'
import type { Song } from '@/api/types'
import { Button } from '@/components/ui/button'
import { CoverImage } from '@/components/common/CoverImage'
import { useCoverUrl } from '@/hooks/useCoverUrl'
import { acceptRemoteOffer, offerIndex, playRemoteOfferAt, useRemoteOfferStore } from '@/hooks/useQueueSync'
import { useUpNext } from '@/hooks/useUpNext'
import { usePlayerStore } from '@/store/playerStore'
import { notePauseReason } from '@/lib/playbackTrail'
import { formatDuration } from '@/utils/formatters'
import { shuffleWholeLibrary } from '@/utils/playActions'
import { spaceCJK } from '@/utils/cjkTypography'
import { useT } from '@/i18n'

const NEXT_COUNT = 3

export function ResumeHero() {
  const { t } = useT()
  const offer = useRemoteOfferStore(s => s.offer)
  const localSong = usePlayerStore(s => s.currentSong)
  const isPlaying = usePlayerStore(s => s.isPlaying)
  /** 停在 0:00 的歌谈不上「接着」 */
  const started = usePlayerStore(s => s.currentTime >= 1)
  const togglePlay = usePlayerStore(s => s.togglePlay)
  const jumpToIndex = usePlayerStore(s => s.jumpToIndex)
  const setFullscreen = usePlayerStore(s => s.setFullscreen)
  const localNext = useUpNext(NEXT_COUNT)

  const elsewhere = offer && !isPlaying ? offer : null
  const at = elsewhere ? offerIndex(elsewhere) : 0
  const song = elsewhere ? elsewhere.songs[at] : localSong
  const next = elsewhere
    ? elsewhere.songs.slice(at + 1, at + 1 + NEXT_COUNT).map((s, i) => ({ index: at + 1 + i, song: s }))
    : localNext

  const shuffle = (
    <Button size="lg" variant="secondary" className="flex-1 regular:flex-none" onClick={() => void shuffleWholeLibrary()}>
      <Shuffle size={18} weight="bold" />
      {t('home.shuffleAll')}
    </Button>
  )

  if (!song) {
    return (
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-[-0.03em] text-ink regular:text-[44px]">
          {t('nav.home')}
        </h1>
        {shuffle}
      </header>
    )
  }

  return (
    <div className="[container-type:inline-size]">
      <section
        aria-label={t('home.resume')}
        className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-4 gap-y-5 regular:grid-cols-[minmax(0,240px)_minmax(0,1fr)] regular:gap-x-8 [@container(min-width:880px)]:grid-cols-[280px_minmax(0,1fr)_300px] [@container(min-width:880px)]:gap-x-10"
      >
        <HeroCover song={song} onOpen={elsewhere ? undefined : () => setFullscreen(true)} />

        <div className="min-w-0 self-center regular:self-end">
          <h1 className="line-clamp-3 text-balance break-words font-display text-[28px] font-bold leading-[1.08] tracking-[-0.03em] text-ink regular:text-[clamp(32px,4.6cqw,50px)]">
            {spaceCJK(song.title)}
          </h1>
          <p className="mt-1.5 truncate text-[15px] font-medium text-ink-2 regular:mt-2.5 regular:text-[17px]">
            {spaceCJK(song.artist) || t('artist.unknown')}
          </p>
          {elsewhere
            ? <Position seconds={elsewhere.positionMs / 1000} duration={song.duration} />
            : <LivePosition fallbackDuration={song.duration} />}
        </div>

        <div className="col-span-2 flex gap-3 regular:col-span-1 regular:col-start-2 regular:self-start">
          <Button
            size="lg"
            className="flex-1 regular:flex-none"
            onClick={() => {
              if (elsewhere) acceptRemoteOffer()
              else { notePauseReason('ui', 'home'); togglePlay() }
            }}
          >
            {isPlaying ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}
            {isPlaying ? t('player.pause') : elsewhere || started ? t('home.resume') : t('player.play')}
          </Button>
          {shuffle}
        </div>

        {next.length > 0 && (
          <div className="hidden self-center [@container(min-width:880px)]:col-start-3 [@container(min-width:880px)]:row-span-2 [@container(min-width:880px)]:row-start-1 [@container(min-width:880px)]:block">
            <h2 className="px-2 pb-1.5 font-display text-[17px] font-semibold tracking-[-0.01em] text-ink">{t('shell.upNext')}</h2>
            <ol>
              {next.map(item => (
                <NextRow
                  key={`${item.index}:${item.song.id}`}
                  song={item.song}
                  onPlay={() => (elsewhere ? playRemoteOfferAt(item.index) : jumpToIndex(item.index))}
                />
              ))}
            </ol>
          </div>
        )}
      </section>
    </div>
  )
}

function HeroCover({ song, onOpen }: { song: Song; onOpen?: () => void }) {
  const { t } = useT()
  const { primary, fallback } = useCoverUrl(song, { size: 600 })
  const cls = 'cover-frame block aspect-square w-full self-center shadow-cover regular:row-span-2'
  const cover: ReactNode = (
    <CoverImage
      primary={primary}
      fallback={fallback}
      alt=""
      eager
      className="h-full w-full"
      songId={song.id}
      songServerId={song.serverId}
      customCoverParams={{ type: 'song', title: song.title, artist: song.artist, album: song.album, path: song.path }}
    />
  )
  return onOpen
    ? <button type="button" onClick={onOpen} aria-label={t('tv.openPlayer')} className={`${cls} press-pop`}>{cover}</button>
    : <div className={cls}>{cover}</div>
}

/** 单独订阅 currentTime：播放中只有这一小块跟着走 */
const LivePosition = memo(function LivePosition({ fallbackDuration }: { fallbackDuration: number }) {
  const seconds = usePlayerStore(s => Math.floor(s.currentTime))
  const duration = usePlayerStore(s => s.duration)
  return <Position seconds={seconds} duration={duration || fallbackDuration} />
})

function Position({ seconds, duration }: { seconds: number; duration: number }) {
  const ratio = duration > 0 ? Math.min(1, seconds / duration) : 0
  return (
    <div className="mt-2.5 flex max-w-[380px] items-center gap-3 text-[13px] font-medium text-ink-3 regular:mt-5 regular:text-[14px]">
      <span className="num">{formatDuration(seconds)}</span>
      <span className="relative h-1 flex-1 overflow-hidden rounded-pill bg-ink/[0.14]" aria-hidden="true">
        <span className="absolute inset-0 origin-left bg-leaf" style={{ transform: `scaleX(${ratio})` }} />
      </span>
      <span className="num">{formatDuration(duration)}</span>
    </div>
  )
}

function NextRow({ song, onPlay }: { song: Song; onPlay: () => void }) {
  const { primary, fallback } = useCoverUrl(song, { size: 96 })
  return (
    <li>
      <button
        type="button"
        onClick={onPlay}
        className="press-pop flex min-h-[60px] w-full items-center gap-3 rounded-[12px] px-2 py-2 text-left [@media(hover:hover)]:hover:bg-ink/[0.06]"
      >
        <span className="cover-frame h-11 w-11 flex-none rounded-[9px]">
          <CoverImage primary={primary} fallback={fallback} alt="" className="h-full w-full" songId={song.id} songServerId={song.serverId} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold text-ink">{spaceCJK(song.title)}</span>
          <span className="mt-0.5 block truncate text-[13px] text-ink-3">{spaceCJK(song.artist)}</span>
        </span>
      </button>
    </li>
  )
}
