export type TravelDogStrategy = 'priority' | 'smart' | 'random' | 'fastest'
export type TravelFoodStrategy = 'smart' | 'priority' | 'gold_first' | 'highest_level'
export type TravelFoodShortage = 'strict' | 'downgrade'
export type TravelToyStrategy = 'none' | 'smart' | 'priority' | 'highest_rarity'

export interface TravelCatalogCityWeight {
  cityId: string
  cityName: string
  weight: number
}

export interface TravelCatalogFood {
  id: string
  name: string
  level: number
  travelMinutes: number
  placeMax: number
  rarity: number
  icon: string
  desc: string
  currencyId: string
  currency: string
  price: number
  goodsId: string
  oneBuyCount: number
  cityWeights: TravelCatalogCityWeight[]
}

export interface TravelCatalogToy {
  id: string
  name: string
  toyType: string
  rarity: number
  icon: string
  desc: string
  eventWeights: Record<string, number>
  isCollectionBoost: boolean
}

export interface TravelCatalogDog {
  id: string
  name: string
  speed: number
  speedBonus: number
  skillNames: string[]
  skillDesc: string
  icon: string
}

export interface TravelCatalog {
  foods: TravelCatalogFood[]
  toys: TravelCatalogToy[]
  dogs: TravelCatalogDog[]
  cities: Array<{ id: string, name: string, isHidden: boolean, cardIds: string[] }>
  collections: Array<{ id: string, name: string }>
}

export const TRAVEL_DOG_STRATEGY_OPTIONS = [
  { label: '按优先顺序列表（默认）', value: 'priority' },
  { label: '智能：最快一档随机', value: 'smart' },
  { label: '全随机：任意空闲宠物', value: 'random' },
  { label: '固定最快：速度最高优先', value: 'fastest' },
] as const

export const TRAVEL_FOOD_STRATEGY_OPTIONS = [
  { label: '智能补齐图鉴（推荐）', value: 'smart' },
  { label: '指定食物优先顺序', value: 'priority' },
  { label: '仅用金币食物优先', value: 'gold_first' },
  { label: '按解锁等级最高（默认）', value: 'highest_level' },
] as const

export const TRAVEL_FOOD_SHORTAGE_OPTIONS = [
  { label: '严格凑齐设定份数', value: 'strict' },
  { label: '按现有库存降级出发', value: 'downgrade' },
] as const

export const TRAVEL_TOY_STRATEGY_OPTIONS = [
  { label: '智能搭配（按缺卡与藏品）', value: 'smart' },
  { label: '指定玩具优先顺序', value: 'priority' },
  { label: '不携带玩具', value: 'none' },
  { label: '按稀有度最高（默认）', value: 'highest_rarity' },
] as const

export function normalizeTravelDogStrategy(value: unknown): TravelDogStrategy {
  const raw = String(value ?? '').trim().toLowerCase()
  return (raw === 'smart' || raw === 'random' || raw === 'fastest') ? raw : 'priority'
}

export function normalizeTravelFoodStrategy(value: unknown): TravelFoodStrategy {
  const raw = String(value ?? '').trim().toLowerCase()
  return (raw === 'smart' || raw === 'priority' || raw === 'gold_first') ? raw : 'highest_level'
}

export function normalizeTravelFoodShortage(value: unknown): TravelFoodShortage {
  return String(value ?? '').trim().toLowerCase() === 'downgrade' ? 'downgrade' : 'strict'
}

export function normalizeTravelToyStrategy(value: unknown): TravelToyStrategy {
  const raw = String(value ?? '').trim().toLowerCase()
  return (raw === 'none' || raw === 'smart' || raw === 'priority') ? raw : 'highest_rarity'
}

export function normalizeTravelIdList(value: unknown, limit = 50): string[] {
  if (!Array.isArray(value))
    return []
  return [...new Set(value.map(v => String(v ?? '').trim()).filter(v => /^[1-9]\d{0,15}$/.test(v)))].slice(0, limit)
}

export function clampTravelInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n))
    return fallback
  return Math.max(min, Math.min(max, n))
}

export function formatTravelFoodPrice(food: Pick<TravelCatalogFood, 'price' | 'currency'>): string {
  if (!food.price || !food.currency)
    return ''
  if (food.price >= 10000 && food.price % 10000 === 0)
    return `${food.price / 10000}万${food.currency}`
  return `${food.price}${food.currency}`
}

export function formatTravelFoodCities(food: Pick<TravelCatalogFood, 'cityWeights'>): string {
  if (!food.cityWeights?.length)
    return ''
  return food.cityWeights.map(cw => cw.cityName).join(' / ')
}

export function formatTravelHours(foodCount: number, travelMinutes = 240): string {
  const count = clampTravelInt(foodCount, 1, 1, 9)
  const totalMin = count * Math.max(1, travelMinutes)
  const hours = totalMin / 60
  return Number.isInteger(hours) ? `${hours} 小时` : `${hours.toFixed(1)} 小时`
}

export function travelToyEffectTag(toy: Pick<TravelCatalogToy, 'id' | 'isCollectionBoost' | 'desc'>): string {
  if (toy.isCollectionBoost || toy.id === '70110000')
    return '文创藏品概率提升'
  if (toy.id === '70110008')
    return 'A 城独占事件 +100'
  if (toy.id === '70110001')
    return 'B 城独占事件 +100'
  if (toy.id === '70110004')
    return '共用事件 +100'
  if (toy.id === '70110003')
    return '共用事件 +30'
  return toy.desc || '事件概率提升'
}

export interface TravelPackRecipePreview {
  dogLabel: string
  dogIcon: string
  dogSub: string
  foodLabel: string
  foodIcon: string
  foodSub: string
  toyLabel: string
  toyIcon: string
  toySub: string
}

export function buildTravelPackPreview(
  automation: Record<string, any>,
  catalog: TravelCatalog | null,
): TravelPackRecipePreview {
  const dogs = catalog?.dogs || []
  const foods = catalog?.foods || []
  const toys = catalog?.toys || []

  const dogStrategy = normalizeTravelDogStrategy(automation.travel_auto_dog_strategy)
  const dogPri = normalizeTravelIdList(automation.travel_auto_dog_priority, 100)
  const firstDog = dogPri.length ? dogs.find(d => d.id === dogPri[0]) : undefined
  let dogLabel = '速度优先'
  let dogIcon = firstDog?.icon || ''
  if (dogStrategy === 'priority') {
    dogLabel = firstDog ? `${firstDog.name}${dogPri.length > 1 ? ` 等 ${dogPri.length} 只` : ''}` : '按速度降序'
  }
  else if (dogStrategy === 'smart') {
    dogLabel = '最快一档随机'
    dogIcon = dogs.find(d => d.id === '90021')?.icon || ''
  }
  else if (dogStrategy === 'fastest') {
    dogLabel = '速度最高优先'
    dogIcon = dogs.find(d => d.id === '90021')?.icon || ''
  }
  else {
    dogLabel = '空闲随机轮换'
  }
  const dogFlags: string[] = []
  if (dogStrategy === 'priority' && automation.travel_auto_dog_strict && dogPri.length)
    dogFlags.push('仅限列表')
  if (automation.travel_auto_guard_swap) {
    const prot = clampTravelInt(automation.travel_auto_guard_protect_min, 0, 0, 180)
    dogFlags.push(prot > 0 ? `换岗·熟前 ${prot}m 保护` : '允许看护换岗')
  }
  else {
    dogFlags.push('不召回看护犬')
  }

  const foodStrategy = normalizeTravelFoodStrategy(automation.travel_auto_food_strategy)
  const foodPri = normalizeTravelIdList(automation.travel_auto_food_priority, 50)
  const foodCount = clampTravelInt(automation.travel_auto_food_count, 1, 1, 9)
  const shortage = normalizeTravelFoodShortage(automation.travel_auto_food_shortage)
  const firstFood = foodPri.length ? foods.find(f => f.id === foodPri[0]) : undefined
  let foodLabel = `等级最高 ×${foodCount}`
  let foodIcon = firstFood?.icon || ''
  if (foodStrategy === 'smart') {
    foodLabel = `智能补齐图鉴 ×${foodCount}`
    foodIcon = foods[0]?.icon || ''
  }
  else if (foodStrategy === 'priority') {
    foodLabel = firstFood
      ? `${firstFood.name}${foodPri.length > 1 ? ` 等 ${foodPri.length} 种` : ''} ×${foodCount}`
      : `未指定（按等级最高）×${foodCount}`
  }
  else if (foodStrategy === 'gold_first') {
    foodLabel = `金币食物优先 ×${foodCount}`
    foodIcon = foods.find(f => f.currencyId === '1001')?.icon || ''
  }
  const foodParts = [`基础 ${formatTravelHours(foodCount)}`]
  if (foodStrategy === 'priority' && firstFood) {
    const cities = formatTravelFoodCities(firstFood)
    if (cities)
      foodParts.push(cities)
  }
  if (shortage === 'downgrade')
    foodParts.push('不足降级')
  if (automation.travel_auto_buy_food)
    foodParts.push('可自动补购')

  const toyStrategy = normalizeTravelToyStrategy(automation.travel_auto_toy_strategy)
  const toyPri = normalizeTravelIdList(automation.travel_auto_toy_priority, 30)
  const toyReserve = clampTravelInt(automation.travel_auto_toy_reserve, 0, 0, 99)
  const firstToy = toyPri.length ? toys.find(t => t.id === toyPri[0]) : undefined
  let toyLabel = '稀有度最高 ×1'
  let toyIcon = firstToy?.icon || ''
  let toySub = toyReserve > 0 ? `每种至少留 ${toyReserve} 个` : '不保留库存'
  if (toyStrategy === 'none') {
    toyLabel = '不携带玩具'
    toyIcon = ''
    toySub = '自动出发省略玩具位'
  }
  else if (toyStrategy === 'smart') {
    toyLabel = '智能匹配缺卡 / 藏品'
    toyIcon = toys.find(t => t.id === '70110008')?.icon || ''
    toySub = toyReserve > 0 ? `缺卡/藏品匹配 · 留 ${toyReserve} 个` : '图鉴集齐后自动省玩具'
  }
  else if (toyStrategy === 'priority') {
    toyLabel = firstToy ? `${firstToy.name}${toyPri.length > 1 ? ` 等 ${toyPri.length} 种` : ''}` : '未指定（按稀有度）'
  }

  return {
    dogLabel,
    dogIcon,
    dogSub: dogFlags.join(' · '),
    foodLabel,
    foodIcon,
    foodSub: foodParts.join(' · '),
    toyLabel,
    toyIcon,
    toySub,
  }
}
