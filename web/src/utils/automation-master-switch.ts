export type AutomationSpace = 'farm' | 'ranch' | 'restaurant'

export const AUTOMATION_SPACE_SWITCH_KEYS: Record<AutomationSpace, readonly string[]> = {
  farm: [
    'farm',
    'farm_push',
    'farm_growth_task_planting',
    'farm_harvest_tiangong',
    'skip_own_weed_bug',
    'farm_auto_clean_interaction_items',
    'farm_auto_ignite_fireworks',
    'land_upgrade',
    'task',
    'solar_auto_claim',
    'solar_auto_answer',
    'farm_auto_illustrated',
    'farm_auto_collection_rewards',
    'activity_deadline_notify',
    'sell',
    'fertilizer_gift',
    'open_companion_gift',
    'daily_report',
    'fertilizer_buy_organic',
    'fertilizer_buy_normal',
    'mystery_shop_auto_buy',
    'mystery_shop_arrival_notify',
    'mystery_shop_purchase_notify',
    'rare_shop_auto_buy',
    'friend_steal',
    'friend_help',
    'friend_bad',
    'friend_auto_accept',
    'friend_close_help_harvest',
    'friend_close_help_plant',
    'close_friend_auto_enabled',
    'firework_auto_enabled',
    'pet_maturity_guard',
    'pet_auto_feed',
    'pet_auto_buy_food',
    'travel_auto_enabled',
  ],
  ranch: [
    'ranch_harvest',
    'ranch_produce',
    'ranch_buy',
    'ranch_prefer_giant_cubs',
    'ranch_activate_shed',
    'ranch_upgrade',
    'ranch_sell',
    'ranch_clean',
    'ranch_task',
    'ranch_illustrated',
    'ranch_share',
    'ranch_daily_benefit',
    'ranch_shine_research',
    'ranch_shine_stock',
    'ranch_shine_place',
    'ranch_shine_claim',
    'ranch_open_shiny_gift',
    'ranch_grass',
    'ranch_grass_buy',
    'ranch_fill_cans',
    'ranch_market_organic_poop',
    'ranch_market_organic_pinecone',
    'ranch_market_discount_pinecone',
    'ranch_market_ticket',
    'ranch_market_all_goods',
    'ranch_feed_normal',
    'ranch_feed_organic',
    'ranch_friend_enabled',
    'ranch_friend_steal',
    'ranch_friend_produce',
    'ranch_friend_clean',
    'ranch_stroke',
    'ranch_friend_mosquito',
  ],
  restaurant: [
    'restaurant_auto_orders',
    'restaurant_auto_restock',
    'restaurant_auto_clean_trash',
    'restaurant_auto_shelf',
    'restaurant_auto_recycle',
    'restaurant_auto_tasks',
    'restaurant_auto_daily_gift',
    'restaurant_auto_share',
    'restaurant_auto_friend_interact',
    'restaurant_auto_clean_social',
    'restaurant_auto_study',
    'restaurant_fast_study',
    'restaurant_auto_send_flower',
    'restaurant_auto_buy_takeout',
    'restaurant_auto_use_takeout',
    'restaurant_auto_research',
    'restaurant_auto_speed_research',
    'restaurant_auto_staff_claim',
    'restaurant_auto_trust_check',
    'restaurant_auto_hire',
    'restaurant_auto_build',
    'restaurant_auto_skin',
  ],
}

export const AUTOMATION_SPACE_SAFE_DEFAULTS: Record<AutomationSpace, readonly string[]> = {
  farm: [
    'farm',
    'farm_push',
    'farm_harvest_tiangong',
    'skip_own_weed_bug',
    'task',
    'sell',
    'open_companion_gift',
    'friend_steal',
    'friend_help',
  ],
  ranch: [
    'ranch_harvest',
    'ranch_produce',
    'ranch_clean',
    'ranch_grass',
    'ranch_task',
    'ranch_illustrated',
    'ranch_share',
    'ranch_daily_benefit',
  ],
  restaurant: [
    'restaurant_auto_orders',
    'restaurant_auto_restock',
    'restaurant_auto_clean_trash',
    'restaurant_auto_tasks',
    'restaurant_auto_daily_gift',
    'restaurant_auto_share',
    'restaurant_auto_clean_social',
    'restaurant_auto_staff_claim',
    'restaurant_auto_trust_check',
  ],
}

interface StorageLike {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  }
  catch {
    return null
  }
}

export function masterSnapshotKey(space: AutomationSpace, accountId?: string): string {
  const id = String(accountId || 'default').trim() || 'default'
  return `farm_auto_master_snapshot:${id}:${space}`
}

export function getSpaceMasterState(
  automation: Record<string, any> | null | undefined,
  space: AutomationSpace,
): { anyEnabled: boolean, enabledCount: number, totalCount: number } {
  const keys = AUTOMATION_SPACE_SWITCH_KEYS[space]
  const src = automation || {}
  let enabledCount = 0
  for (const key of keys) {
    if (key === 'ranch_friend_enabled') {
      // 牧场好友总闸缺省视为开启，仅在至少一项好友子开关为 true 或无其他关闭时算开启
      const friendSubOn = ['ranch_friend_steal', 'ranch_friend_produce', 'ranch_friend_clean', 'ranch_stroke', 'ranch_friend_mosquito'].some(k => Boolean(src[k]))
      if (src[key] !== false && friendSubOn)
        enabledCount++
      continue
    }
    if (Boolean(src[key]))
      enabledCount++
  }
  return {
    anyEnabled: enabledCount > 0,
    enabledCount,
    totalCount: keys.length,
  }
}

export function readMasterSnapshot(
  space: AutomationSpace,
  accountId?: string,
  storage: StorageLike | null = defaultStorage(),
): string[] {
  if (!storage)
    return []
  try {
    const raw = storage.getItem(masterSnapshotKey(space, accountId))
    if (!raw)
      return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed))
      return []
    const allowed = new Set(AUTOMATION_SPACE_SWITCH_KEYS[space])
    return parsed.filter((k): k is string => typeof k === 'string' && allowed.has(k))
  }
  catch {
    return []
  }
}

export function toggleSpaceMasterSwitch(
  automation: Record<string, any>,
  space: AutomationSpace,
  accountId?: string,
  storage: StorageLike | null = defaultStorage(),
): { nextEnabled: boolean, affectedCount: number, fromSnapshot: boolean } {
  const keys = AUTOMATION_SPACE_SWITCH_KEYS[space]
  const state = getSpaceMasterState(automation, space)

  if (state.anyEnabled) {
    const snapshot = keys.filter((key) => {
      if (key === 'ranch_friend_enabled')
        return automation[key] !== false
      return Boolean(automation[key])
    })
    if (snapshot.length && storage) {
      try {
        storage.setItem(masterSnapshotKey(space, accountId), JSON.stringify(snapshot))
      }
      catch {
        // Ignore quota / privacy mode errors.
      }
    }
    for (const key of keys)
      automation[key] = false
    if (space === 'ranch')
      automation.ranch_market_organic = false
    return { nextEnabled: false, affectedCount: snapshot.length, fromSnapshot: false }
  }

  const saved = readMasterSnapshot(space, accountId, storage)
  const toRestore = saved.length ? saved : [...AUTOMATION_SPACE_SAFE_DEFAULTS[space]]
  for (const key of keys)
    automation[key] = false
  for (const key of toRestore)
    automation[key] = true
  return { nextEnabled: true, affectedCount: toRestore.length, fromSnapshot: saved.length > 0 }
}
