export type EntitlementTone = 'normal' | 'warning' | 'danger'

export interface UserEntitlementInput {
  expiresAt?: number | null
  accountLimit?: number | null
  accountCount?: number
}

export interface UserEntitlementSummary {
  expiryLabel: string
  expirySubtext: string
  expiryFullText: string
  expiryTone: EntitlementTone
  quotaKnown: boolean
  quotaUsed: number
  quotaLimit: number
  quotaRemaining: number
  quotaText: string
  quotaSubtext: string
  quotaTone: EntitlementTone
  overallTone: EntitlementTone
  ariaLabel: string
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const WARNING_WINDOW_MS = 7 * DAY_MS

const shortDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const fullDateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

export function formatShortDate(timestamp: number): string {
  return shortDateFormatter.format(new Date(timestamp))
}

export function formatFullDateTime(timestamp: number): string {
  return fullDateTimeFormatter.format(new Date(timestamp))
}

export function formatUserEntitlement(
  input: UserEntitlementInput,
  nowMs = Date.now(),
): UserEntitlementSummary {
  const expiresAt = typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt)
    ? input.expiresAt
    : null

  let expiryLabel = '长期有效'
  let expirySubtext = '无需续期'
  let expiryFullText = '长期有效'
  let expiryTone: EntitlementTone = 'normal'

  if (expiresAt !== null) {
    const remainingMs = expiresAt - nowMs
    const shortDate = formatShortDate(expiresAt)
    const fullDate = formatFullDateTime(expiresAt)
    expiryFullText = `${fullDate} 到期`

    if (remainingMs <= 0) {
      expiryLabel = '已到期'
      expirySubtext = `${shortDate} 已过期`
      expiryTone = 'danger'
    }
    else if (remainingMs < DAY_MS) {
      const hours = Math.max(1, Math.ceil(remainingMs / HOUR_MS))
      expiryLabel = remainingMs < HOUR_MS ? '不足 1 小时' : `剩 ${hours} 小时`
      expirySubtext = `${shortDate} 到期`
      expiryTone = 'danger'
    }
    else {
      const days = Math.ceil(remainingMs / DAY_MS)
      expiryLabel = `剩 ${days} 天`
      expirySubtext = `${shortDate} 到期`
      expiryTone = remainingMs <= WARNING_WINDOW_MS ? 'warning' : 'normal'
    }
  }

  const rawLimit = input.accountLimit
  const quotaKnown = typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit >= 0
  const quotaLimit = quotaKnown ? Math.floor(rawLimit) : 0
  const quotaUsed = Math.max(0, Math.floor(Number(input.accountCount) || 0))
  const quotaRemaining = quotaKnown ? Math.max(0, quotaLimit - quotaUsed) : 0
  const quotaText = quotaKnown ? `${quotaUsed} / ${quotaLimit}` : '-'
  const quotaSubtext = !quotaKnown
    ? '读取中…'
    : quotaRemaining > 0
      ? `还可加 ${quotaRemaining} 个`
      : '已达上限'
  const quotaTone: EntitlementTone = quotaKnown && quotaUsed >= quotaLimit ? 'warning' : 'normal'

  const overallTone: EntitlementTone = expiryTone === 'danger'
    ? 'danger'
    : (expiryTone === 'warning' || quotaTone === 'warning')
        ? 'warning'
        : 'normal'

  const quotaAria = quotaKnown ? `账号额度已用 ${quotaUsed} / ${quotaLimit}，${quotaSubtext}` : '账号额度读取中'
  const ariaLabel = `有效期${expiryLabel}（${expiryFullText}），${quotaAria}，点击兑换卡密`

  return {
    expiryLabel,
    expirySubtext,
    expiryFullText,
    expiryTone,
    quotaKnown,
    quotaUsed,
    quotaLimit,
    quotaRemaining,
    quotaText,
    quotaSubtext,
    quotaTone,
    overallTone,
    ariaLabel,
  }
}
