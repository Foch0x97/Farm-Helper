export interface RewardToastItem {
  id?: string | number
  itemId?: string | number
  name?: string
  count?: string | number
}

function normalizeCount(value: unknown): string {
  if (typeof value === 'bigint')
    return value.toLocaleString('zh-CN')
  if (typeof value === 'number')
    return Number.isFinite(value) ? Math.trunc(value).toLocaleString('zh-CN') : ''
  const raw = String(value ?? '').trim()
  if (!raw)
    return ''
  if (/^\d+$/.test(raw)) {
    try {
      return BigInt(raw).toLocaleString('zh-CN')
    }
    catch {
      return raw
    }
  }
  return raw
}

function positiveCount(value: unknown): boolean {
  if (typeof value === 'number')
    return Number.isFinite(value) && value > 0
  const raw = String(value ?? '').trim()
  if (!raw)
    return false
  if (/^\d+$/.test(raw))
    return BigInt(raw) > 0n
  return true
}

export function formatRewardItems(items: ReadonlyArray<RewardToastItem> | null | undefined): string {
  if (!Array.isArray(items) || !items.length)
    return ''

  const merged: Array<{ key: string, label: string, numeric: bigint | null, rawCount: string }> = []
  const byKey = new Map<string, (typeof merged)[number]>()

  for (const item of items) {
    if (!item)
      continue
    const rawId = item.id ?? item.itemId
    const idText = rawId != null && String(rawId).trim() && String(rawId).trim() !== '0' ? String(rawId).trim() : ''
    const name = String(item.name || '').trim()
    const label = name || (idText ? `道具 #${idText}` : '')
    if (!label)
      continue
    const hasCount = item.count != null && String(item.count).trim() !== ''
    if (hasCount && !positiveCount(item.count))
      continue
    const key = idText ? `id:${idText}:${label}` : `name:${label}`
    const rawCount = hasCount ? String(item.count).trim() : ''
    const isInt = /^\d+$/.test(rawCount)
    const existing = byKey.get(key)
    if (existing && existing.numeric !== null && isInt) {
      existing.numeric += BigInt(rawCount)
      continue
    }
    const entry = {
      key,
      label,
      numeric: isInt ? BigInt(rawCount) : null,
      rawCount,
    }
    byKey.set(key, entry)
    merged.push(entry)
  }

  return merged
    .map((entry) => {
      if (entry.numeric !== null)
        return `${entry.label} ×${entry.numeric.toLocaleString('zh-CN')}`
      const formatted = normalizeCount(entry.rawCount)
      return formatted ? `${entry.label} ×${formatted}` : entry.label
    })
    .join('、')
}

export function formatPurchaseToast(
  items: ReadonlyArray<RewardToastItem> | null | undefined,
  options: { fallback?: string, cost?: ReadonlyArray<RewardToastItem> | RewardToastItem | null, suffix?: string } = {},
): string {
  const gained = formatRewardItems(items)
  const costList = Array.isArray(options.cost) ? options.cost : options.cost ? [options.cost] : []
  const costText = formatRewardItems(costList)
  const base = gained
    ? `购买成功：获得 ${gained}${costText ? `（消耗 ${costText}）` : ''}`
    : options.fallback || '购买成功'
  return options.suffix ? `${base}${options.suffix}` : base
}

export function formatClaimToast(
  items: ReadonlyArray<RewardToastItem> | null | undefined,
  options: { prefix?: string, fallback?: string, suffix?: string } = {},
): string {
  const gained = formatRewardItems(items)
  const prefix = options.prefix || '领取成功'
  const base = gained ? `${prefix}：获得 ${gained}` : options.fallback || prefix
  return options.suffix ? `${base}${options.suffix}` : base
}

export function formatExchangeToast(
  items: ReadonlyArray<RewardToastItem> | null | undefined,
  options: { fallback?: string, suffix?: string } = {},
): string {
  const gained = formatRewardItems(items)
  const base = gained ? `兑换成功：获得 ${gained}` : options.fallback || '兑换成功'
  return options.suffix ? `${base}${options.suffix}` : base
}
