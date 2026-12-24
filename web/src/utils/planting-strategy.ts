export interface StrategyOption {
  label: string
  value: string
}

export const PLANTING_STRATEGY_OPTIONS: StrategyOption[] = [
  { label: '优先种植种子', value: 'preferred' },
  { label: '最高等级作物', value: 'level' },
  { label: '最大经验/时', value: 'max_exp' },
  { label: '最大普通肥经验/时', value: 'max_fert_exp' },
  { label: '最大净利润/时', value: 'max_profit' },
  { label: '最大普通肥净利润/时', value: 'max_fert_profit' },
  { label: '背包种子优先', value: 'bag_priority' },
  { label: '背包智能比较（活动>经验>金币）', value: 'bag_smart' },
]

export const BAG_FALLBACK_STRATEGY_OPTIONS: StrategyOption[] = [
  { label: '最高等级作物', value: 'level' },
  { label: '最大经验/时', value: 'max_exp' },
  { label: '最大普通肥经验/时', value: 'max_fert_exp' },
  { label: '最大净利润/时', value: 'max_profit' },
  { label: '最大普通肥净利润/时', value: 'max_fert_profit' },
  { label: '优先种植种子', value: 'preferred' },
]

export const PLANTING_STRATEGY_LABELS: Record<string, string> = Object.fromEntries(
  PLANTING_STRATEGY_OPTIONS.map(option => [option.value, option.label]),
)

export function getPlantingStrategyLabel(strategy?: string | null): string {
  const key = String(strategy || '').trim()
  if (!key)
    return '最大经验/时'
  return PLANTING_STRATEGY_LABELS[key] || key
}

export interface ShopSeedEntry {
  seedId: number
  name: string
  requiredLevel: number
  price?: number | null
  locked?: boolean
  soldOut?: boolean
  plantSize?: number
}

export interface SeedCatalogEntry {
  seedId: number
  name: string
  requiredLevel: number
  price?: number | null
  plantSize?: number
  size?: number
  isActivity?: boolean
  image?: string
  seasons?: number
}

export interface BagSeedLite {
  seedId: number
  name: string
  count: number
  requiredLevel?: number
  plantSize?: number
}

export interface MergedSeedOption {
  seedId: number
  name: string
  requiredLevel: number
  price: number | null
  plantSize: number
  inShop: boolean
  locked: boolean
  soldOut: boolean
  isActivity: boolean
  bagCount: number
}

export interface PreferredSeedSelectOption {
  label: string
  value: number
  disabled?: boolean
}

export function mergeSeedCatalog(
  shopSeeds: ShopSeedEntry[] = [],
  catalogSeeds: SeedCatalogEntry[] = [],
  bagSeeds: BagSeedLite[] = [],
): MergedSeedOption[] {
  const map = new Map<number, MergedSeedOption>()
  const hasShopSnapshot = shopSeeds.length > 0

  for (const seed of catalogSeeds) {
    const seedId = Number(seed?.seedId) || 0
    if (seedId <= 0)
      continue
    const size = Math.max(1, Number(seed.plantSize ?? seed.size) || 1)
    map.set(seedId, {
      seedId,
      name: String(seed.name || `种子 #${seedId}`),
      requiredLevel: Number(seed.requiredLevel) || 0,
      price: typeof seed.price === 'number' && Number.isFinite(seed.price) ? seed.price : null,
      plantSize: size,
      inShop: false,
      locked: false,
      soldOut: false,
      isActivity: Boolean(seed.isActivity),
      bagCount: 0,
    })
  }

  for (const seed of shopSeeds) {
    const seedId = Number(seed?.seedId) || 0
    if (seedId <= 0)
      continue
    const existing = map.get(seedId)
    const size = Math.max(1, Number(seed.plantSize) || existing?.plantSize || 1)
    map.set(seedId, {
      seedId,
      name: String(seed.name || existing?.name || `种子 #${seedId}`),
      requiredLevel: Number(seed.requiredLevel ?? existing?.requiredLevel) || 0,
      price: typeof seed.price === 'number' && Number.isFinite(seed.price) ? seed.price : (existing?.price ?? null),
      plantSize: size,
      inShop: true,
      locked: Boolean(seed.locked),
      soldOut: Boolean(seed.soldOut),
      isActivity: Boolean(existing?.isActivity),
      bagCount: existing?.bagCount || 0,
    })
  }

  for (const seed of bagSeeds) {
    const seedId = Number(seed?.seedId) || 0
    const count = Math.max(0, Number(seed?.count) || 0)
    if (seedId <= 0)
      continue
    const existing = map.get(seedId)
    if (existing) {
      existing.bagCount = count
      if (!existing.plantSize && seed.plantSize)
        existing.plantSize = Math.max(1, Number(seed.plantSize) || 1)
    }
    else {
      map.set(seedId, {
        seedId,
        name: String(seed.name || `种子 #${seedId}`),
        requiredLevel: Number(seed.requiredLevel) || 0,
        price: null,
        plantSize: Math.max(1, Number(seed.plantSize) || 1),
        inShop: false,
        locked: false,
        soldOut: false,
        isActivity: false,
        bagCount: count,
      })
    }
  }

  // 严格保持顺序：原种子（商店种子/常规种子） -> 活动种子 -> 其他种子
  const groupRank = (item: MergedSeedOption) => {
    if (hasShopSnapshot) {
      if (item.inShop)
        return 0
      if (item.isActivity)
        return 1
      return 2
    }
    if (!item.isActivity && item.requiredLevel > 0 && item.price !== null && item.price > 0)
      return 0
    if (item.isActivity)
      return 1
    return 2
  }

  return [...map.values()].sort((a, b) => {
    const rankDiff = groupRank(a) - groupRank(b)
    if (rankDiff !== 0)
      return rankDiff
    if (a.requiredLevel !== b.requiredLevel)
      return a.requiredLevel - b.requiredLevel
    return a.seedId - b.seedId
  })
}

export function buildPreferredSeedOptions(
  shopSeeds: ShopSeedEntry[] = [],
  catalogSeeds: SeedCatalogEntry[] = [],
  bagSeeds: BagSeedLite[] = [],
  savedPreferredSeedId = 0,
): PreferredSeedSelectOption[] {
  const merged = mergeSeedCatalog(shopSeeds, catalogSeeds, bagSeeds)
  const options: PreferredSeedSelectOption[] = [{ label: '自动选择', value: 0, disabled: false }]

  for (const seed of merged) {
    let label: string
    if (seed.inShop) {
      const priceText = seed.price !== null && seed.price > 0 ? ` (${seed.price}金)` : ''
      label = `${seed.requiredLevel}级 ${seed.name}${priceText}`
    }
    else if (seed.isActivity) {
      // 活动种子无商店解锁等级门槛，不写等级且不做备注
      label = seed.name
    }
    else {
      label = seed.requiredLevel > 0 ? `${seed.requiredLevel}级 ${seed.name}` : seed.name
    }

    options.push({
      label,
      value: seed.seedId,
      disabled: seed.inShop && (seed.locked || seed.soldOut) && seed.bagCount <= 0,
    })
  }

  const savedId = Number(savedPreferredSeedId) || 0
  if (savedId > 0 && !options.some(option => option.value === savedId)) {
    options.push({
      label: `已保存种子 #${savedId}`,
      value: savedId,
      disabled: false,
    })
  }

  return options
}
