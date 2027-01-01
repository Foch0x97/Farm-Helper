<script setup lang="ts">
import type { SettingsState } from '@/stores/setting'
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { NSelect } from 'naive-ui/es/select'
import { computed, nextTick, shallowRef, useSlots, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import HourInput from '@/components/ui/HourInput.vue'
import {
  DEFAULT_MYSTERY_SHOP_BUY_TYPES,
  DEFAULT_MYSTERY_SHOP_SEED_TIERS,
  MYSTERY_SHOP_BUY_TYPE_OPTIONS,
  MYSTERY_SHOP_SEED_TIER_OPTIONS,
  mysteryShopSelectionSummary,
  normalizeMysteryShopBuyTypes,
  normalizeMysteryShopSeedIds,
  normalizeMysteryShopSeedTiers,
  parseMysteryShopSeedIdsText,
} from '@/utils/mystery-shop'
import {
  type AutomationSpace,
  getSpaceMasterState,
  readMasterSnapshot,
  toggleSpaceMasterSwitch,
} from '@/utils/automation-master-switch'
import FireworkSettings from './FireworkSettings.vue'
import PetCareAutoSettings from './PetCareAutoSettings.vue'
import RanchConsumptionSettings from './RanchConsumptionSettings.vue'
import RanchCubPriority from './RanchCubPriority.vue'
import SettingsSaveBar from './SettingsSaveBar.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'
import TravelAutoSettings from './TravelAutoSettings.vue'

export type AutomationSettingsFormModel = Pick<
  SettingsState,
  | 'automation'
  | 'fertilizerBuyOrganicCount'
  | 'fertilizerBuyOrganicThresholdHours'
  | 'fertilizerBuyNormalCount'
  | 'fertilizerBuyNormalThresholdHours'
  | 'fertilizerBuyCheckIntervalMinutes'
  | 'autoAcceptFriendMinLevel'
  | 'autoAcceptRequireOwnLevel'
  | 'autoAcceptHarvestStealEnabled'
  | 'autoAcceptHarvestStealHarvest'
  | 'autoAcceptHarvestStealSteal'
> & { emailClaimHour: number | string }

type FarmModuleKey = 'farm' | 'social' | 'pet'
type RanchModuleKey = 'ranch-farm' | 'ranch-friends'
type RestaurantModuleKey = 'restaurant-core'
type ModuleTone = 'green' | 'amber' | 'teal' | 'blue' | 'violet'

interface WorkbenchModule {
  key: FarmModuleKey | RanchModuleKey | RestaurantModuleKey
  title: string
  subtitle: string
  icon: string
  iconImg: string
  tone: ModuleTone
  summary: string
  active: boolean
}

const props = withDefaults(defineProps<{
  inRanch?: boolean
  inRestaurant?: boolean
  panel?: 'automation' | 'strategy'
  /** 页面级统一保存时隐藏表单自带的底部按钮。 */
  hideSave?: boolean
  ranchAnimalOptions?: Array<{ value: number, label: string, kind: string }>
  ranchAnimalOptionsLoading?: boolean
  ranchAnimalOptionsError?: string
  accountId?: string
  connected?: boolean
  saving: boolean
  savingAll?: boolean
  canSaveAll?: boolean
  harvestLinkSummary?: { text: string, active: boolean }
  fertilizerLandTypeOptions?: Array<{ label: string, value: string }>
  fertilizerOptions?: Array<{ label: string, value: string }>
}>(), { inRanch: false, inRestaurant: false, panel: 'automation', ranchAnimalOptions: () => [], accountId: '', connected: false, savingAll: false, canSaveAll: false, harvestLinkSummary: () => ({ text: '账号关联', active: false }), fertilizerLandTypeOptions: () => [], fertilizerOptions: () => [] })

const emit = defineEmits<{
  save: []
  saveAll: []
  reloadAnimals: []
}>()

const slots = useSlots()
const hasHarvestLinkSlot = computed(() => Boolean(slots['harvest-link']))

const settings = defineModel<AutomationSettingsFormModel>({ required: true })
const ripeningOnly = computed(() => ['normal_ripen', 'organic_ripen'].includes(settings.value.automation.fertilizer ?? 'none'))
const ripeningEnabled = computed(() => ripeningOnly.value || settings.value.automation.fertilizer === 'smart')
const ripeningFertilizerLabel = computed(() => settings.value.automation.fertilizer === 'normal_ripen' ? '普通化肥' : '有机化肥')
const currentFertilizerLabel = computed(() => {
  const current = settings.value.automation.fertilizer ?? 'none'
  return props.fertilizerOptions.find(opt => opt.value === current)?.label || ''
})

const ranchCoreProduceSwitches = [
  ['ranch_harvest', '自动收获'],
  ['ranch_produce', '自动生产'],
  ['ranch_buy', '自动补栏（金券）'],
  ['ranch_prefer_giant_cubs', '优先放养背包巨大幼崽'],
  ['ranch_activate_shed', '自动解锁一级棚（免费）'],
  ['ranch_upgrade', '自动升级建筑（金券）'],
  ['ranch_sell', '自动出售产物'],
  ['ranch_clean', '自动清理'],
] as const

const ranchCoreBenefitSwitches = [
  ['ranch_task', '自动领取任务奖励'],
  ['ranch_illustrated', '自动领取图鉴奖励'],
  ['ranch_share', '每日分享礼包'],
  ['ranch_daily_benefit', '每日商城福利'],
] as const

const ranchCoreShineSwitches = [
  ['ranch_shine_research', '自动培育闪耀幼崽'],
  ['ranch_shine_stock', '自动放养闪耀幼崽'],
  ['ranch_shine_place', '自动放置闪耀动物'],
  ['ranch_shine_claim', '自动领取闪耀礼包'],
  ['ranch_open_shiny_gift', '自动打开闪耀礼包'],
] as const

const ranchCoreAllSwitches = [
  ...ranchCoreProduceSwitches,
  ...ranchCoreBenefitSwitches,
  ...ranchCoreShineSwitches,
] as const

const ranchSupplySwitches = [
  ['ranch_grass', '自动补充牧草'],
  ['ranch_grass_buy', '牧草不足时购买（金券）'],
  ['ranch_fill_cans', '自动填充库存罐头'],
  ['ranch_market_organic_poop', '集市粑粑兑换有机化肥'],
  ['ranch_market_organic_pinecone', '集市松果兑换有机化肥'],
  ['ranch_market_discount_pinecone', '集市只买折扣松果化肥'],
] as const

const ranchFeedSwitches = [
  ['ranch_feed_normal', '普通罐头喂养', 'ranch_feed_normal_stage'],
  ['ranch_feed_organic', '有机罐头喂养', 'ranch_feed_organic_stage'],
] as const

const ranchFriendSwitches = [
  ['ranch_friend_steal', '自动偷取产物'],
  ['ranch_friend_produce', '自动帮忙生产'],
  ['ranch_friend_clean', '自动清理'],
  ['ranch_stroke', '自动抚摸动物'],
  ['ranch_friend_mosquito', '自动放蚊子'],
] as const

const ranchStrategies = [
  { label: '按已解锁等级', value: 'level' },
  { label: '指定动物', value: 'preferred' },
  { label: '按顺序轮养', value: 'rotation' },
  { label: '优先背包幼崽', value: 'bag_priority' },
]

const ranchFeedStages = [
  { label: '可喂养时就用', value: 'any' },
  { label: '仅最长阶段', value: 'longest' },
  { label: '成长期 · 加速到生产期', value: 'to_production' },
  { label: '成熟期 · 距收获 10 分钟内', value: 'near_harvest' },
]

const farmModuleKeys: FarmModuleKey[] = ['farm', 'social', 'pet']
const ranchModuleKeys: RanchModuleKey[] = ['ranch-farm', 'ranch-friends']
const legacyFarmSectionMap: Record<string, FarmModuleKey> = {
  'daily': 'farm',
  'fertilizer': 'farm',
  'mystery': 'farm',
  'rare': 'farm',
  'shops': 'farm',
  'friends': 'social',
  'close-friend': 'social',
  'firework': 'social',
  'harvest-link': 'social',
  'travel': 'pet',
}
const legacyRanchSectionMap: Record<string, RanchModuleKey> = {
  'ranch-core': 'ranch-farm',
  'ranch-supply': 'ranch-farm',
  'ranch-limits': 'ranch-farm',
}
const activeFarmModule = shallowRef<FarmModuleKey>('farm')
const activeRanchModule = shallowRef<RanchModuleKey>('ranch-farm')
const activeRestaurantModule = shallowRef<RestaurantModuleKey>('restaurant-core')

const restaurantDailySwitches = [
  ['restaurant_auto_orders', '自动上菜与结账'],
  ['restaurant_auto_restock', '低库存自动补货'],
  ['restaurant_auto_clean_trash', '自动打扫餐厅垃圾'],
  ['restaurant_auto_shelf', '自动上架与换菜'],
  ['restaurant_auto_recycle', '自动回收旧菜（按进货价无损退回后换菜）'],
  ['restaurant_auto_use_takeout', '自动使用外卖道具（大份优先）'],
  ['restaurant_auto_tasks', '自动领取餐厅任务'],
  ['restaurant_auto_daily_gift', '自动领每日免费礼包'],
  ['restaurant_auto_share', '自动领每日分享礼包'],
] as const

const restaurantResearchStudySwitches = [
  ['restaurant_auto_research', '自动试配并研发菜品（美食金币）'],
  ['restaurant_auto_speed_research', '自动加速研发（消耗加速道具）'],
  ['restaurant_auto_study', '自动派遣偷师与召回'],
  ['restaurant_fast_study', '极速偷师（优先主餐，低缺口且满熟提前结业）'],
] as const

const restaurantSocialSwitches = [
  ['restaurant_auto_friend_interact', '自动好友蹭饭与打扫'],
  ['restaurant_auto_clean_social', '自动清理自家社交物品'],
] as const

const restaurantRecipeStudySwitches = [
  ...restaurantResearchStudySwitches,
  ...restaurantSocialSwitches,
  ['restaurant_auto_send_flower', '自动给指定好友餐厅送鲜花（上限自动跳过）'],
] as const

const restaurantStaffBuildSwitches = [
  ['restaurant_auto_staff_claim', '自动领取兼职工资'],
  ['restaurant_auto_trust_check', '自动应答员工信任检查'],
  ['restaurant_auto_hire', '自动雇佣空闲员工（美食金币）'],
  ['restaurant_auto_build', '自动摆功能家具与扩建升级（美食金币）'],
  ['restaurant_auto_skin', '自动装备最高分家具皮肤'],
] as const

const restaurantAllSwitches = [
  ...restaurantDailySwitches,
  ...restaurantRecipeStudySwitches,
  ...restaurantStaffBuildSwitches,
] as const

const route = useRoute()
const router = useRouter()
watch(
  () => [route.query.section, props.inRanch, props.panel] as const,
  ([section, inRanch, panel]) => {
    if (panel !== 'automation')
      return
    const raw = String(section || '').trim()
    if (!inRanch) {
      const mapped = legacyFarmSectionMap[raw] || raw
      if (farmModuleKeys.includes(mapped as FarmModuleKey))
        activeFarmModule.value = mapped as FarmModuleKey
    }
    else {
      const mapped = legacyRanchSectionMap[raw] || raw
      if (ranchModuleKeys.includes(mapped as RanchModuleKey))
        activeRanchModule.value = mapped as RanchModuleKey
    }
  },
  { immediate: true },
)

function selectModule(key: FarmModuleKey | RanchModuleKey | RestaurantModuleKey) {
  if (props.inRestaurant)
    activeRestaurantModule.value = key as RestaurantModuleKey
  else if (props.inRanch)
    activeRanchModule.value = key as RanchModuleKey
  else
    activeFarmModule.value = key as FarmModuleKey
  if (props.panel === 'automation' && String(route.query.section || '') !== key) {
    void router.replace({ query: { ...route.query, section: key } })
  }
}

const closeFriendItemOptions = [
  { value: 0, label: '全部可用互动道具' },
  { value: 6011, label: '小兔子' },
  { value: 5005, label: '足球' },
]

const mysteryShopBuyTypes = computed<string[]>({
  get: () => {
    const raw = settings.value.automation.mystery_shop_buy_types
    return raw === undefined ? [...DEFAULT_MYSTERY_SHOP_BUY_TYPES] : normalizeMysteryShopBuyTypes(raw)
  },
  set: (value) => {
    settings.value.automation.mystery_shop_buy_types = normalizeMysteryShopBuyTypes(value)
  },
})

const mysteryShopSeedTiers = computed<number[]>({
  get: () => {
    const raw = settings.value.automation.mystery_shop_seed_tiers
    return raw === undefined ? [...DEFAULT_MYSTERY_SHOP_SEED_TIERS] : normalizeMysteryShopSeedTiers(raw)
  },
  set: (value) => {
    settings.value.automation.mystery_shop_seed_tiers = normalizeMysteryShopSeedTiers(value)
  },
})

const mysteryShopSeedIdsText = shallowRef('')
watch(() => settings.value.automation.mystery_shop_seed_ids, (ids) => {
  const normalized = normalizeMysteryShopSeedIds(ids)
  const parsed = parseMysteryShopSeedIdsText(mysteryShopSeedIdsText.value)
  if (JSON.stringify(parsed) !== JSON.stringify(normalized))
    mysteryShopSeedIdsText.value = normalized.join(', ')
}, { immediate: true })

function updateMysteryShopSeedIds(value: string | number | undefined) {
  mysteryShopSeedIdsText.value = String(value || '')
  settings.value.automation.mystery_shop_seed_ids = parseMysteryShopSeedIdsText(mysteryShopSeedIdsText.value)
}

const mysteryShopSummary = computed(() => mysteryShopSelectionSummary(settings.value.automation))

const mysteryCurrencyOptions = [
  { key: 'mystery_shop_allow_gold', label: '金币' },
  { key: 'mystery_shop_allow_coupon', label: '点券' },
  { key: 'mystery_shop_allow_gold_bean', label: '金豆豆' },
  { key: 'mystery_shop_allow_diamond', label: '钻石' },
] as const

function onRanchSupplyToggle(key: string, value: boolean | undefined) {
  if (!value)
    return
  if (key === 'ranch_market_discount_pinecone' && settings.value.automation.ranch_market_organic_pinecone)
    settings.value.automation.ranch_market_organic_pinecone = false
  else if (key === 'ranch_market_organic_pinecone' && settings.value.automation.ranch_market_discount_pinecone)
    settings.value.automation.ranch_market_discount_pinecone = false
}

const ranchFriendsEnabled = computed({
  get: () => settings.value.automation.ranch_friend_enabled !== false,
  set: (enabled: boolean) => { settings.value.automation.ranch_friend_enabled = enabled },
})

function parseCloseFriendGids(text: string): string[] {
  const out: string[] = []
  for (const part of String(text || '').split(/[\s,，;；]+/)) {
    const gid = part.trim()
    if (!/^[1-9]\d*$/.test(gid) || out.includes(gid))
      continue
    out.push(gid)
  }
  return out
}

const closeFriendGidsText = shallowRef('')
watch(
  () => settings.value.automation.close_friend_auto_gids,
  (gids) => {
    const normalized = Array.isArray(gids) ? gids.map(v => String(v).trim()).filter(Boolean) : []
    if (parseCloseFriendGids(closeFriendGidsText.value).join(', ') !== normalized.join(', '))
      closeFriendGidsText.value = normalized.join(', ')
  },
  { immediate: true, deep: true },
)

function updateCloseFriendGids(value: string | number | undefined) {
  const raw = String(value ?? '')
  closeFriendGidsText.value = raw
  settings.value.automation.close_friend_auto_gids = parseCloseFriendGids(raw)
}

const closeFriendTargetCount = computed(() => (settings.value.automation.close_friend_auto_gids || []).length)

const restaurantFlowerGidsText = shallowRef('')
watch(
  () => settings.value.automation.restaurant_flower_friend_gids,
  (gids) => {
    const normalized = Array.isArray(gids) ? gids.map(v => String(v).trim()).filter(Boolean) : []
    if (parseCloseFriendGids(restaurantFlowerGidsText.value).join(', ') !== normalized.join(', '))
      restaurantFlowerGidsText.value = normalized.join(', ')
  },
  { immediate: true, deep: true },
)

function updateRestaurantFlowerGids(value: string | number | undefined) {
  const raw = String(value ?? '')
  restaurantFlowerGidsText.value = raw
  settings.value.automation.restaurant_flower_friend_gids = parseCloseFriendGids(raw)
}

const restaurantFlowerTargetCount = computed(() => (settings.value.automation.restaurant_flower_friend_gids || []).length)

const currentSpace = computed<AutomationSpace>(() => (
  props.inRestaurant ? 'restaurant' : props.inRanch ? 'ranch' : 'farm'
))

const currentSpaceLabel = computed(() => (
  props.inRestaurant ? '餐厅' : props.inRanch ? '牧场' : '农场'
))

const masterState = computed(() => getSpaceMasterState(settings.value?.automation, currentSpace.value))

const hasMasterSnapshot = computed(() =>
  !masterState.value.anyEnabled && readMasterSnapshot(currentSpace.value, props.accountId).length > 0,
)

function onMasterSwitchToggle() {
  if (props.saving)
    return
  toggleSpaceMasterSwitch(settings.value.automation, currentSpace.value, props.accountId)
  emit('save')
}

function countEnabled(flags: Array<unknown>) {
  return flags.filter(Boolean).length
}

const ranchCoreSummary = computed(() => {
  const on = countEnabled(ranchCoreAllSwitches.map(([k]) => settings.value.automation[k]))
  return { text: `${on}/${ranchCoreAllSwitches.length}`, active: on > 0 }
})

const ranchSupplySummary = computed(() => {
  const on = countEnabled([
    ...ranchSupplySwitches.map(([k]) => settings.value.automation[k]),
    ...ranchFeedSwitches.map(([k]) => settings.value.automation[k]),
  ])
  const total = ranchSupplySwitches.length + ranchFeedSwitches.length
  return { text: `${on}/${total}`, active: on > 0 }
})

const ranchFarmTabSummary = computed(() => {
  const on = countEnabled([
    ...ranchCoreAllSwitches.map(([k]) => settings.value.automation[k]),
    ...ranchSupplySwitches.map(([k]) => settings.value.automation[k]),
    ...ranchFeedSwitches.map(([k]) => settings.value.automation[k]),
  ])
  const total = ranchCoreAllSwitches.length + ranchSupplySwitches.length + ranchFeedSwitches.length
  return { text: `${on}/${total}`, active: on > 0 }
})

const ranchFriendSummary = computed(() => {
  if (!ranchFriendsEnabled.value)
    return { text: '已关闭', active: false }
  const on = countEnabled(ranchFriendSwitches.map(([k]) => settings.value.automation[k]))
  return { text: `${on}/${ranchFriendSwitches.length}`, active: on > 0 }
})

const farmDailySummary = computed(() => {
  const a = settings.value.automation
  const flags = [
    a.farm,
    a.farm_push,
    a.farm_growth_task_planting,
    a.farm_harvest_tiangong,
    a.skip_own_weed_bug,
    a.farm_auto_clean_interaction_items,
    a.farm_auto_ignite_fireworks,
    a.land_upgrade,
    a.task,
    a.solar_auto_claim,
    a.solar_auto_answer,
    a.farm_auto_illustrated,
    a.farm_auto_collection_rewards,
    a.activity_deadline_notify,
    a.sell,
    a.fertilizer_gift,
    a.open_companion_gift,
    a.daily_report,
  ]
  const on = countEnabled(flags)
  return { text: `${on}/${flags.length}`, active: on > 0 }
})

const mysterySummary = computed(() => {
  const a = settings.value.automation
  if (a.mystery_shop_auto_buy)
    return { text: '自动购买', active: true }
  if (a.mystery_shop_arrival_notify)
    return { text: '到货提醒', active: true }
  return { text: '已关闭', active: false }
})

const rareSummary = computed(() => {
  const a = settings.value.automation
  if (!a.rare_shop_auto_buy)
    return { text: '已关闭', active: false }
  return { text: a.rare_shop_only_uncollected ? '仅买待解锁' : '自动购买', active: true }
})

const shopsSummary = computed(() => {
  const activeCount = Number(mysterySummary.value.active) + Number(rareSummary.value.active)
  if (activeCount === 0)
    return { text: '已关闭', active: false }
  if (activeCount === 2)
    return { text: '双店开启', active: true }
  return mysterySummary.value.active ? { text: '神秘商人', active: true } : { text: '稀有商店', active: true }
})

const farmTabSummary = computed(() => {
  const a = settings.value.automation
  const dailyOn = Number(farmDailySummary.value.text.split('/')[0] || 0)
  const extraOn = countEnabled([
    (a.fertilizer ?? 'none') !== 'none',
    a.fertilizer_buy_organic,
    a.fertilizer_buy_normal,
    a.mystery_shop_auto_buy || a.mystery_shop_arrival_notify,
    a.rare_shop_auto_buy,
  ])
  const totalOn = dailyOn + extraOn
  return { text: totalOn > 0 ? `${totalOn} 项开启` : '已关闭', active: totalOn > 0 }
})

const socialTabSummary = computed(() => {
  const a = settings.value.automation
  const on = countEnabled([
    a.friend_steal,
    a.friend_help,
    a.friend_bad,
    a.friend_auto_accept,
    a.friend_close_help_harvest,
    a.friend_close_help_plant,
    a.close_friend_auto_enabled,
    a.firework_auto_enabled,
  ])
  const linked = hasHarvestLinkSlot.value && Boolean(props.harvestLinkSummary?.active)
  return { text: on > 0 ? `${on} 项开启` : (linked ? '已联动' : '已关闭'), active: on > 0 || linked }
})

const travelSummary = computed(() => {
  const a = settings.value.automation
  if (!a.travel_auto_enabled)
    return { text: '已关闭', active: false }
  if (a.travel_auto_depart === false) {
    const claimFlags = [
      a.travel_auto_claim_initial,
      a.travel_auto_claim_letter,
      a.travel_auto_claim_settle,
      a.travel_auto_claim_album,
      a.travel_auto_activate_collection,
      a.travel_auto_claim_card,
    ]
    return { text: `仅领奖 ${countEnabled(claimFlags)}/6`, active: true }
  }
  const count = Math.max(1, Math.min(9, Math.floor(Number(a.travel_auto_food_count) || 1)))
  return { text: `${count}份/${count * 4}h`, active: true }
})

const petHostingSummary = computed(() => {
  const a = settings.value.automation
  const careOn = Boolean(a.pet_maturity_guard || a.pet_auto_feed || a.pet_auto_buy_food)
  const travelOn = travelSummary.value.active
  if (careOn && travelOn)
    return { text: '看护+旅行', active: true }
  if (careOn) {
    if (a.pet_maturity_guard && (a.pet_auto_feed || a.pet_auto_buy_food))
      return { text: '看护+喂食', active: true }
    return { text: a.pet_maturity_guard ? '资本模式' : '自动喂食', active: true }
  }
  return travelSummary.value
})

const ranchMarketSummary = computed(() => {
  const a = settings.value.automation
  if (a.ranch_market_budget_enabled)
    return { text: '已开启限额', active: true }
  if (a.ranch_market_all_goods)
    return { text: '全商品兑换', active: true }
  return { text: '常规兑换', active: false }
})

const ranchFriendAssistSwitches = [
  ['ranch_friend_steal', '自动偷取产物'],
  ['ranch_friend_produce', '自动帮忙生产'],
  ['ranch_friend_clean', '自动清理'],
] as const

const ranchFriendInteractSwitches = [
  ['ranch_stroke', '自动抚摸动物'],
  ['ranch_friend_mosquito', '自动放蚊子'],
] as const

const closeFriendOnlySummary = computed(() => {
  const a = settings.value.automation
  const on = countEnabled([
    a.friend_close_help_harvest,
    a.friend_close_help_plant,
    a.close_friend_auto_enabled,
  ])
  return { text: on > 0 ? `${on} 项开启` : '已关闭', active: on > 0 }
})

const fireworkLinkSummary = computed(() => {
  const fwOn = Boolean(settings.value.automation.firework_auto_enabled)
  const linkActive = hasHarvestLinkSlot.value && Boolean(props.harvestLinkSummary?.active)
  if (fwOn && linkActive)
    return { text: '烟花+联动', active: true }
  if (fwOn)
    return { text: `烟花 ${(settings.value.automation.firework_auto_gids || []).length} 人`, active: true }
  if (linkActive)
    return { text: props.harvestLinkSummary?.text || '已联动', active: true }
  return { text: '已关闭', active: false }
})

const travelPackSummary = computed(() => {
  const a = settings.value.automation
  const parts: string[] = []
  if (a.travel_auto_buy_food)
    parts.push('自动补粮')
  if (a.travel_auto_invite || a.travel_auto_join)
    parts.push('好友同游')
  if (parts.length)
    return { text: parts.join(' · '), active: true }
  const count = Math.max(1, Math.min(9, Math.floor(Number(a.travel_auto_food_count) || 1)))
  return { text: `${count} 份食物`, active: Boolean(a.travel_auto_enabled && a.travel_auto_depart !== false) }
})

const farmModules = computed<WorkbenchModule[]>(() => [
  {
    key: 'farm',
    title: '农田托管',
    subtitle: '巡田日常、施肥补购与商店自动抢购',
    icon: 'i-carbon-sprout',
    iconImg: '/nav-icons/farm-land.svg',
    tone: 'green',
    summary: farmTabSummary.value.text,
    active: farmTabSummary.value.active,
  },
  {
    key: 'social',
    title: '好友与密友',
    subtitle: '好友巡查、密友 4 级互助、烟花与大小号联动',
    icon: 'i-carbon-user-multiple',
    iconImg: '/activity-assets/friend-recall/icon.png',
    tone: 'blue',
    summary: socialTabSummary.value.text,
    active: socialTabSummary.value.active,
  },
  {
    key: 'pet',
    title: '宠物托管',
    subtitle: '资本模式看护、自动喂食补粮与宠物旅行',
    icon: 'i-carbon-compass',
    iconImg: '/activity-assets/chuanshu/petTravelDogIcon/icon_petTravel_dog_0.png',
    tone: 'teal',
    summary: petHostingSummary.value.text,
    active: petHostingSummary.value.active,
  },
])

const ranchModules = computed<WorkbenchModule[]>(() => [
  {
    key: 'ranch-farm',
    title: '牧场托管',
    subtitle: '收产补栏、闪耀动物、牧草罐头与集市兑换',
    icon: 'i-farm-barn',
    iconImg: '/nav-icons/ranch-pasture.svg',
    tone: 'green',
    summary: ranchFarmTabSummary.value.text,
    active: ranchFarmTabSummary.value.active,
  },
  {
    key: 'ranch-friends',
    title: '牧场好友',
    subtitle: '巡查好友牧场、帮忙、偷取与互动',
    icon: 'i-carbon-user-multiple',
    iconImg: '/activity-assets/friend-recall/icon.png',
    tone: 'blue',
    summary: ranchFriendSummary.value.text,
    active: ranchFriendSummary.value.active,
  },
])

const restaurantDailySummary = computed(() => {
  const on = countEnabled(restaurantDailySwitches.map(([k]) => settings.value.automation[k]))
  return { text: `${on}/${restaurantDailySwitches.length}`, active: on > 0 }
})

const restaurantRecipeStudySummary = computed(() => {
  const on = countEnabled(restaurantRecipeStudySwitches.map(([k]) => settings.value.automation[k]))
  return { text: `${on}/${restaurantRecipeStudySwitches.length}`, active: on > 0 }
})

const restaurantStaffBuildSummary = computed(() => {
  const on = countEnabled(restaurantStaffBuildSwitches.map(([k]) => settings.value.automation[k]))
  return { text: `${on}/${restaurantStaffBuildSwitches.length}`, active: on > 0 }
})

const restaurantTabSummary = computed(() => {
  const on = countEnabled([
    ...restaurantAllSwitches.map(([k]) => settings.value.automation[k]),
    settings.value.automation.restaurant_auto_buy_takeout,
  ])
  return { text: `${on}/${restaurantAllSwitches.length + 1}`, active: on > 0 }
})

const restaurantModules = computed<WorkbenchModule[]>(() => [
  {
    key: 'restaurant-core',
    title: '餐厅托管',
    subtitle: '上菜补货、任务福利、研发偷师与员工装修',
    icon: 'i-carbon-restaurant',
    iconImg: '/nav-icons/restaurant-hall.svg',
    tone: 'green',
    summary: restaurantTabSummary.value.text,
    active: restaurantTabSummary.value.active,
  },
])

const visibleModules = computed(() => (
  props.inRestaurant
    ? restaurantModules.value
    : props.inRanch
      ? ranchModules.value
      : farmModules.value
))
const activeModuleKey = computed<FarmModuleKey | RanchModuleKey | RestaurantModuleKey>({
  get: () => props.inRestaurant ? activeRestaurantModule.value : props.inRanch ? activeRanchModule.value : activeFarmModule.value,
  set: (key) => { selectModule(key) },
})

const currentModule = computed(() =>
  visibleModules.value.find(m => m.key === activeModuleKey.value) ?? visibleModules.value[0]!,
)

const railRef = useTemplateRef<HTMLElement>('railRef')
watch([activeModuleKey, () => props.inRanch, () => props.panel], async () => {
  if (props.panel !== 'automation')
    return
  await nextTick()
  const host = railRef.value
  const activeEl = host?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  if (host && activeEl && host.scrollWidth > host.clientWidth + 4)
    activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
}, { immediate: true })

function onRailKeydown(event: KeyboardEvent, index: number) {
  const list = visibleModules.value
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
    event.preventDefault()
    activeModuleKey.value = list[(index + 1) % list.length]!.key
  }
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
    event.preventDefault()
    activeModuleKey.value = list[(index - 1 + list.length) % list.length]!.key
  }
  else if (event.key === 'Home') {
    event.preventDefault()
    activeModuleKey.value = list[0]!.key
  }
  else if (event.key === 'End') {
    event.preventDefault()
    activeModuleKey.value = list[list.length - 1]!.key
  }
}
</script>

<template>
  <div class="auto-console">
    <!-- 牧场 · 养殖策略 -->
    <div v-if="inRanch && panel === 'strategy'" class="auto-ranch-strategy">
      <StrategySettingsCard
        title="养殖策略"
        description="按窝和棚的空位补栏"
        icon="i-farm-barn"
      >
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <BaseSelect v-model="settings.automation.ranch_strategy" label="补栏方式" :options="ranchStrategies" />
          <BaseSelect v-if="settings.automation.ranch_strategy === 'bag_priority'" v-model="settings.automation.ranch_bag_fallback" label="第二优先策略" :options="ranchStrategies.filter(item => item.value !== 'bag_priority')" />
          <template v-if="['preferred', 'rotation'].includes((settings.automation.ranch_strategy === 'bag_priority' ? settings.automation.ranch_bag_fallback : settings.automation.ranch_strategy) || '')">
            <p v-if="ranchAnimalOptionsLoading" class="col-span-full text-sm text-gray-500 dark:text-gray-400" role="status">
              正在读取牧场动物选项…
            </p>
            <div v-else-if="ranchAnimalOptionsError" class="col-span-full flex flex-wrap items-center gap-2">
              <p class="text-sm text-red-600 dark:text-red-400" role="alert">
                {{ ranchAnimalOptionsError }}
              </p>
              <BaseButton variant="secondary" size="sm" @click="emit('reloadAnimals')">
                重试
              </BaseButton>
            </div>
            <template v-else-if="settings.automation.ranch_strategy === 'rotation' || (settings.automation.ranch_strategy === 'bag_priority' && settings.automation.ranch_bag_fallback === 'rotation')">
              <label class="base-field">
                <span class="base-field__label">窝 · 轮养顺序</span>
                <NSelect v-model:value="settings.automation.ranch_coop_rotation" :options="ranchAnimalOptions.filter(animal => animal.kind === '窝')" multiple filterable placeholder="按顺序选择动物" />
              </label>
              <label class="base-field">
                <span class="base-field__label">棚 · 轮养顺序</span>
                <NSelect v-model:value="settings.automation.ranch_shed_rotation" :options="ranchAnimalOptions.filter(animal => animal.kind === '棚')" multiple filterable placeholder="按顺序选择动物" />
              </label>
            </template>
            <template v-else>
              <BaseSelect v-model="settings.automation.ranch_coop_animal" label="窝 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '窝')]" />
              <BaseSelect v-model="settings.automation.ranch_shed_animal" label="棚 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '棚')]" />
            </template>
          </template>
        </div>
        <RanchCubPriority
          v-if="settings.automation.ranch_strategy === 'bag_priority'"
          v-model="settings.automation"
          :account-id="accountId"
          :connected="connected"
          class="mt-4"
        />
      </StrategySettingsCard>
    </div>

    <!-- 自动控制工作台：精简大类切换 + 规整纵向对齐分区卡 -->
    <div v-else class="auto-workbench">
      <div class="auto-toolbar">
        <div class="auto-nav-scroll">
          <nav
            ref="railRef"
            v-liquid-pill="'999px'"
            class="auto-nav segmented-pill"
            role="tablist"
            aria-label="自动控制分类"
          >
            <button
              v-for="(mod, idx) in visibleModules"
              :id="`auto-tab-${mod.key}`"
              :key="mod.key"
              type="button"
              role="tab"
              class="auto-nav__item"
              :class="{ 'is-active': activeModuleKey === mod.key }"
              :aria-selected="activeModuleKey === mod.key"
              :tabindex="activeModuleKey === mod.key ? 0 : -1"
              :aria-controls="`auto-panel-${mod.key}`"
              @click="activeModuleKey = mod.key"
              @keydown="onRailKeydown($event, idx)"
            >
              <img :src="mod.iconImg" alt="" width="17" height="17" class="auto-nav__icon" aria-hidden="true">
              <span class="auto-nav__title">{{ mod.title }}</span>
              <span class="auto-nav__count" :class="{ 'is-active': mod.active }">{{ mod.summary }}</span>
            </button>
          </nav>
        </div>

        <div class="auto-toolbar__right">
          <section class="master-dock" :aria-label="`${currentSpaceLabel}自动化一键总开关`">
            <div class="master-dock__head">
              <span class="i-carbon-power text-sm text-[var(--ui-muted)]" aria-hidden="true" />
              <span class="master-dock__title">一键总开关</span>
              <span class="master-dock__state" :class="{ 'is-on': masterState.anyEnabled }">
                {{ masterState.anyEnabled ? `已开 ${masterState.enabledCount}` : '已全关' }}
              </span>
            </div>
            <BaseButton
              size="sm"
              :variant="masterState.anyEnabled ? 'secondary' : 'primary'"
              :disabled="saving"
              @click="onMasterSwitchToggle"
            >
              {{ masterState.anyEnabled ? '一键全关' : (hasMasterSnapshot ? '一键恢复' : '一键开启') }}
            </BaseButton>
          </section>

          <div v-if="$slots['rail-footer']" class="auto-toolbar__pause">
            <slot name="rail-footer" />
          </div>
        </div>
      </div>

      <div
        :id="`auto-panel-${currentModule.key}`"
        role="tabpanel"
        :aria-labelledby="`auto-tab-${currentModule.key}`"
        class="auto-grid-3"
      >
        <!-- ==================== 餐厅模块（与农牧场完全统一的 3 列均衡卡片） ==================== -->
        <template v-if="inRestaurant">
          <!-- 列 1：日常经营 -->
          <section class="auto-section farm-card">
            <header class="auto-section__head">
              <div class="auto-section__identity">
                <span class="auto-card__icon auto-card__icon--green" aria-hidden="true">
                  <span class="i-carbon-restaurant" />
                </span>
                <h4 class="auto-section__title">日常经营</h4>
              </div>
              <span class="auto-pill" :class="{ 'is-active': restaurantDailySummary.active }">
                {{ restaurantDailySummary.text }}
              </span>
            </header>
            <div class="auto-section__body">
              <section class="auto-group auto-group--first">
                <div class="auto-group__title">餐槽、外卖与领奖</div>
                <div class="auto-toggle-stack">
                  <div v-for="[key, label] in restaurantDailySwitches" :key="key" class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation[key]" :label="label" />
                  </div>
                </div>
                <div class="auto-subcard">
                  <div class="auto-switch-item">
                    <BaseSwitch
                      v-model="settings.automation.restaurant_auto_buy_takeout"
                      label="自动购买外卖道具"
                    />
                  </div>
                  <div class="auto-inline-field" :class="{ 'is-dimmed': !settings.automation.restaurant_auto_buy_takeout }">
                    <div class="auto-toggle-stack">
                      <div class="auto-switch-item">
                        <BaseSwitch
                          v-model="settings.automation.restaurant_auto_buy_takeout_voucher"
                          :disabled="!settings.automation.restaurant_auto_buy_takeout"
                          label="用厨神券买小份外卖"
                        />
                      </div>
                      <div class="auto-switch-item">
                        <BaseSwitch
                          v-model="settings.automation.restaurant_auto_buy_takeout_diamond"
                          :disabled="!settings.automation.restaurant_auto_buy_takeout"
                          label="用钻石买大/中/小份外卖"
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <p class="auto-meta">
                  选菜策略、金币预算、外卖每日限额与补货阈值在「策略设置」中调整；限时餐厅活动自动领奖请在「餐厅活动」对应详情页顶部开启。
                </p>
              </section>
            </div>
          </section>

          <!-- 列 2：菜谱与偷师 -->
          <section class="auto-section farm-card">
            <header class="auto-section__head">
              <div class="auto-section__identity">
                <span class="auto-card__icon auto-card__icon--blue" aria-hidden="true">
                  <span class="i-carbon-chemistry" />
                </span>
                <h4 class="auto-section__title">菜谱与偷师</h4>
              </div>
              <span class="auto-pill" :class="{ 'is-active': restaurantRecipeStudySummary.active }">
                {{ restaurantRecipeStudySummary.text }}
              </span>
            </header>
            <div class="auto-section__body">
              <section class="auto-group auto-group--first">
                <div class="auto-group__title">研发与偷师</div>
                <div class="auto-toggle-stack">
                  <div v-for="[key, label] in restaurantResearchStudySwitches" :key="key" class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation[key]" :label="label" />
                  </div>
                </div>
              </section>

              <section class="auto-group">
                <div class="auto-group__title">好友互动与送花</div>
                <div class="auto-toggle-stack">
                  <div v-for="[key, label] in restaurantSocialSwitches" :key="key" class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation[key]" :label="label" />
                  </div>
                </div>
                <div class="auto-subcard">
                  <div class="auto-switch-item">
                    <BaseSwitch
                      v-model="settings.automation.restaurant_auto_send_flower"
                      label="自动给指定好友餐厅送鲜花（上限自动跳过）"
                    />
                  </div>
                  <div class="auto-inline-field" :class="{ 'is-dimmed': !settings.automation.restaurant_auto_send_flower }">
                    <BaseInput
                      :model-value="restaurantFlowerGidsText"
                      :disabled="!settings.automation.restaurant_auto_send_flower"
                      label="指定送花好友 GID"
                      placeholder="多个好友 GID 用逗号或空格分隔（如 10001, 10002）"
                      @update:model-value="updateRestaurantFlowerGids"
                    />
                    <p class="auto-meta mt-1">
                      已配置 <strong>{{ restaurantFlowerTargetCount }}</strong> 位好友 · 消耗大麦/满堂红/彩蝶迎宾，满上限当日跳过。
                    </p>
                  </div>
                </div>
              </section>
            </div>
          </section>

          <!-- 列 3：员工与装修 -->
          <section class="auto-section farm-card">
            <header class="auto-section__head">
              <div class="auto-section__identity">
                <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
                  <span class="i-carbon-events" />
                </span>
                <h4 class="auto-section__title">员工与装修</h4>
              </div>
              <span class="auto-pill" :class="{ 'is-active': restaurantStaffBuildSummary.active }">
                {{ restaurantStaffBuildSummary.text }}
              </span>
            </header>
            <div class="auto-section__body">
              <section class="auto-group auto-group--first">
                <div class="auto-group__title">兼职工资与建设推进</div>
                <div class="auto-toggle-stack">
                  <div v-for="[key, label] in restaurantStaffBuildSwitches" :key="key" class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation[key]" :label="label" />
                  </div>
                </div>
              </section>
            </div>
          </section>
        </template>

        <!-- ==================== 牧场模块（2 类：牧场托管 / 牧场好友，均采用 3 列均衡卡片） ==================== -->
        <template v-else-if="inRanch">
          <template v-if="activeRanchModule === 'ranch-farm'">
            <!-- 列 1：日常牧场 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--green" aria-hidden="true">
                    <span class="i-farm-barn" />
                  </span>
                  <h4 class="auto-section__title">日常牧场</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': ranchCoreSummary.active }">
                  {{ ranchCoreSummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">收产与补栏</div>
                  <div class="auto-toggle-grid">
                    <div v-for="[key, label] in ranchCoreProduceSwitches" :key="key" class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation[key]" :label="label" />
                    </div>
                  </div>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">任务与福利</div>
                  <div class="auto-toggle-grid">
                    <div v-for="[key, label] in ranchCoreBenefitSwitches" :key="key" class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation[key]" :label="label" />
                    </div>
                  </div>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">闪耀动物</div>
                  <div class="auto-toggle-grid">
                    <div v-for="[key, label] in ranchCoreShineSwitches" :key="key" class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation[key]" :label="label" />
                    </div>
                  </div>
                </section>
              </div>
            </section>

            <!-- 列 2：牧草与罐头 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
                    <span class="i-carbon-chemistry" />
                  </span>
                  <h4 class="auto-section__title">牧草与罐头</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': ranchSupplySummary.active }">
                  {{ ranchSupplySummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">牧草与化肥</div>
                  <div class="auto-toggle-grid">
                    <div v-for="[key, label] in ranchSupplySwitches" :key="key" class="auto-switch-item">
                      <BaseSwitch
                        v-model="settings.automation[key]"
                        :label="label"
                        :disabled="key === 'ranch_grass_buy' && !settings.automation.ranch_grass"
                        @update:model-value="onRanchSupplyToggle(key, $event)"
                      />
                    </div>
                  </div>
                  <div class="auto-field-row" :class="{ 'is-dimmed': !settings.automation.ranch_grass }">
                    <BaseInput
                      v-model.number="settings.automation.ranch_grass_threshold_percent"
                      label="牧草余量不超过（%）时补充"
                      type="number"
                      :disabled="!settings.automation.ranch_grass"
                      min="1"
                      max="100"
                      step="1"
                    />
                  </div>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">罐头喂养</div>
                  <div class="auto-pair-grid">
                    <div v-for="[key, label, stageKey] in ranchFeedSwitches" :key="key" class="auto-parent-block">
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.automation[key]" :label="label" />
                      </div>
                      <div class="auto-inline-field" :class="{ 'is-dimmed': !settings.automation[key] }">
                        <BaseSelect
                          v-model="settings.automation[stageKey]"
                          :label="`${label}时机`"
                          :aria-label="`${label}时机`"
                          :disabled="!settings.automation[key]"
                          :options="ranchFeedStages"
                        />
                      </div>
                    </div>
                  </div>
                </section>

                <section class="auto-group">
                  <RanchConsumptionSettings v-model="settings.automation" embedded section="cans" />
                </section>
              </div>
            </section>

            <!-- 列 3：集市兑换与预算 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--violet" aria-hidden="true">
                    <span class="i-carbon-shopping-cart" />
                  </span>
                  <h4 class="auto-section__title">集市兑换与预算</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': ranchMarketSummary.active }">
                  {{ ranchMarketSummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <RanchConsumptionSettings v-model="settings.automation" embedded section="market" />
              </div>
            </section>
          </template>

          <template v-else-if="activeRanchModule === 'ranch-friends'">
            <!-- 列 1：巡查总控 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--blue" aria-hidden="true">
                    <span class="i-carbon-user-multiple" />
                  </span>
                  <h4 class="auto-section__title">巡查总控</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': ranchFriendSummary.active }">
                  {{ ranchFriendSummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-switch-item">
                    <BaseSwitch v-model="ranchFriendsEnabled" label="自动巡查好友牧场" />
                  </div>
                  <p class="auto-meta">
                    关闭后将暂停好友牧场的偷取、帮忙、清理、抚摸与放蚊子等所有自动互动；巡查间隔可在「策略设置」中调整。
                  </p>
                </section>
              </div>
            </section>

            <!-- 列 2：互助与收益 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--green" aria-hidden="true">
                    <span class="i-carbon-sprout" />
                  </span>
                  <h4 class="auto-section__title">互助与收益</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': ranchFriendsEnabled && countEnabled(ranchFriendAssistSwitches.map(([k]) => settings.automation[k])) > 0 }">
                  {{ countEnabled(ranchFriendAssistSwitches.map(([k]) => settings.automation[k])) }}/{{ ranchFriendAssistSwitches.length }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first" :class="{ 'is-dimmed': !ranchFriendsEnabled }">
                  <div class="auto-toggle-stack">
                    <div v-for="[key, label] in ranchFriendAssistSwitches" :key="key" class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation[key]" :label="label" :disabled="!ranchFriendsEnabled" />
                    </div>
                  </div>
                </section>
              </div>
            </section>

            <!-- 列 3：互动与抚摸 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
                    <span class="i-carbon-favorite" />
                  </span>
                  <h4 class="auto-section__title">互动与抚摸</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': ranchFriendsEnabled && countEnabled(ranchFriendInteractSwitches.map(([k]) => settings.automation[k])) > 0 }">
                  {{ countEnabled(ranchFriendInteractSwitches.map(([k]) => settings.automation[k])) }}/{{ ranchFriendInteractSwitches.length }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first" :class="{ 'is-dimmed': !ranchFriendsEnabled }">
                  <div class="auto-toggle-stack">
                    <div v-for="[key, label] in ranchFriendInteractSwitches" :key="key" class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation[key]" :label="label" :disabled="!ranchFriendsEnabled" />
                    </div>
                  </div>
                  <p class="auto-meta">
                    每日抚摸按好友牧场等级从高到低依次顺延，次日 00:00 重新从最高等级好友开始。
                  </p>
                </section>
              </div>
            </section>
          </template>
        </template>

        <!-- ==================== 农场模块（3 类：农田托管 / 好友与密友 / 宠物托管，均采用 3 列均衡卡片） ==================== -->
        <template v-else>
          <!-- 1. 农田托管：日常农田 | 施肥管理 | 商店自动抢购 -->
          <template v-if="activeFarmModule === 'farm'">
            <!-- 列 1：日常农田 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--green" aria-hidden="true">
                    <span class="i-carbon-sprout" />
                  </span>
                  <h4 class="auto-section__title">日常农田</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': farmDailySummary.active }">
                  {{ farmDailySummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">巡田与种植</div>
                  <div class="auto-toggle-grid">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm" label="自动种植收获" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm_push" label="推送触发巡田" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm_growth_task_planting" label="成长任务优先种植" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm_harvest_tiangong" label="自动收获天工作物" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.skip_own_weed_bug" label="巡田时跳过一键务农" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm_auto_clean_interaction_items" label="自动清理场上互动道具" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm_auto_ignite_fireworks" label="自动点燃自家农场烟花" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.land_upgrade" label="自动升级土地" />
                    </div>
                  </div>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">任务与收集</div>
                  <div class="auto-toggle-grid">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.task" label="自动做任务" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.solar_auto_claim" label="自动领取节令与季度奖励" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.solar_auto_answer" label="节令自动答题" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm_auto_illustrated" label="自动领取图鉴奖励" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.farm_auto_collection_rewards" label="自动领取藏品奖励" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.activity_deadline_notify" label="活动截止前一天提醒" />
                    </div>
                  </div>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">产出与日报</div>
                  <div class="auto-toggle-grid">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.sell" label="自动卖果实" />
                    </div>
                    <div class="auto-switch-item" :class="{ 'is-dimmed': !settings.automation.sell }">
                      <BaseSwitch
                        v-model="settings.automation.sell_gold_fruits"
                        label="同时出售黄金果实"
                        :disabled="!settings.automation.sell"
                      />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_gift" label="自动填充化肥" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.open_companion_gift" label="自动打开同气连枝礼包" />
                    </div>
                  </div>
                  <div class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation.daily_report" label="发送运行日报" />
                  </div>
                  <div class="auto-field-row">
                    <HourInput
                      v-model="settings.emailClaimHour"
                      class="w-full"
                      label="自动邮箱领取（时）"
                      help="默认 10 时，每天检查一次；0 时为午夜。"
                    />
                    <div class="auto-inline-field" :class="{ 'is-dimmed': !settings.automation.daily_report }">
                      <BaseInput
                        v-model.number="settings.automation.daily_report_hour"
                        type="number"
                        :disabled="!settings.automation.daily_report"
                        :min="0"
                        :max="23"
                        label="日报发送时间（时）"
                      />
                    </div>
                  </div>
                </section>
              </div>
            </section>

            <!-- 列 2：施肥管理 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
                    <span class="i-carbon-chemistry" />
                  </span>
                  <h4 class="auto-section__title">施肥管理</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': (settings.automation.fertilizer ?? 'none') !== 'none' }">
                  {{ currentFertilizerLabel || '不施肥' }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">施肥策略</div>
                  <div class="auto-field-row">
                    <BaseSelect v-model="settings.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
                    <div class="auto-inline-field" :class="{ 'is-dimmed': !ripeningEnabled }">
                      <BaseInput
                        v-model.number="settings.automation.fertilizer_smart_seconds"
                        :label="`快成熟催熟秒数（${ripeningFertilizerLabel}）`"
                        type="number"
                        :disabled="!ripeningEnabled"
                        min="30"
                        max="3600"
                      />
                    </div>
                  </div>
                  <div class="auto-checks-block">
                    <div class="auto-drawer__title">适用土地类型</div>
                    <NCheckboxGroup v-model:value="settings.automation.fertilizer_land_types">
                      <div class="auto-land-checks">
                        <NCheckbox
                          v-for="option in fertilizerLandTypeOptions"
                          :key="option.value"
                          :value="option.value"
                        >
                          {{ option.label }}
                        </NCheckbox>
                      </div>
                    </NCheckboxGroup>
                  </div>
                  <div class="auto-toggle-grid">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_multi_season" label="多季补肥" :disabled="ripeningOnly" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.show_manual_fertilizer" label="显示手动施肥按钮" />
                    </div>
                  </div>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">自动补购</div>
                  <div class="auto-subcard">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" label="自动购买有机化肥" />
                    </div>
                    <div class="auto-field-row" :class="{ 'is-dimmed': !settings.automation.fertilizer_buy_organic }">
                      <BaseInput v-model.number="settings.fertilizerBuyOrganicCount" label="购买数量" type="number" :disabled="!settings.automation.fertilizer_buy_organic" min="1" max="10000" />
                      <BaseInput v-model.number="settings.fertilizerBuyOrganicThresholdHours" label="触发阈值（小时）" type="number" :disabled="!settings.automation.fertilizer_buy_organic" min="1" max="990" />
                    </div>
                  </div>

                  <div class="auto-subcard">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" label="自动购买无机化肥" />
                    </div>
                    <div class="auto-field-row" :class="{ 'is-dimmed': !settings.automation.fertilizer_buy_normal }">
                      <BaseInput v-model.number="settings.fertilizerBuyNormalCount" label="购买数量" type="number" :disabled="!settings.automation.fertilizer_buy_normal" min="1" max="10000" />
                      <BaseInput v-model.number="settings.fertilizerBuyNormalThresholdHours" label="触发阈值（小时）" type="number" :disabled="!settings.automation.fertilizer_buy_normal" min="1" max="990" />
                    </div>
                  </div>

                  <div class="auto-inline-field" :class="{ 'is-dimmed': !settings.automation.fertilizer_buy_organic && !settings.automation.fertilizer_buy_normal }">
                    <BaseInput
                      v-model.number="settings.fertilizerBuyCheckIntervalMinutes"
                      label="补购检测间隔（分钟）"
                      type="number"
                      :disabled="!settings.automation.fertilizer_buy_organic && !settings.automation.fertilizer_buy_normal"
                      min="1"
                      max="1440"
                    />
                  </div>
                </section>
              </div>
            </section>

            <!-- 列 3：商店自动抢购 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--violet" aria-hidden="true">
                    <span class="i-carbon-store" />
                  </span>
                  <h4 class="auto-section__title">商店自动抢购</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': shopsSummary.active }">
                  {{ shopsSummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">
                    <span class="i-carbon-store mr-1 align-text-bottom" aria-hidden="true" />神秘商人
                  </div>
                  <div class="auto-toggle-grid auto-toggle-grid--triple">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" label="自动购买" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.mystery_shop_arrival_notify" label="到货提醒" />
                    </div>
                    <div class="auto-switch-item" :class="{ 'is-dimmed': !settings.automation.mystery_shop_auto_buy }">
                      <BaseSwitch
                        v-model="settings.automation.mystery_shop_purchase_notify"
                        label="购买提醒"
                        :disabled="!settings.automation.mystery_shop_auto_buy"
                      />
                    </div>
                  </div>

                  <div class="auto-config-stack" :class="{ 'is-dimmed': !settings.automation.mystery_shop_auto_buy }">
                    <div class="auto-checks-block">
                      <div class="auto-drawer__title">商品类型</div>
                      <NCheckboxGroup v-model:value="mysteryShopBuyTypes" :disabled="!settings.automation.mystery_shop_auto_buy">
                        <div class="auto-land-checks">
                          <NCheckbox v-for="option in MYSTERY_SHOP_BUY_TYPE_OPTIONS" :key="option.value" :value="option.value">
                            {{ option.label }}
                          </NCheckbox>
                        </div>
                      </NCheckboxGroup>
                    </div>

                    <div class="auto-checks-block" :class="{ 'is-dimmed': !mysteryShopBuyTypes.includes('seed') }">
                      <div class="auto-drawer__title">种子星级筛选</div>
                      <NCheckboxGroup v-model:value="mysteryShopSeedTiers" :disabled="!settings.automation.mystery_shop_auto_buy || !mysteryShopBuyTypes.includes('seed')">
                        <div class="auto-land-checks">
                          <NCheckbox v-for="tier in MYSTERY_SHOP_SEED_TIER_OPTIONS" :key="tier.value" :value="tier.value">
                            {{ tier.label }}
                          </NCheckbox>
                        </div>
                      </NCheckboxGroup>
                    </div>

                    <div class="auto-inline-field" :class="{ 'is-dimmed': !mysteryShopBuyTypes.includes('seed') }">
                      <BaseInput
                        :model-value="mysteryShopSeedIdsText"
                        label="指定种子 ID（可选，逗号或空格分隔）"
                        autocomplete="off"
                        :spellcheck="false"
                        :disabled="!settings.automation.mystery_shop_auto_buy || !mysteryShopBuyTypes.includes('seed')"
                        placeholder="例如：20017, 29007…"
                        @update:model-value="updateMysteryShopSeedIds"
                      />
                    </div>

                    <div class="auto-currency-row">
                      <span class="auto-drawer__title">允许货币</span>
                      <div class="auto-currency-pills">
                        <button
                          v-for="item in mysteryCurrencyOptions"
                          :key="item.key"
                          type="button"
                          class="auto-currency-pill"
                          :class="{ 'is-active': !!settings.automation[item.key] }"
                          :disabled="!settings.automation.mystery_shop_auto_buy"
                          :aria-pressed="!!settings.automation[item.key]"
                          @click="settings.automation[item.key] = !settings.automation[item.key]"
                        >
                          <span :class="settings.automation[item.key] ? 'i-carbon-checkmark' : 'i-carbon-add'" aria-hidden="true" />
                          {{ item.label }}
                        </button>
                      </div>
                    </div>

                    <p class="auto-meta">
                      {{ mysteryShopSummary }}
                    </p>
                  </div>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">
                    <span class="i-carbon-gem mr-1 align-text-bottom" aria-hidden="true" />稀有商店
                  </div>
                  <div class="auto-toggle-grid">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.rare_shop_auto_buy" label="自动购买（金币）" />
                    </div>
                    <div class="auto-switch-item" :class="{ 'is-dimmed': !settings.automation.rare_shop_auto_buy }">
                      <BaseSwitch
                        v-model="settings.automation.rare_shop_only_uncollected"
                        label="仅购超变待解锁种子"
                        :disabled="!settings.automation.rare_shop_auto_buy"
                      />
                    </div>
                  </div>
                  <div class="auto-inline-field" :class="{ 'is-dimmed': !settings.automation.rare_shop_auto_buy }">
                    <BaseInput
                      v-model.number="settings.automation.rare_shop_daily_gold"
                      type="number"
                      inputmode="numeric"
                      :disabled="!settings.automation.rare_shop_auto_buy"
                      :min="0"
                      :max="1000000000"
                      label="每日金币预算（0 不限制）"
                    />
                  </div>
                  <p class="auto-meta">
                    仅消耗金币抢购稀有商店种子；开启“仅购超变待解锁种子”可避免重复购入已收集品种。
                  </p>
                </section>
              </div>
            </section>
          </template>

          <!-- 2. 好友与密友：好友巡查与申请 | 密友互助与自动化 | 烟花与大小号联动 -->
          <template v-else-if="activeFarmModule === 'social'">
            <!-- 列 1：好友巡查与申请 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--blue" aria-hidden="true">
                    <span class="i-carbon-user-multiple" />
                  </span>
                  <h4 class="auto-section__title">好友巡查与申请</h4>
                </div>
                <span
                  class="auto-pill"
                  :class="{ 'is-active': countEnabled([settings.automation.friend_steal, settings.automation.friend_help, settings.automation.friend_bad, settings.automation.friend_auto_accept]) > 0 }"
                >
                  {{ countEnabled([settings.automation.friend_steal, settings.automation.friend_help, settings.automation.friend_bad, settings.automation.friend_help_protect_dog_only, settings.automation.friend_help_exp_limit, settings.automation.friend_help_protect_dog_ignore_exp_limit, settings.automation.friend_auto_accept]) }}/7
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">巡查行为</div>
                  <div class="auto-toggle-grid">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_steal" label="自动偷菜" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_help" label="自动帮忙" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_bad" label="自动捣乱" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_help_protect_dog_only" label="只帮护主犬好友" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_help_exp_limit" label="经验满不帮忙" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_help_protect_dog_ignore_exp_limit" label="护主犬经验满仍帮忙" />
                    </div>
                  </div>
                  <p class="auto-meta">
                    偷菜静默时段、黑名单与号池分组可在「策略设置」及「好友互动」页管理。
                  </p>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">好友申请</div>
                  <div class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation.friend_auto_accept" label="自动通过好友申请" />
                  </div>
                  <div class="auto-config-stack" :class="{ 'is-dimmed': !settings.automation.friend_auto_accept }">
                    <div class="auto-toggle-grid">
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.autoAcceptRequireOwnLevel" label="不低于自己等级" :disabled="!settings.automation.friend_auto_accept" />
                      </div>
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.autoAcceptHarvestStealEnabled" label="开启收偷比过滤（默认 8:1）" :disabled="!settings.automation.friend_auto_accept" />
                      </div>
                    </div>
                    <div class="auto-field-row">
                      <BaseInput v-model.number="settings.autoAcceptFriendMinLevel" label="好友最低等级（0 不限）" type="number" :disabled="!settings.automation.friend_auto_accept" min="0" max="200" />
                      <div class="auto-ratio-field" :class="{ 'is-dimmed': !settings.autoAcceptHarvestStealEnabled }">
                        <span class="auto-drawer__title">收偷比阈值</span>
                        <div class="auto-ratio-pair">
                          <BaseInput
                            v-model.number="settings.autoAcceptHarvestStealHarvest"
                            label="收获"
                            type="number"
                            :disabled="!settings.automation.friend_auto_accept || !settings.autoAcceptHarvestStealEnabled"
                            min="0"
                            max="9999"
                            class="auto-ratio-input"
                          />
                          <span class="auto-ratio-sep" aria-hidden="true">:</span>
                          <BaseInput
                            v-model.number="settings.autoAcceptHarvestStealSteal"
                            label="偷菜"
                            type="number"
                            :disabled="!settings.automation.friend_auto_accept || !settings.autoAcceptHarvestStealEnabled"
                            min="1"
                            max="9999"
                            class="auto-ratio-input"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </section>

            <!-- 列 2：密友互助与自动化 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
                    <span class="i-carbon-favorite" />
                  </span>
                  <h4 class="auto-section__title">密友互助与自动化</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': closeFriendOnlySummary.active }">
                  {{ closeFriendOnlySummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">密友 4 级互助</div>
                  <div class="auto-toggle-grid">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_close_help_harvest" label="密友 4 级自动帮收" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.friend_close_help_plant" label="密友 4 级自动帮种（背包）" />
                    </div>
                  </div>
                  <p class="auto-meta">
                    好友巡查时自动识别已达 4 级的密友，成熟可帮收，空地将优先使用背包种子代种。
                  </p>
                </section>

                <section class="auto-group">
                  <div class="auto-group__title">密友自动化</div>
                  <div class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation.close_friend_auto_enabled" label="开启密友自动化" />
                  </div>
                  <div class="auto-config-stack" :class="{ 'is-dimmed': !settings.automation.close_friend_auto_enabled }">
                    <div class="auto-toggle-grid">
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.automation.close_friend_auto_claim_reward" label="自动领取密友奖励" :disabled="!settings.automation.close_friend_auto_enabled" />
                      </div>
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.automation.close_friend_auto_place_item" label="向选定好友放互动道具" :disabled="!settings.automation.close_friend_auto_enabled" />
                      </div>
                    </div>
                    <div class="auto-inline-field" :class="{ 'is-dimmed': !settings.automation.close_friend_auto_place_item }">
                      <BaseInput
                        :model-value="closeFriendGidsText"
                        label="指定好友 GID"
                        autocomplete="off"
                        :spellcheck="false"
                        :disabled="!settings.automation.close_friend_auto_enabled || !settings.automation.close_friend_auto_place_item"
                        placeholder="输入好友 GID，逗号或空格分隔…"
                        @update:model-value="updateCloseFriendGids"
                      />
                    </div>
                    <div class="auto-field-row">
                      <BaseInput
                        v-model.number="settings.automation.close_friend_auto_interval_minutes"
                        label="巡查间隔（分钟）"
                        type="number"
                        inputmode="numeric"
                        :disabled="!settings.automation.close_friend_auto_enabled"
                        :min="5"
                        :max="1440"
                      />
                      <BaseSelect
                        v-model="settings.automation.close_friend_auto_item_id"
                        label="使用互动道具"
                        :disabled="!settings.automation.close_friend_auto_enabled || !settings.automation.close_friend_auto_place_item"
                        :options="closeFriendItemOptions"
                      />
                      <BaseInput
                        v-model.number="settings.automation.close_friend_auto_daily_limit"
                        label="每日上限（0 不限）"
                        type="number"
                        inputmode="numeric"
                        :disabled="!settings.automation.close_friend_auto_enabled || !settings.automation.close_friend_auto_place_item"
                        :min="0"
                        :max="50"
                      />
                      <BaseInput
                        v-model.number="settings.automation.close_friend_auto_reserve"
                        label="库存保留（个）"
                        type="number"
                        inputmode="numeric"
                        :disabled="!settings.automation.close_friend_auto_enabled || !settings.automation.close_friend_auto_place_item"
                        :min="0"
                      />
                    </div>
                    <p class="auto-meta">
                      已选定 <strong>{{ closeFriendTargetCount }}</strong> 位好友，校验本周亲密度额度与库存保留；留空 GID 时不放道具。
                    </p>
                  </div>
                </section>
              </div>
            </section>

            <!-- 列 3：烟花与大小号联动 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--blue" aria-hidden="true">
                    <span class="i-carbon-connection-signal" />
                  </span>
                  <h4 class="auto-section__title">{{ hasHarvestLinkSlot ? '烟花与大小号联动' : '烟花互动' }}</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': fireworkLinkSummary.active }">
                  {{ fireworkLinkSummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <section class="auto-group auto-group--first">
                  <div class="auto-group__title">烟花互动</div>
                  <FireworkSettings v-model="settings.automation" embedded />
                </section>

                <section v-if="hasHarvestLinkSlot" class="auto-group">
                  <div class="auto-group__title">大小号联动</div>
                  <slot name="harvest-link" />
                </section>
              </div>
            </section>
          </template>

          <!-- 3. 宠物托管：看护与喂食 | 旅行总控与出游 | 携带物资与同游 -->
          <template v-else-if="activeFarmModule === 'pet'">
            <!-- 列 1：宠物看护与自动喂食 -->
            <PetCareAutoSettings
              v-model="settings.automation"
              :account-id="accountId"
              :connected="connected"
            />

            <!-- 列 2：旅行总控与出游 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--teal" aria-hidden="true">
                    <span class="i-carbon-compass" />
                  </span>
                  <h4 class="auto-section__title">旅行总控与出游</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': travelSummary.active }">
                  {{ travelSummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <TravelAutoSettings
                  v-model="settings.automation"
                  section="core"
                  :account-id="accountId"
                  :connected="connected"
                />
              </div>
            </section>

            <!-- 列 3：携带物资与同游 -->
            <section class="auto-section farm-card">
              <header class="auto-section__head">
                <div class="auto-section__identity">
                  <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
                    <span class="i-carbon-gift" />
                  </span>
                  <h4 class="auto-section__title">携带物资与同游</h4>
                </div>
                <span class="auto-pill" :class="{ 'is-active': travelPackSummary.active }">
                  {{ travelPackSummary.text }}
                </span>
              </header>
              <div class="auto-section__body">
                <TravelAutoSettings
                  v-model="settings.automation"
                  section="pack"
                  :account-id="accountId"
                  :connected="connected"
                />
              </div>
            </section>
          </template>
        </template>
      </div>
    </div>

    <SettingsSaveBar v-if="!hideSave">
      <BaseButton
        v-if="canSaveAll"
        variant="secondary"
        size="md"
        :loading="savingAll"
        :disabled="saving || savingAll"
        @click="emit('saveAll')"
      >
        保存到所有账号
      </BaseButton>
      <BaseButton variant="primary" size="md" :loading="saving" @click="emit('save')">
        保存自动控制
      </BaseButton>
    </SettingsSaveBar>
  </div>
</template>

<style scoped>
.auto-console {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.auto-ranch-strategy {
  min-width: 0;
}

.auto-workbench {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

/* ==================== 顶部精简大类栏 + 右侧定时暂停条 ==================== */
.auto-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px 14px;
  min-width: 0;
}

.auto-nav-scroll {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}

.auto-nav-scroll::-webkit-scrollbar {
  display: none;
}

.auto-nav {
  display: inline-flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 3px;
}

.auto-nav__item {
  height: 34px !important;
  padding: 0 14px !important;
  gap: 6px !important;
}

.auto-nav__icon {
  width: 17px;
  height: 17px;
  flex: none;
  object-fit: contain;
}

.auto-nav__title {
  font-size: 13px;
  font-weight: var(--fw-600);
  white-space: nowrap;
}

.auto-nav__count {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
  white-space: nowrap;
}

.auto-nav__count.is-active {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.auto-toolbar__right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  flex: 0 1 auto;
  min-width: 0;
}

.master-dock {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 5px 10px 5px 12px;
  min-height: 44px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--glass-card);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}

.master-dock__head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.master-dock__title {
  font-size: 12.5px;
  font-weight: var(--fw-600);
  color: var(--ui-ink);
  white-space: nowrap;
}

.master-dock__state {
  margin-left: 2px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.master-dock__state.is-on {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.auto-toolbar__pause {
  flex: 0 1 auto;
  min-width: 0;
}

.auto-toolbar__pause :deep(.pause-dock) {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 5px 10px 5px 12px;
  min-height: 44px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--glass-card);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}

.auto-toolbar__pause :deep(.pause-dock__head) {
  gap: 6px;
}

.auto-toolbar__pause :deep(.pause-dock__state) {
  margin-left: 2px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
}

.auto-toolbar__pause :deep(.pause-dock__picker) {
  flex-basis: 100%;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
}

.auto-toolbar__pause :deep(.pause-dock__picker > :first-child) {
  flex: 1 1 200px;
}

.auto-toolbar__pause :deep(.pause-dock__picker > :last-child) {
  width: auto !important;
  flex: none;
}

/* ==================== 三列均衡卡片网格（与账户安全页保持同一响应体系） ==================== */
.auto-grid-3 {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
  min-width: 0;
}

@media (min-width: 1024px) {
  .auto-grid-3 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .auto-grid-3 > :nth-child(3):last-child {
    grid-column: 1 / -1;
  }
}

@media (min-width: 1200px) {
  .auto-grid-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .auto-grid-3 > :nth-child(3):last-child {
    grid-column: auto;
  }
}

.auto-section {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  padding: 16px 18px 18px;
  border-radius: var(--ui-radius-card);
  container-type: inline-size;
}

.auto-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}

.auto-section__identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.auto-section__title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--fw-650);
  letter-spacing: -0.2px;
  line-height: 1.3;
  color: var(--ui-ink);
}

.auto-section__body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  padding-top: 12px;
  min-width: 0;
}

.auto-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 0;
  border-top: 1px solid var(--ui-border);
  min-width: 0;
  transition: opacity 0.16s ease;
}

.auto-group--first {
  padding-top: 2px;
  border-top: none;
}

.auto-group:last-child {
  padding-bottom: 0;
}

.auto-group__title {
  font-size: 12.5px;
  font-weight: var(--fw-650);
  color: var(--ui-muted);
  line-height: 1.3;
}

.auto-config-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  transition: opacity 0.16s ease;
}

.auto-subcard {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ui-surface-soft) 55%, transparent);
  min-width: 0;
}

.auto-inline-field {
  min-width: 0;
  transition: opacity 0.16s ease;
}

.is-dimmed {
  opacity: 0.52;
}

/* 列内自适应 2 列开关网格，窄容器自动转 1 列，填满列宽无冗余留白 */
.auto-toggle-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 10px;
}

.auto-toggle-grid--triple {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.auto-toggle-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.auto-pair-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 10px 12px;
}

.auto-switch-item {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 38px;
  min-width: 0;
  padding: 6px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
  transition: opacity 0.16s ease;
}

.auto-switch-item :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 8px;
}

.auto-switch-item :deep(.base-switch__label) {
  font-size: 13px;
  line-height: 1.35;
  text-align: left;
}

.auto-parent-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.auto-field-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: end;
  gap: 10px 12px;
  transition: opacity 0.16s ease;
}

.auto-checks-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: opacity 0.16s ease;
}

.auto-drawer__title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}

.auto-land-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
}

.auto-ratio-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  transition: opacity 0.16s ease;
}

.auto-ratio-pair {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  min-width: 0;
}

.auto-ratio-input {
  flex: 1 1 0;
  min-width: 0;
}

.auto-ratio-sep {
  padding-bottom: 9px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ui-muted);
}

.auto-currency-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.auto-currency-pills {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-currency-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-solid);
  color: var(--ui-muted);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease;
}

.auto-currency-pill:hover {
  border-color: var(--ui-primary);
  color: var(--ui-ink);
}

.auto-currency-pill:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.auto-currency-pill.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
}

.auto-meta {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.auto-meta strong {
  color: var(--ui-ink);
  font-weight: 600;
}

/* ==================== 图标与状态胶囊 ==================== */
.auto-card__icon {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 9px;
  font-size: 16px;
}

.auto-card__icon--green {
  color: #246a47;
  background: rgba(52, 132, 92, 0.13);
}

.auto-card__icon--amber {
  color: #9a6518;
  background: rgba(183, 131, 57, 0.14);
}

.auto-card__icon--blue {
  color: #2c5b99;
  background: rgba(80, 129, 192, 0.14);
}

.auto-card__icon--violet {
  color: #6948a8;
  background: rgba(138, 112, 192, 0.14);
}

.auto-card__icon--teal {
  color: #16725c;
  background: rgba(28, 138, 112, 0.14);
}

:global(.dark) .auto-card__icon--green {
  color: #7cd4a6;
  background: rgba(52, 132, 92, 0.24);
}

:global(.dark) .auto-card__icon--amber {
  color: #f3c478;
  background: rgba(183, 131, 57, 0.24);
}

:global(.dark) .auto-card__icon--blue {
  color: #93bef5;
  background: rgba(80, 129, 192, 0.24);
}

:global(.dark) .auto-card__icon--violet {
  color: #c5b1f0;
  background: rgba(138, 112, 192, 0.24);
}

:global(.dark) .auto-card__icon--teal {
  color: #74d9c0;
  background: rgba(28, 138, 112, 0.24);
}

.auto-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.auto-pill.is-active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.auto-currency-pill:disabled {
  cursor: not-allowed;
}

/* ==================== 响应式断点 ==================== */
@container (max-width: 540px) {
  .auto-toggle-grid--triple {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container (max-width: 440px) {
  .auto-toggle-grid,
  .auto-toggle-grid--triple,
  .auto-pair-grid,
  .auto-field-row {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* 1024–1599px 时第 3 张跨满两列，内部有 2 个分组时自动双栏并排，避免横向留白 */
@media (min-width: 1024px) and (max-width: 1599px) {
  .auto-grid-3 > :nth-child(3):last-child .auto-section__body:has(> .auto-group + .auto-group) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px 20px;
    align-items: start;
  }

  .auto-grid-3 > :nth-child(3):last-child .auto-section__body:has(> .auto-group + .auto-group) > .auto-group {
    padding: 2px 0 0;
    border-top: none;
  }

  .auto-grid-3 > :nth-child(3):last-child .auto-section__body:has(> .auto-group + .auto-group) > .auto-group + .auto-group {
    padding-left: 20px;
    border-left: 1px solid var(--ui-border);
  }
}

@media (max-width: 639px) {
  .auto-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .auto-nav-scroll {
    overflow: visible;
  }

  .auto-nav {
    display: flex;
    width: 100%;
    padding: 3px;
  }

  .auto-nav__item {
    flex: 1 1 0;
    min-width: 0;
    height: 36px !important;
    padding: 0 8px !important;
    justify-content: center !important;
  }

  .auto-nav__count {
    display: none;
  }

  .auto-toolbar__pause :deep(.pause-dock) {
    width: 100%;
    justify-content: space-between;
  }

  .auto-section {
    padding: 14px;
    border-radius: 16px;
  }

  .auto-toggle-grid {
    display: flex;
    flex-direction: column;
    gap: 0;
    border: 1px solid var(--ui-border);
    border-radius: 10px;
    overflow: hidden;
  }

  .auto-switch-item {
    min-height: 44px;
    padding: 8px 12px;
    border: none;
    border-radius: 0;
    background: var(--ui-surface-solid);
  }

  .auto-switch-item + .auto-switch-item {
    border-top: 1px solid var(--ui-border);
  }

  .auto-switch-item--single {
    align-self: stretch;
    border: 1px solid var(--ui-border);
    border-radius: 10px;
  }

  .auto-field-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .auto-wide-input {
    max-width: none;
  }

  .auto-land-checks {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .auto-currency-pill {
    transition: none;
  }
}
</style>
