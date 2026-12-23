import { t as translate } from '@/i18n'

/** 「今天 / 昨天 / 12 天前 / 3 个月前 / 2 年前」 */
export function relativeDays(ts?: number): string | null {
  if (!ts) return null
  const days = Math.floor((Date.now() - ts) / 86_400_000)
  if (days <= 0) return translate('artist.today')
  if (days === 1) return translate('artist.yesterday')
  if (days < 30) return translate('artist.daysAgo', { count: days })
  if (days < 365) {
    const months = Math.floor(days / 30)
    // 英文里 1 个月要用单数说法，运行时不做复数规则，因此分两个 key
    return months === 1
      ? translate('artist.monthAgo')
      : translate('artist.monthsAgo', { count: months })
  }
  const years = Math.floor(days / 365)
  return years === 1
    ? translate('artist.yearAgo')
    : translate('artist.yearsAgo', { count: years })
}
