export type MysteryShopBuyType = 'seed' | 'fertilizer' | 'golden_bug'

export const MYSTERY_SHOP_BUY_TYPE_OPTIONS: Array<{
  value: MysteryShopBuyType
  label: string
  description: string
}> = [
  { value: 'seed', label: '种子', description: '按星级或指定种子购买' },
  { value: 'fertilizer', label: '化肥', description: '普通与有机化肥，不含礼包' },
  { value: 'golden_bug', label: '黄金虫', description: '仅黄金虫道具' },
]

export const MYSTERY_SHOP_SEED_TIER_OPTIONS = [
  { value: 4, label: '4星天工' },
  { value: 3, label: '3星珍品' },
  { value: 2, label: '2星稀有' },
] as const

export const DEFAULT_MYSTERY_SHOP_BUY_TYPES: MysteryShopBuyType[] = MYSTERY_SHOP_BUY_TYPE_OPTIONS.map(option => option.value)
export const DEFAULT_MYSTERY_SHOP_SEED_TIERS: number[] = [2, 3, 4]

const MYSTERY_SHOP_SEED_TIER_LABELS: Record<number, string> = {
  2: '稀有',
  3: '珍品',
  4: '天工',
}

export function mysteryShopSeedTierLabel(tier: number) {
  return MYSTERY_SHOP_SEED_TIER_LABELS[Number(tier)] || ''
}

export function mysteryShopSeedTierBadge(tier: number) {
  const label = mysteryShopSeedTierLabel(tier)
  return label ? `${Number(tier)}星${label}` : '其他'
}

export function normalizeMysteryShopBuyTypes(value: unknown): MysteryShopBuyType[] {
  if (!Array.isArray(value))
    return []
  const selected = new Set(value.map(String))
  return MYSTERY_SHOP_BUY_TYPE_OPTIONS.map(option => option.value).filter(type => selected.has(type))
}

export function normalizeMysteryShopSeedTiers(value: unknown): number[] {
  if (!Array.isArray(value))
    return []
  const selected = new Set(value.map(Number))
  return MYSTERY_SHOP_SEED_TIER_OPTIONS.map(option => option.value).filter(tier => selected.has(tier)).sort((a, b) => a - b)
}

export function normalizeMysteryShopSeedIds(value: unknown): number[] {
  if (!Array.isArray(value))
    return []
  return Array.from(new Set(value.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))).sort((a, b) => a - b)
}

export function parseMysteryShopSeedIdsText(text: string): number[] {
  return normalizeMysteryShopSeedIds(
    String(text || '')
      .split(/[\s,，;；]+/)
      .map(part => Number(part.trim()))
      .filter(id => Number.isSafeInteger(id) && id > 0),
  )
}

export function mysteryShopSelectionSummary(automation: Record<string, any> | undefined): string {
  const buyTypes = MYSTERY_SHOP_BUY_TYPE_OPTIONS
    .filter(option => Array.isArray(automation?.mystery_shop_buy_types) && automation.mystery_shop_buy_types.includes(option.value))
    .map(option => option.label)
  const seedReqs: string[] = MYSTERY_SHOP_SEED_TIER_OPTIONS
    .filter(option => Array.isArray(automation?.mystery_shop_seed_tiers) && automation.mystery_shop_seed_tiers.map(Number).includes(option.value))
    .map(option => option.label)
  const seedIds = Array.isArray(automation?.mystery_shop_seed_ids) ? automation.mystery_shop_seed_ids : []
  if (seedIds.length > 0)
    seedReqs.push(`指定种子 ${seedIds.length} 种`)
  const currencies = [
    automation?.mystery_shop_allow_gold === true && '金币',
    automation?.mystery_shop_allow_coupon === true && '点券',
    automation?.mystery_shop_allow_gold_bean === true && '金豆豆',
    automation?.mystery_shop_allow_diamond === true && '钻石',
  ].filter(Boolean) as string[]
  if (!buyTypes.length || !currencies.length)
    return '请至少勾选一种商品类型与一种允许使用的货币。'
  const seedPart = buyTypes.includes('种子')
    ? `（种子：${seedReqs.length ? seedReqs.join(' / ') : '未选星级或指定种子'}）`
    : ''
  return `当前范围：${buyTypes.join('、')}${seedPart}；货币：${currencies.join('、')}。余额不足时自动推送提醒。`
}
