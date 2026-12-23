/**
 * 沉浸样式的底色：封面颜色的延续。
 *
 * 封面上、中、下三段的平均色（services/artLight 的 bands）连成一条竖向渐变，色相跟着封面。
 * 明暗不照搬：照搬的话半明半暗的封面会铺出一片中灰，黑字白字压上去都只有 3:1，没唱到的歌词就看不清了。
 * 所以整张封面只归到两头之一——大多数压成深底配浅色字，通体都很浅的铺成浅底配深色字——
 * 三段之间保留相对的深浅，仍然看得出是从封面里长出来的。
 *
 * 这里只算数，不碰 DOM：StageField 拿去喂着色器，FullscreenPlayer 拿去定文字深浅和压色的颜色。
 */
import { oklchToRgb } from '@/lib/oklch'
import type { ArtBandTriple, ArtPalette, ArtSwatch } from '@/services/artLight'

export type StageInk = 'light' | 'dark'
export type ArtPlacement = 'side' | 'top'
type Rgb = [number, number, number]

export interface CoverField {
  /** 上 / 中 / 下三段底色，sRGB（已加伽马）0–1 */
  bases: [Rgb, Rgb, Rgb]
  /** 压在上面的文字用哪一种 */
  ink: StageInk
}

/** 三段都不暗、平均很亮，才算浅色封面：只有一截亮的，铺成浅底会把它最好看的暗部洗掉 */
const PALE_DARKEST = 0.62
const PALE_AVERAGE = 0.7
/** 浅底：够亮，但封顶，免得一整屏纯白刺眼 */
const PALE_L = [0.84, 0.88] as const
const PALE_C = 0.09
/** 深底：压暗到这条线以下，浅色字哪怕淡到六成多也有 4.5:1 */
const DEEP_L_MAX = 0.35
const DEEP_C = 0.1

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 两个 LCH 色按权重在 OKLab 里混合 */
function mix(a: ArtSwatch, b: ArtSwatch, wb: number): ArtSwatch {
  const wa = 1 - wb
  const ra = (a.h * Math.PI) / 180
  const rb = (b.h * Math.PI) / 180
  const x = a.c * Math.cos(ra) * wa + b.c * Math.cos(rb) * wb
  const y = a.c * Math.sin(ra) * wa + b.c * Math.sin(rb) * wb
  let h = (Math.atan2(y, x) * 180) / Math.PI
  if (h < 0) h += 360
  return { l: a.l * wa + b.l * wb, c: Math.hypot(x, y), h }
}

/**
 * @param placement side：横屏，封面贴左，右缘融进背景——右半边权重加倍；top：竖屏，封面顶满屏宽，左右一样重。
 * @returns 这张封面没有三段色（没取到像素、旧缓存）时返回 null：调用方退回原来的光场。
 */
export function coverField(palette: ArtPalette, placement: ArtPlacement): CoverField | null {
  const bands = palette.bands
  if (!bands) return null
  const rightWeight = placement === 'side' ? 2 / 3 : 1 / 2
  const swatches = ([0, 1, 2] as const).map(i =>
    mix((bands.left as ArtBandTriple)[i], (bands.right as ArtBandTriple)[i], rightWeight))
  const ls = swatches.map(sw => sw.l)
  // 三段一起按比例压下来，不各自封顶：都顶到同一条线上，就看不出封面哪头亮哪头暗了
  const deep = ls.map(l => l * 0.62 + 0.06)
  const press = Math.min(1, DEEP_L_MAX / Math.max(...deep))
  const pale = Math.min(...ls) > PALE_DARKEST && ls.reduce((sum, l) => sum + l, 0) / 3 > PALE_AVERAGE
  return {
    bases: swatches.map((sw, i) => (pale
      ? oklchToRgb(clamp(sw.l, ...PALE_L), Math.min(sw.c, PALE_C), sw.h)
      : oklchToRgb(deep[i] * press, Math.min(sw.c, DEEP_C), sw.h)
    )) as [Rgb, Rgb, Rgb],
    ink: pale ? 'dark' : 'light',
  }
}

export const rgbCss = (rgb: ArrayLike<number>) =>
  `rgb(${Array.from(rgb, v => Math.round(clamp(v, 0, 1) * 255)).join(' ')})`

/**
 * 三段颜色各自的位置：取在封面框的六分之一、二分之一、六分之五处（每一段的中心），
 * 最上面一截保持上段的颜色，封面底边往下保持下段的颜色。
 * @param artTop 封面框顶边在画面里的位置（0–1，自上而下）
 * @param artHeight 封面框的高（占画面高度的比例）
 */
export function bandStops(artTop: number, artHeight: number): [number, number, number] {
  const h = artHeight > 0.05 ? artHeight : 0.85
  const top = artHeight > 0.05 ? artTop : 0
  return [top + h / 6, top + h / 2, top + (h * 5) / 6]
}
