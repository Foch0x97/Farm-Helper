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
import FireworkSettings from './FireworkSettings.vue'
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

type FarmModuleKey = 'daily' | 'fertilizer' | 'travel' | 'friends' | 'mystery' | 'rare' | 'firework' | 'harvest-link'
type RanchModuleKey = 'ranch-core' | 'ranch-supply' | 'ranch-friends' | 'ranch-limits'
type ModuleTone = 'green' | 'amber' | 'teal' | 'blue' | 'violet'

interface WorkbenchModule {
  key: FarmModuleKey | RanchModuleKey
  title: string
  subtitle: string
  icon: string
  tone: ModuleTone
  summary: string
  active: boolean
}

const props = withDefaults(defineProps<{
  inRanch?: boolean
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
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>(), { inRanch: false, panel: 'automation', ranchAnimalOptions: () => [], accountId: '', connected: false, savingAll: false, canSaveAll: false, harvestLinkSummary: () => ({ text: '账号关联', active: false }) })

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

const ranchCoreSwitches = [
  ['ranch_harvest', '自动收获'],
  ['ranch_produce', '自动生产'],
  ['ranch_buy', '自动补栏（金券）'],
  ['ranch_prefer_giant_cubs', '优先放养背包巨大幼崽'],
  ['ranch_activate_shed', '自动解锁一级棚（免费）'],
  ['ranch_upgrade', '自动升级建筑（金券）'],
  ['ranch_sell', '自动出售产物'],
  ['ranch_clean', '自动清理'],
  ['ranch_task', '自动领取任务奖励'],
  ['ranch_illustrated', '自动领取图鉴奖励'],
  ['ranch_share', '每日分享礼包'],
  ['ranch_daily_benefit', '每日商城福利'],
  ['ranch_shine_research', '自动培育（仅松果档）'],
  ['ranch_shine_stock', '自动放养闪耀幼崽'],
  ['ranch_shine_place', '自动放置闪耀动物'],
  ['ranch_shine_claim', '自动领取闪耀礼包'],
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

const farmModuleKeys: FarmModuleKey[] = ['daily', 'fertilizer', 'travel', 'friends', 'mystery', 'rare', 'firework', 'harvest-link']
const ranchModuleKeys: RanchModuleKey[] = ['ranch-core', 'ranch-supply', 'ranch-friends', 'ranch-limits']
const activeFarmModule = shallowRef<FarmModuleKey>('daily')
const activeRanchModule = shallowRef<RanchModuleKey>('ranch-core')

const route = useRoute()
const router = useRouter()
watch(
  () => [route.query.section, props.inRanch, props.panel] as const,
  ([section, inRanch, panel]) => {
    if (panel !== 'automation')
      return
    const key = String(section || '').trim()
    if (!inRanch && farmModuleKeys.includes(key as FarmModuleKey))
      activeFarmModule.value = key as FarmModuleKey
    else if (inRanch && ranchModuleKeys.includes(key as RanchModuleKey))
      activeRanchModule.value = key as RanchModuleKey
  },
  { immediate: true },
)

function selectModule(key: FarmModuleKey | RanchModuleKey) {
  if (props.inRanch)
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

function countEnabled(flags: Array<unknown>) {
  return flags.filter(Boolean).length
}

const ranchCoreSummary = computed(() => {
  const on = countEnabled(ranchCoreSwitches.map(([k]) => settings.value.automation[k]))
  return { text: `${on}/${ranchCoreSwitches.length}`, active: on > 0 }
})

const ranchSupplySummary = computed(() => {
  const on = countEnabled([
    ...ranchSupplySwitches.map(([k]) => settings.value.automation[k]),
    ...ranchFeedSwitches.map(([k]) => settings.value.automation[k]),
  ])
  const total = ranchSupplySwitches.length + ranchFeedSwitches.length
  return { text: `${on}/${total}`, active: on > 0 }
})

const ranchFriendSummary = computed(() => {
  if (!ranchFriendsEnabled.value)
    return { text: '已关闭', active: false }
  const on = countEnabled(ranchFriendSwitches.map(([k]) => settings.value.automation[k]))
  return { text: `${on}/${ranchFriendSwitches.length}`, active: on > 0 }
})

const ranchLimitsSummary = computed(() => {
  const a = settings.value.automation
  const active = Boolean(a.ranch_market_budget_enabled || a.ranch_market_all_goods || a.ranch_can_limits_enabled)
  if (a.ranch_market_budget_enabled || a.ranch_can_limits_enabled)
    return { text: '已设限额', active: true }
  return { text: a.ranch_market_all_goods ? '全商品兑换' : '常规', active }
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
    a.daily_report,
  ]
  const on = countEnabled(flags)
  return { text: `${on}/${flags.length}`, active: on > 0 }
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

const friendSummary = computed(() => {
  const a = settings.value.automation
  const flags = [
    a.friend_steal,
    a.friend_help,
    a.friend_help_protect_dog_only,
    a.friend_bad,
    a.friend_help_exp_limit,
    a.friend_help_protect_dog_ignore_exp_limit,
    a.friend_auto_accept,
    a.close_friend_auto_enabled,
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

const fireworkSummary = computed(() => {
  const a = settings.value.automation
  if (!a.firework_auto_enabled)
    return { text: '已关闭', active: false }
  return { text: `${(a.firework_auto_gids || []).length} 位好友`, active: true }
})

const farmModules = computed<WorkbenchModule[]>(() => {
  const list: WorkbenchModule[] = [
    {
      key: 'daily',
      title: '日常农场',
      subtitle: '巡田、任务、收集、产出出售与日报',
      icon: 'i-carbon-sprout',
      tone: 'green',
      summary: farmDailySummary.value.text,
      active: farmDailySummary.value.active,
    },
    {
      key: 'fertilizer',
      title: '施肥管理',
      subtitle: '施肥时机、适用土地与自动补购化肥',
      icon: 'i-carbon-chemistry',
      tone: 'amber',
      summary: currentFertilizerLabel.value || '不施肥',
      active: (settings.value.automation.fertilizer ?? 'none') !== 'none',
    },
    {
      key: 'travel',
      title: '宠物旅行',
      subtitle: '出游宠物、食物份数、玩具、领奖与同游',
      icon: 'i-carbon-compass',
      tone: 'teal',
      summary: travelSummary.value.text,
      active: travelSummary.value.active,
    },
    {
      key: 'friends',
      title: '好友互动',
      subtitle: '偷菜帮忙、自动通过申请与密友自动化',
      icon: 'i-carbon-user-multiple',
      tone: 'blue',
      summary: friendSummary.value.text,
      active: friendSummary.value.active,
    },
    {
      key: 'mystery',
      title: '神秘商人',
      subtitle: '到货提醒、商品筛选与允许消费货币',
      icon: 'i-carbon-store',
      tone: 'violet',
      summary: mysterySummary.value.text,
      active: mysterySummary.value.active,
    },
    {
      key: 'rare',
      title: '稀有商店',
      subtitle: '金币自动抢购与超变图鉴过滤',
      icon: 'i-carbon-gem',
      tone: 'blue',
      summary: rareSummary.value.text,
      active: rareSummary.value.active,
    },
    {
      key: 'firework',
      title: '烟花互动',
      subtitle: '自动向指定好友放置烟花与库存保留',
      icon: 'i-carbon-star',
      tone: 'amber',
      summary: fireworkSummary.value.text,
      active: fireworkSummary.value.active,
    },
  ]
  if (hasHarvestLinkSlot.value) {
    list.push({
      key: 'harvest-link',
      title: '大小号联动',
      subtitle: '小号成熟优先等待大号定向偷取',
      icon: 'i-carbon-connection-signal',
      tone: 'blue',
      summary: props.harvestLinkSummary?.text || '账号关联',
      active: Boolean(props.harvestLinkSummary?.active),
    })
  }
  return list
})

const ranchModules = computed<WorkbenchModule[]>(() => [
  {
    key: 'ranch-core',
    title: '日常牧场',
    subtitle: '收获、生产、补栏、清理与闪耀动物',
    icon: 'i-farm-barn',
    tone: 'green',
    summary: ranchCoreSummary.value.text,
    active: ranchCoreSummary.value.active,
  },
  {
    key: 'ranch-supply',
    title: '牧草与罐头',
    subtitle: '牧草补充、罐头喂养时机与集市化肥兑换',
    icon: 'i-carbon-chemistry',
    tone: 'amber',
    summary: ranchSupplySummary.value.text,
    active: ranchSupplySummary.value.active,
  },
  {
    key: 'ranch-friends',
    title: '牧场好友',
    subtitle: '巡查好友牧场、帮忙、偷取与互动',
    icon: 'i-carbon-user-multiple',
    tone: 'blue',
    summary: ranchFriendSummary.value.text,
    active: ranchFriendSummary.value.active,
  },
  {
    key: 'ranch-limits',
    title: '兑换与限额',
    subtitle: '集市多商品兑换预算与罐头每日限额',
    icon: 'i-carbon-shopping-cart',
    tone: 'violet',
    summary: ranchLimitsSummary.value.text,
    active: ranchLimitsSummary.value.active,
  },
])

const visibleModules = computed(() => props.inRanch ? ranchModules.value : farmModules.value)
const activeModuleKey = computed<FarmModuleKey | RanchModuleKey>({
  get: () => props.inRanch ? activeRanchModule.value : activeFarmModule.value,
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
        <div class="grid grid-cols-1 max-w-3xl gap-3 sm:grid-cols-2">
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

    <!-- 方案 B：全宽对齐左目录 + 右分段对照表（无通屏开关、无参差两列框） -->
    <div v-else class="auto-workbench">
      <aside class="auto-sidebar">
        <nav
          ref="railRef"
          class="auto-rail"
          role="tablist"
          aria-label="自动控制模块"
        >
          <button
            v-for="(mod, idx) in visibleModules"
            :id="`auto-tab-${mod.key}`"
            :key="mod.key"
            type="button"
            role="tab"
            class="auto-rail__item"
            :class="{ 'is-selected': activeModuleKey === mod.key }"
            :aria-selected="activeModuleKey === mod.key"
            :tabindex="activeModuleKey === mod.key ? 0 : -1"
            :aria-controls="`auto-panel-${mod.key}`"
            @click="activeModuleKey = mod.key"
            @keydown="onRailKeydown($event, idx)"
          >
            <span class="auto-rail__icon" :class="`auto-card__icon--${mod.tone}`" aria-hidden="true">
              <span :class="mod.icon" />
            </span>
            <span class="auto-rail__text">
              <span class="auto-rail__title">{{ mod.title }}</span>
              <span class="auto-rail__badge" :class="{ 'is-active': mod.active }">{{ mod.summary }}</span>
            </span>
          </button>
        </nav>

        <div v-if="$slots['rail-footer']" class="auto-rail-footer">
          <slot name="rail-footer" />
        </div>
      </aside>

      <section
        :id="`auto-panel-${currentModule.key}`"
        role="tabpanel"
        :aria-labelledby="`auto-tab-${currentModule.key}`"
        class="auto-detail farm-card"
      >
        <header class="auto-detail__head">
          <div class="auto-detail__identity">
            <span class="auto-card__icon" :class="`auto-card__icon--${currentModule.tone}`" aria-hidden="true">
              <span :class="`${currentModule.icon} text-xl`" />
            </span>
            <h4 class="auto-detail__title">
              {{ currentModule.title }}
            </h4>
          </div>
          <span class="auto-pill" :class="{ 'is-active': currentModule.active }">
            {{ currentModule.summary }}
          </span>
        </header>

        <div class="auto-detail__body">
          <!-- ==================== 牧场模块 ==================== -->
          <template v-if="inRanch">
            <template v-if="activeRanchModule === 'ranch-core'">
              <div class="auto-toggle-grid">
                <div v-for="[key, label] in ranchCoreSwitches" :key="key" class="auto-switch-item">
                  <BaseSwitch v-model="settings.automation[key]" :label="label" />
                </div>
              </div>
            </template>

            <template v-else-if="activeRanchModule === 'ranch-supply'">
              <section class="auto-split auto-split--first">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    牧草与兑换
                  </div>
                </div>
                <div class="auto-split__main">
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
                  <div v-if="settings.automation.ranch_grass" class="auto-child-panel">
                    <div class="auto-field-row">
                      <div class="auto-field auto-field--sm">
                        <BaseInput
                          v-model.number="settings.automation.ranch_grass_threshold_percent"
                          label="牧草余量不超过（%）时补充"
                          type="number"
                          min="1"
                          max="100"
                          step="1"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <section class="auto-split">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    罐头喂养
                  </div>
                </div>
                <div class="auto-split__main">
                  <div v-for="[key, label, stageKey] in ranchFeedSwitches" :key="key" class="auto-parent-block">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation[key]" :label="label" />
                    </div>
                    <div v-if="settings.automation[key]" class="auto-child-panel">
                      <div class="auto-field auto-field--md">
                        <BaseSelect
                          v-model="settings.automation[stageKey]"
                          :label="`${label}时机`"
                          :aria-label="`${label}时机`"
                          :options="ranchFeedStages"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </template>

            <template v-else-if="activeRanchModule === 'ranch-friends'">
              <div class="auto-parent-block">
                <div class="auto-switch-item">
                  <BaseSwitch v-model="ranchFriendsEnabled" label="自动巡查好友牧场" />
                </div>
                <div class="auto-child-panel">
                  <div class="auto-toggle-grid">
                    <div v-for="[key, label] in ranchFriendSwitches" :key="key" class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation[key]" :label="label" :disabled="!ranchFriendsEnabled" />
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <template v-else-if="activeRanchModule === 'ranch-limits'">
              <RanchConsumptionSettings v-model="settings.automation" embedded />
            </template>
          </template>

          <!-- ==================== 农场模块 ==================== -->
          <template v-else>
            <!-- 1. 日常农场 -->
            <template v-if="activeFarmModule === 'daily'">
              <section class="auto-split auto-split--first">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    巡田与种植
                  </div>
                </div>
                <div class="auto-split__main">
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
                </div>
              </section>

              <section class="auto-split">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    任务与收集
                  </div>
                </div>
                <div class="auto-split__main">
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
                </div>
              </section>

              <section class="auto-split">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    产出与日报
                  </div>
                </div>
                <div class="auto-split__main">
                  <div class="auto-switch-row">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.sell" label="自动卖果实" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_gift" label="自动填充化肥" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.daily_report" label="发送运行日报" />
                    </div>
                  </div>
                  <div v-if="settings.automation.sell" class="auto-child-panel">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.sell_gold_fruits" label="同时出售黄金果实" />
                    </div>
                  </div>
                  <div class="auto-field-row">
                    <div class="auto-field auto-field--md">
                      <HourInput
                        v-model="settings.emailClaimHour"
                        class="w-full"
                        label="自动邮箱领取（时）"
                        help="默认 10 时，每天检查一次；0 时为午夜。"
                      />
                    </div>
                    <div v-if="settings.automation.daily_report" class="auto-field auto-field--sm">
                      <BaseInput
                        v-model.number="settings.automation.daily_report_hour"
                        type="number"
                        :min="0"
                        :max="23"
                        label="日报发送时间（时）"
                      />
                    </div>
                  </div>
                </div>
              </section>
            </template>

            <!-- 2. 施肥管理 -->
            <template v-else-if="activeFarmModule === 'fertilizer'">
              <section class="auto-split auto-split--first">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    施肥策略
                  </div>
                </div>
                <div class="auto-split__main">
                  <div class="auto-field-row">
                    <div class="auto-field auto-field--md">
                      <BaseSelect v-model="settings.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
                    </div>
                    <div v-if="ripeningEnabled" class="auto-field auto-field--md">
                      <BaseInput
                        v-model.number="settings.automation.fertilizer_smart_seconds"
                        :label="`快成熟催熟判定秒数（${ripeningFertilizerLabel}）`"
                        type="number"
                        min="30"
                        max="3600"
                      />
                    </div>
                  </div>
                  <div class="auto-checks-block">
                    <div class="auto-drawer__title">
                      适用土地类型
                    </div>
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
                  <div class="auto-switch-row">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_multi_season" label="多季补肥" :disabled="ripeningOnly" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.show_manual_fertilizer" label="显示手动施肥按钮" />
                    </div>
                  </div>
                </div>
              </section>

              <section class="auto-split">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    自动补购
                  </div>
                </div>
                <div class="auto-split__main">
                  <div class="auto-parent-block">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" label="自动购买有机化肥" />
                    </div>
                    <div v-if="settings.automation.fertilizer_buy_organic" class="auto-child-panel">
                      <div class="auto-field-row">
                        <div class="auto-field auto-field--sm">
                          <BaseInput v-model.number="settings.fertilizerBuyOrganicCount" label="购买数量" type="number" min="1" max="10000" />
                        </div>
                        <div class="auto-field auto-field--sm">
                          <BaseInput v-model.number="settings.fertilizerBuyOrganicThresholdHours" label="触发阈值（小时）" type="number" min="1" max="990" />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="auto-parent-block">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" label="自动购买无机化肥" />
                    </div>
                    <div v-if="settings.automation.fertilizer_buy_normal" class="auto-child-panel">
                      <div class="auto-field-row">
                        <div class="auto-field auto-field--sm">
                          <BaseInput v-model.number="settings.fertilizerBuyNormalCount" label="购买数量" type="number" min="1" max="10000" />
                        </div>
                        <div class="auto-field auto-field--sm">
                          <BaseInput v-model.number="settings.fertilizerBuyNormalThresholdHours" label="触发阈值（小时）" type="number" min="1" max="990" />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div
                    v-if="settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal"
                    class="auto-field auto-field--sm"
                  >
                    <BaseInput v-model.number="settings.fertilizerBuyCheckIntervalMinutes" label="补购检测间隔（分钟）" type="number" min="1" max="1440" />
                  </div>
                </div>
              </section>
            </template>

            <!-- 3. 宠物旅行 -->
            <template v-else-if="activeFarmModule === 'travel'">
              <TravelAutoSettings
                v-model="settings.automation"
                :account-id="accountId"
                :connected="connected"
              />
            </template>

            <!-- 4. 好友互动 -->
            <template v-else-if="activeFarmModule === 'friends'">
              <section class="auto-split auto-split--first">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    互动行为
                  </div>
                </div>
                <div class="auto-split__main">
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
                </div>
              </section>

              <section class="auto-split">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    好友申请
                  </div>
                </div>
                <div class="auto-split__main">
                  <div class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation.friend_auto_accept" label="自动通过好友申请" />
                  </div>
                  <div v-if="settings.automation.friend_auto_accept" class="auto-child-panel">
                    <div class="auto-switch-row">
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.autoAcceptRequireOwnLevel" label="不低于自己等级" />
                      </div>
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.autoAcceptHarvestStealEnabled" label="开启收偷比过滤（默认 8:1）" />
                      </div>
                    </div>
                    <div class="auto-field-row">
                      <div class="auto-field auto-field--sm">
                        <BaseInput v-model.number="settings.autoAcceptFriendMinLevel" label="好友最低等级（0 不限）" type="number" min="0" max="200" />
                      </div>
                      <div v-if="settings.autoAcceptHarvestStealEnabled" class="auto-field auto-field--ratio">
                        <span class="auto-drawer__title">收偷比阈值</span>
                        <div class="auto-ratio-pair">
                          <BaseInput
                            v-model.number="settings.autoAcceptHarvestStealHarvest"
                            label="收获"
                            type="number"
                            min="0"
                            max="9999"
                            class="auto-ratio-input"
                          />
                          <span class="auto-ratio-sep" aria-hidden="true">:</span>
                          <BaseInput
                            v-model.number="settings.autoAcceptHarvestStealSteal"
                            label="偷菜"
                            type="number"
                            min="1"
                            max="9999"
                            class="auto-ratio-input"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <section class="auto-split">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    密友自动化
                  </div>
                </div>
                <div class="auto-split__main">
                  <div class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation.close_friend_auto_enabled" label="开启密友自动化" />
                  </div>
                  <div v-if="settings.automation.close_friend_auto_enabled" class="auto-child-panel">
                    <div class="auto-switch-row">
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.automation.close_friend_auto_claim_reward" label="自动领取密友奖励" />
                      </div>
                      <div class="auto-switch-item">
                        <BaseSwitch v-model="settings.automation.close_friend_auto_place_item" label="向选定好友自动放互动道具" />
                      </div>
                    </div>
                    <div v-if="settings.automation.close_friend_auto_place_item" class="close-friend-targets">
                      <BaseInput
                        :model-value="closeFriendGidsText"
                        label="指定好友 GID"
                        autocomplete="off"
                        :spellcheck="false"
                        placeholder="输入好友 GID，逗号或空格分隔…"
                        @update:model-value="updateCloseFriendGids"
                      />
                    </div>
                    <div class="close-friend-grid">
                      <BaseInput
                        v-model.number="settings.automation.close_friend_auto_interval_minutes"
                        label="巡查间隔（分钟）"
                        type="number"
                        inputmode="numeric"
                        :min="5"
                        :max="1440"
                      />
                      <template v-if="settings.automation.close_friend_auto_place_item">
                        <BaseSelect
                          v-model="settings.automation.close_friend_auto_item_id"
                          label="使用互动道具"
                          :options="closeFriendItemOptions"
                        />
                        <BaseInput
                          v-model.number="settings.automation.close_friend_auto_daily_limit"
                          label="每日自动放置上限（0 不限）"
                          type="number"
                          inputmode="numeric"
                          :min="0"
                          :max="50"
                        />
                        <BaseInput
                          v-model.number="settings.automation.close_friend_auto_reserve"
                          label="每种道具库存保留（个）"
                          type="number"
                          inputmode="numeric"
                          :min="0"
                        />
                      </template>
                    </div>
                    <p class="auto-meta">
                      已选定 <strong>{{ closeFriendTargetCount }}</strong> 位好友，只处理指定好友并校验本周亲密度额度与库存保留；留空好友 GID 时不放道具。
                    </p>
                  </div>
                </div>
              </section>
            </template>

            <!-- 5. 神秘商人 -->
            <template v-else-if="activeFarmModule === 'mystery'">
              <section class="auto-split auto-split--first">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    购买与提醒
                  </div>
                </div>
                <div class="auto-split__main">
                  <div class="auto-switch-row">
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" label="自动购买" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch v-model="settings.automation.mystery_shop_arrival_notify" label="到货提醒" />
                    </div>
                    <div class="auto-switch-item">
                      <BaseSwitch
                        v-model="settings.automation.mystery_shop_purchase_notify"
                        label="购买提醒"
                        :disabled="!settings.automation.mystery_shop_auto_buy"
                      />
                    </div>
                  </div>
                </div>
              </section>

              <section v-if="settings.automation.mystery_shop_auto_buy" class="auto-split">
                <div class="auto-split__aside">
                  <div class="auto-split__title">
                    筛选与货币
                  </div>
                </div>
                <div class="auto-split__main">
                  <div class="auto-checks-block">
                    <div class="auto-drawer__title">
                      商品类型
                    </div>
                    <NCheckboxGroup v-model:value="mysteryShopBuyTypes">
                      <div class="auto-land-checks">
                        <NCheckbox v-for="option in MYSTERY_SHOP_BUY_TYPE_OPTIONS" :key="option.value" :value="option.value">
                          {{ option.label }}
                        </NCheckbox>
                      </div>
                    </NCheckboxGroup>
                  </div>

                  <template v-if="mysteryShopBuyTypes.includes('seed')">
                    <div class="auto-checks-block">
                      <div class="auto-drawer__title">
                        种子星级筛选
                      </div>
                      <NCheckboxGroup v-model:value="mysteryShopSeedTiers">
                        <div class="auto-land-checks">
                          <NCheckbox v-for="tier in MYSTERY_SHOP_SEED_TIER_OPTIONS" :key="tier.value" :value="tier.value">
                            {{ tier.label }}
                          </NCheckbox>
                        </div>
                      </NCheckboxGroup>
                    </div>

                    <div class="auto-field auto-field--lg">
                      <BaseInput
                        :model-value="mysteryShopSeedIdsText"
                        label="指定种子 ID（可选，逗号或空格分隔）"
                        autocomplete="off"
                        :spellcheck="false"
                        placeholder="例如：20017, 29007…"
                        @update:model-value="updateMysteryShopSeedIds"
                      />
                      <p class="auto-meta">
                        填写后仅购买指定种子；留空按上方星级自动匹配。
                      </p>
                    </div>
                  </template>

                  <div class="auto-currency-row">
                    <span class="auto-drawer__title">允许使用的货币</span>
                    <div class="auto-currency-pills">
                      <button
                        v-for="item in mysteryCurrencyOptions"
                        :key="item.key"
                        type="button"
                        class="auto-currency-pill"
                        :class="{ 'is-active': !!settings.automation[item.key] }"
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
            </template>

            <!-- 6. 稀有商店 -->
            <template v-else-if="activeFarmModule === 'rare'">
              <div class="auto-parent-block">
                <div class="auto-switch-item">
                  <BaseSwitch v-model="settings.automation.rare_shop_auto_buy" label="自动购买（金币）" />
                </div>
                <div v-if="settings.automation.rare_shop_auto_buy" class="auto-child-panel">
                  <div class="auto-switch-item">
                    <BaseSwitch v-model="settings.automation.rare_shop_only_uncollected" label="仅购买超变图鉴待解锁种子" />
                  </div>
                  <div class="auto-field auto-field--md">
                    <BaseInput
                      v-model.number="settings.automation.rare_shop_daily_gold"
                      type="number"
                      inputmode="numeric"
                      :min="0"
                      :max="1000000000"
                      label="每日金币预算（0 不限制）"
                    />
                  </div>
                </div>
              </div>
            </template>

            <!-- 7. 烟花互动 -->
            <template v-else-if="activeFarmModule === 'firework'">
              <FireworkSettings v-model="settings.automation" embedded />
            </template>

            <!-- 8. 大小号联动 -->
            <template v-else-if="activeFarmModule === 'harvest-link'">
              <slot name="harvest-link" />
            </template>
          </template>
        </div>
      </section>
    </div>

    <SettingsSaveBar v-if="!hideSave">
      <BaseButton
        v-if="canSaveAll"
        variant="secondary"
        size="sm"
        :loading="savingAll"
        :disabled="saving || savingAll"
        @click="emit('saveAll')"
      >
        保存到所有账号
      </BaseButton>
      <BaseButton variant="primary" size="sm" :loading="saving" @click="emit('save')">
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

/* ==================== 方案 B：全宽对齐左目录 + 右分段对照表 ==================== */
.auto-workbench {
  display: grid;
  grid-template-columns: 204px minmax(0, 1fr);
  align-items: start;
  gap: 18px;
  min-width: 0;
}

.auto-sidebar {
  position: sticky;
  top: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.auto-rail {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-solid);
  min-width: 0;
}

.auto-rail-footer {
  min-width: 0;
}

.auto-rail__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 9px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--ui-ink);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease;
}

.auto-rail__item:hover:not(.is-selected) {
  background: color-mix(in srgb, var(--ui-bg-soft) 80%, transparent);
}

.auto-rail__item:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: -2px;
}

.auto-rail__item.is-selected {
  border-color: color-mix(in srgb, var(--ui-primary) 28%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary) 8%, var(--ui-surface-solid));
}

.auto-rail__item.is-selected::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--ui-primary);
}

.auto-rail__icon {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  display: grid;
  place-items: center;
  flex: none;
  font-size: 15px;
}

.auto-rail__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.auto-rail__title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.auto-rail__badge {
  font-size: 11px;
  font-weight: 500;
  line-height: 1.25;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.auto-rail__badge.is-active {
  color: var(--ui-primary);
  font-weight: 600;
}

/* 右侧详情画布：满宽齐平，内部按「左说明 + 右紧凑控件」分带排布 */
.auto-detail {
  min-width: 0;
  padding: 20px 24px 24px;
  border-radius: 16px;
  container-type: inline-size;
}

.auto-detail__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--ui-border);
}

.auto-detail__identity {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.auto-detail__title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--ui-ink);
}

.auto-detail__sub {
  margin: 2px 0 0;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--ui-muted);
}

.auto-detail__body {
  display: flex;
  flex-direction: column;
  padding-top: 14px;
  min-width: 0;
}

/* ==================== 左说明 + 右紧凑控件 分带 ==================== */
.auto-split {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 10px 20px;
  padding: 16px 0;
  border-top: 1px solid var(--ui-border);
  align-items: start;
}

.auto-split--first {
  padding-top: 2px;
  border-top: none;
}

.auto-split__aside {
  min-width: 0;
  padding-top: 2px;
}

.auto-split__title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ui-ink);
  line-height: 1.35;
}

.auto-split__desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-muted);
}

.auto-split__main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

/* 桌面端开关：紧贴文字左侧 10px，固定舒适 3 列节奏，2K 下不散乱 */
.auto-toggle-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  max-width: 860px;
  gap: 6px 20px;
}

.auto-switch-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 28px;
}

.auto-switch-item {
  display: flex;
  align-items: center;
  min-height: 36px;
  min-width: 0;
}

.auto-switch-item :deep(.base-switch) {
  width: auto;
  flex-direction: row;
  justify-content: flex-start;
  gap: 10px;
}

.auto-switch-item :deep(.base-switch__label) {
  font-size: 13.5px;
  line-height: 1.4;
  text-align: left;
}

.auto-parent-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.auto-child-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-left: 14px;
  border-left: 2px solid color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.auto-field-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px 18px;
}

.auto-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.auto-field--sm {
  flex: 1 1 180px;
  max-width: 220px;
}

.auto-field--md {
  flex: 1 1 220px;
  max-width: 280px;
}

.auto-field--lg {
  flex: 1 1 280px;
  max-width: 480px;
}

.auto-field--ratio {
  flex: 1 1 220px;
  max-width: 280px;
}

.auto-checks-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.auto-drawer__title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}

.auto-land-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 20px;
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
  gap: 8px 14px;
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
  border-color: color-mix(in srgb, var(--ui-primary) 45%, transparent);
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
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
  width: 36px;
  height: 36px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 9px;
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

.close-friend-targets {
  max-width: 560px;
}

.close-friend-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 220px));
  gap: 12px 16px;
}

@media (max-width: 760px) {
  .close-friend-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* ==================== 响应式断点 ==================== */
@container (max-width: 720px) {
  .auto-split {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

@media (max-width: 1120px) and (min-width: 900px) {
  .auto-workbench {
    grid-template-columns: 184px minmax(0, 1fr);
    gap: 14px;
  }

  .auto-detail {
    padding: 18px 20px 20px;
  }
}

/* 平板与移动端（<= 899px）：左目录平滑变为顶部横向可滑胶囊条 */
@media (max-width: 899px) {
  .auto-workbench {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .auto-sidebar {
    position: static;
    gap: 10px;
  }

  .auto-rail {
    flex-direction: row;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x proximity;
    gap: 6px;
    padding: 6px;
    scrollbar-width: none;
  }

  .auto-rail::-webkit-scrollbar {
    display: none;
  }

  .auto-rail__item {
    width: auto;
    flex: 0 0 auto;
    scroll-snap-align: start;
    padding: 7px 11px;
    gap: 7px;
  }

  .auto-rail__item.is-selected::before {
    display: none;
  }

  .auto-rail__icon {
    width: 24px;
    height: 24px;
    font-size: 14px;
    border-radius: 6px;
  }

  .auto-rail__text {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }

  .auto-detail {
    padding: 16px;
    border-radius: 14px;
  }
}

/* 移动端（<= 639px，iPhone 14）：iOS 风格单列 44px 右置拇指开关，触控顺手无拥挤 */
@media (max-width: 639px) {
  .auto-toggle-grid,
  .auto-switch-row {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    max-width: none;
    gap: 0;
    border: 1px solid var(--ui-border);
    border-radius: 10px;
    overflow: hidden;
  }

  .auto-switch-item {
    min-height: 44px;
    padding: 8px 12px;
    background: var(--ui-surface-solid);
  }

  .auto-switch-item + .auto-switch-item {
    border-top: 1px solid var(--ui-border);
  }

  .auto-split__main > .auto-switch-item,
  .auto-parent-block > .auto-switch-item,
  .auto-child-panel > .auto-switch-item {
    border: 1px solid var(--ui-border);
    border-radius: 10px;
  }

  .auto-switch-item :deep(.base-switch) {
    width: 100%;
    flex-direction: row-reverse;
    justify-content: space-between;
  }

  .auto-field--sm,
  .auto-field--md,
  .auto-field--lg,
  .auto-field--ratio {
    width: 100%;
    max-width: none;
  }

  .auto-land-checks {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .auto-rail__item,
  .auto-currency-pill {
    transition: none;
  }
}
</style>
