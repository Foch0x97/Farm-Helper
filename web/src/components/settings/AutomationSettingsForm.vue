<script setup lang="ts">
import type { SettingsState } from '@/stores/setting'
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { NSelect } from 'naive-ui/es/select'
import { computed, ref, shallowRef, watch } from 'vue'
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
import SpendingLimitsForm from './SpendingLimitsForm.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'
import TravelPetPriority from './TravelPetPriority.vue'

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
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>(), { inRanch: false, panel: 'automation', ranchAnimalOptions: () => [], accountId: '', connected: false, savingAll: false, canSaveAll: false })

const emit = defineEmits<{
  save: []
  saveAll: []
  reloadAnimals: []
}>()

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

const travelDogStrategyOptions = [
  { label: '按优先顺序列表（默认）', value: 'priority' },
  { label: '智能：最快一档随机', value: 'smart' },
  { label: '全随机：任意空闲宠物', value: 'random' },
  { label: '固定最快：速度最高优先', value: 'fastest' },
]

const travelDogStrategy = computed<'priority' | 'smart' | 'random' | 'fastest'>({
  get: () => {
    const raw = String(settings.value.automation.travel_auto_dog_strategy || 'priority')
    return (['priority', 'smart', 'random', 'fastest'].includes(raw) ? raw : 'priority') as 'priority' | 'smart' | 'random' | 'fastest'
  },
  set: (value) => {
    settings.value.automation.travel_auto_dog_strategy = value
  },
})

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

const travelDogStrategyHint = computed(() => {
  switch (travelDogStrategy.value) {
    case 'smart':
      return '在当前可出游且速度最快的一档宠物中随机挑选，均衡累计各宠物游历记录。'
    case 'random':
      return '在所有当前可出游宠物中完全随机挑选。'
    case 'fastest':
      return '始终选择当前可出游且速度最高的宠物出发，忽略下方优先顺序列表。'
    default:
      return ''
  }
})

function onRanchSupplyToggle(key: string, value: boolean | undefined) {
  if (!value)
    return
  // 松果全价兑换与只买折扣松果化肥互斥，避免同时开启造成预期偏差
  if (key === 'ranch_market_discount_pinecone' && settings.value.automation.ranch_market_organic_pinecone)
    settings.value.automation.ranch_market_organic_pinecone = false
  else if (key === 'ranch_market_organic_pinecone' && settings.value.automation.ranch_market_discount_pinecone)
    settings.value.automation.ranch_market_discount_pinecone = false
}

const ranchFriendsEnabled = computed({
  get: () => settings.value.automation.ranch_friend_enabled !== false,
  set: (enabled: boolean) => { settings.value.automation.ranch_friend_enabled = enabled },
})

function parseTravelInviteUids(text: string): string[] {
  const out: string[] = []
  for (const part of String(text || '').split(/[\s,，;；]+/)) {
    const uid = part.trim()
    if (!/^[1-9]\d{4,19}$/.test(uid) || out.includes(uid))
      continue
    out.push(uid)
  }
  return out
}

const travelInviteUidsText = shallowRef('')
watch(
  () => settings.value.automation.travel_auto_invite_uids,
  (uids) => {
    const normalized = Array.isArray(uids) ? uids.map(v => String(v).trim()).filter(Boolean) : []
    if (parseTravelInviteUids(travelInviteUidsText.value).join(', ') !== normalized.join(', '))
      travelInviteUidsText.value = normalized.join(', ')
  },
  { immediate: true, deep: true },
)

function updateTravelInviteUids(value: string | number | undefined) {
  const raw = String(value ?? '')
  travelInviteUidsText.value = raw
  settings.value.automation.travel_auto_invite_uids = parseTravelInviteUids(raw)
}

const travelWhitelistCount = computed(() => (settings.value.automation.travel_auto_invite_uids || []).length)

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

const consoleRef = ref<HTMLElement | null>(null)
function setAllPanelsOpen(open: boolean) {
  const root = consoleRef.value
  if (!root)
    return
  for (const el of root.querySelectorAll('details'))
    el.open = open
}

function countEnabled(flags: Array<unknown>) {
  return flags.filter(Boolean).length
}

const ranchCoreSummary = computed(() => {
  const on = countEnabled(ranchCoreSwitches.map(([k]) => settings.value.automation[k]))
  return { text: `已开 ${on}/${ranchCoreSwitches.length}`, active: on > 0 }
})

const ranchSupplySummary = computed(() => {
  const on = countEnabled([
    ...ranchSupplySwitches.map(([k]) => settings.value.automation[k]),
    ...ranchFeedSwitches.map(([k]) => settings.value.automation[k]),
  ])
  const total = ranchSupplySwitches.length + ranchFeedSwitches.length
  return { text: `已开 ${on}/${total}`, active: on > 0 }
})

const ranchFriendSummary = computed(() => {
  if (!ranchFriendsEnabled.value)
    return { text: '已关闭', active: false }
  const on = countEnabled(ranchFriendSwitches.map(([k]) => settings.value.automation[k]))
  return { text: `已开 ${on}/${ranchFriendSwitches.length}`, active: on > 0 }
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
  return { text: `已开 ${on}/${flags.length}`, active: on > 0 }
})

const travelSummary = computed(() => {
  const a = settings.value.automation
  if (!a.travel_auto_enabled)
    return { text: '已关闭', active: false }
  const flags = [
    a.travel_auto_claim_initial,
    a.travel_auto_claim_letter,
    a.travel_auto_claim_settle,
    a.travel_auto_claim_album,
    a.travel_auto_activate_collection,
    a.travel_auto_claim_card,
    a.travel_auto_guard_swap,
    a.travel_auto_buy_food,
    a.travel_auto_invite,
    a.travel_auto_join,
  ]
  const on = countEnabled(flags)
  return { text: `已开启 · ${on} 项`, active: true }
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
  return { text: `已开 ${on}/${flags.length}`, active: on > 0 }
})

const mysterySummary = computed(() => {
  const a = settings.value.automation
  if (a.mystery_shop_auto_buy)
    return { text: '自动购买中', active: true }
  if (a.mystery_shop_arrival_notify)
    return { text: '仅到货提醒', active: true }
  return { text: '已关闭', active: false }
})

const rareSummary = computed(() => {
  const a = settings.value.automation
  if (!a.rare_shop_auto_buy)
    return { text: '已关闭', active: false }
  return { text: a.rare_shop_only_uncollected ? '仅买待解锁' : '自动购买中', active: true }
})
</script>

<template>
  <div ref="consoleRef" class="auto-console">
    <div v-if="panel !== 'strategy'" class="auto-toolbar">
      <div class="auto-toolbar__actions">
        <button type="button" class="auto-toolbar__btn" @click="setAllPanelsOpen(true)">
          全部展开
        </button>
        <button type="button" class="auto-toolbar__btn" @click="setAllPanelsOpen(false)">
          全部收起
        </button>
      </div>
    </div>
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

    <!-- 牧场 · 自动控制（全宽分栏行卡：左标题摘要栏 + 右单列开关轨） -->
    <div v-else-if="inRanch" class="auto-stack">
      <details open class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--green" aria-hidden="true">
              <span class="i-farm-barn text-xl" />
            </span>
            <h4 class="min-w-0">
              日常牧场
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': ranchCoreSummary.active }">
              {{ ranchCoreSummary.text }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-list">
            <div v-for="[key, label] in ranchCoreSwitches" :key="key" class="auto-row">
              <BaseSwitch v-model="settings.automation[key]" :label="label" />
            </div>
          </div>
        </div>
      </details>

      <details class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
              <span class="i-carbon-chemistry text-xl" />
            </span>
            <h4 class="min-w-0">
              牧草、罐头与兑换
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': ranchSupplySummary.active }">
              {{ ranchSupplySummary.text }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-list">
            <div v-for="[key, label] in ranchSupplySwitches" :key="key" class="auto-row">
              <BaseSwitch
                v-model="settings.automation[key]"
                :label="label"
                :disabled="key === 'ranch_grass_buy' && !settings.automation.ranch_grass"
                @update:model-value="onRanchSupplyToggle(key, $event)"
              />
            </div>
          </div>

          <div class="auto-subgrid">
            <div class="auto-subcard">
              <div class="auto-num-field">
                <BaseInput
                  v-model.number="settings.automation.ranch_grass_threshold_percent"
                  label="牧草余量不超过（%）时补充"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  :disabled="!settings.automation.ranch_grass"
                />
              </div>
            </div>
          </div>

          <div class="auto-section-label">
            罐头喂养
          </div>
          <div class="auto-list">
            <div v-for="[key, label, stageKey] in ranchFeedSwitches" :key="key" class="auto-row auto-row--stack">
              <BaseSwitch v-model="settings.automation[key]" :label="label" />
              <div v-if="settings.automation[key]" class="auto-inline-field">
                <BaseSelect
                  v-model="settings.automation[stageKey]"
                  :label="`${label}时机`"
                  :aria-label="`${label}时机`"
                  size="small"
                  :options="ranchFeedStages"
                />
              </div>
            </div>
          </div>
        </div>
      </details>

      <details class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--blue" aria-hidden="true">
              <span class="i-carbon-user-multiple text-xl" />
            </span>
            <h4 class="min-w-0">
              牧场好友互动
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': ranchFriendSummary.active }">
              {{ ranchFriendSummary.text }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="ranchFriendsEnabled" label="自动巡查好友牧场" />
            </div>
            <div v-for="[key, label] in ranchFriendSwitches" :key="key" class="auto-row">
              <BaseSwitch v-model="settings.automation[key]" :label="label" />
            </div>
          </div>
        </div>
      </details>
    </div>

    <!-- 农场自动控制 -->
    <div v-else class="auto-stack">
      <!-- 1. 日常农场 -->
      <details open class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--green" aria-hidden="true">
              <span class="i-carbon-sprout text-xl" />
            </span>
            <h4 class="min-w-0">
              日常农场
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': farmDailySummary.active }">
              {{ farmDailySummary.text }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-section-label auto-section-label--first">
            巡田与种植
          </div>
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm" label="自动种植收获" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm_push" label="推送触发巡田" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm_growth_task_planting" label="成长任务优先种植" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm_harvest_tiangong" label="自动收获天工作物" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.skip_own_weed_bug" label="巡田时跳过一键务农" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm_auto_clean_interaction_items" label="自动清理场上互动道具（青蛙、小兔子、发疯大葱等）" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm_auto_ignite_fireworks" label="自动点燃自家农场烟花（仅场上生效烟花）" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.land_upgrade" label="自动升级土地" />
            </div>
          </div>

          <div class="auto-section-label">
            任务、节令与收集
          </div>
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.task" label="自动做任务" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.solar_auto_claim" label="自动领取节令与季度奖励" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.solar_auto_answer" label="节令自动答题" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm_auto_illustrated" label="自动领取图鉴奖励" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.farm_auto_collection_rewards" label="自动领取藏品奖励" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.activity_deadline_notify" label="活动截止前一天提醒" />
            </div>
          </div>

          <div class="auto-section-label">
            产出、邮箱与日报
          </div>
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.sell" label="自动卖果实" />
            </div>
            <div v-if="settings.automation.sell" class="auto-row auto-row--indent">
              <BaseSwitch v-model="settings.automation.sell_gold_fruits" label="同时出售黄金果实" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.fertilizer_gift" label="自动填充化肥" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.daily_report" label="发送运行日报" />
            </div>
          </div>

          <div class="auto-subgrid">
            <div class="auto-subcard">
              <div class="auto-num-field">
                <HourInput
                  v-model="settings.emailClaimHour"
                  class="w-full"
                  label="自动邮箱领取（时）"
                  help="默认 10 时，每天检查一次；0 时为午夜。"
                />
              </div>
            </div>
            <div v-if="settings.automation.daily_report" class="auto-subcard">
              <div class="auto-num-field">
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
        </div>
      </details>

      <!-- 2. 施肥管理 -->
      <details class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--amber" aria-hidden="true">
              <span class="i-carbon-chemistry text-xl" />
            </span>
            <h4 class="min-w-0">
              施肥管理
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': (settings.automation.fertilizer ?? 'none') !== 'none' }">
              {{ currentFertilizerLabel || '不施肥' }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" label="自动购买有机化肥" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" label="自动购买无机化肥" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.fertilizer_multi_season" label="多季补肥" :disabled="ripeningOnly" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.show_manual_fertilizer" label="显示手动施肥按钮" />
            </div>
          </div>

          <div
            v-if="settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal"
            class="auto-subgrid"
          >
            <div v-if="settings.automation.fertilizer_buy_organic" class="auto-subcard">
              <div class="auto-drawer__title">
                有机化肥补货
              </div>
              <div class="auto-field-pair">
                <BaseInput v-model.number="settings.fertilizerBuyOrganicCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyOrganicThresholdHours" label="触发阈值（小时）" type="number" min="1" max="990" />
              </div>
            </div>
            <div v-if="settings.automation.fertilizer_buy_normal" class="auto-subcard">
              <div class="auto-drawer__title">
                无机化肥补货
              </div>
              <div class="auto-field-pair">
                <BaseInput v-model.number="settings.fertilizerBuyNormalCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyNormalThresholdHours" label="触发阈值（小时）" type="number" min="1" max="990" />
              </div>
            </div>
            <div class="auto-subcard">
              <div class="auto-num-field">
                <BaseInput v-model.number="settings.fertilizerBuyCheckIntervalMinutes" label="检测间隔（分钟）" type="number" min="1" max="1440" />
              </div>
            </div>
          </div>

          <div class="auto-section-label">
            施肥策略与土地范围
          </div>
          <div class="auto-subgrid">
            <div class="auto-subcard">
              <div class="auto-field-pair" :class="{ 'auto-field-pair--single': !ripeningEnabled }">
                <BaseSelect v-model="settings.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
                <BaseInput
                  v-if="ripeningEnabled"
                  v-model.number="settings.automation.fertilizer_smart_seconds"
                  :label="`快成熟催熟判定秒数（${ripeningFertilizerLabel}）`"
                  type="number"
                  min="30"
                  max="3600"
                />
              </div>
            </div>
            <div class="auto-subcard">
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
          </div>
        </div>
      </details>

      <!-- 3. 宠物旅行（默认展开） -->
      <details class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--teal" aria-hidden="true">
              <span class="i-carbon-compass text-xl" />
            </span>
            <h4 class="min-w-0">
              宠物旅行
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': travelSummary.active }">
              {{ travelSummary.text }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.travel_auto_enabled" label="开启宠物旅行自动巡查" />
            </div>
          </div>

          <div>
            <div class="auto-section-label">
              自动领取奖励
            </div>
            <div class="auto-list">
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_initial" label="自动领取初始道具" />
              </div>
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_letter" label="自动领取旅行来信" />
              </div>
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_settle" label="自动领取游历结算" />
              </div>
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_album" label="自动领取集卡进度奖励" />
              </div>
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_activate_collection" label="自动激活文创藏品（30 分钟节流）" />
              </div>
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_card" label="自动收取好友赠卡" />
              </div>
            </div>

            <div class="auto-section-label">
              出发与行囊补购
            </div>
            <div class="auto-subgrid mb-3">
              <div class="auto-subcard">
                <BaseSelect
                  v-model="travelDogStrategy"
                  label="出游宠物选择策略"
                  :options="travelDogStrategyOptions"
                />
                <p v-if="travelDogStrategyHint" class="auto-meta">
                  {{ travelDogStrategyHint }}
                </p>
              </div>
            </div>
            <TravelPetPriority
              v-if="travelDogStrategy === 'priority'"
              v-model="settings.automation.travel_auto_dog_priority"
              :account-id="accountId"
              :connected="connected"
              class="mb-3"
            />
            <div class="auto-list">
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_guard_swap" label="允许收回看护犬出发（空闲犬替补）" />
              </div>
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_food" label="无可用食物时自动购买旅行食物" />
              </div>
              <template v-if="settings.automation.travel_auto_buy_food">
                <div class="auto-row auto-row--indent">
                  <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_gold" label="允许消耗金币" />
                </div>
                <div class="auto-row auto-row--indent">
                  <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_coupon" label="允许消耗点券" />
                </div>
                <div class="auto-row auto-row--indent">
                  <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_diamond" label="允许消耗钻石" />
                </div>
                <SpendingLimitsForm
                  v-model:enabled="settings.automation.travel_auto_budget_enabled"
                  v-model:limits="settings.automation.travel_auto_limits"
                  v-model:reserves="settings.automation.travel_auto_reserves"
                  :currencies="[{ id: '1001', name: '金币' }, { id: '1002', name: '点券' }, { id: '1004', name: '钻石' }]"
                />
              </template>
            </div>

            <div class="auto-section-label">
              好友同游邀请
            </div>
            <div class="auto-list">
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_invite" label="出发后自动邀请白名单好友同游" />
              </div>
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.travel_auto_join" label="自动接受白名单好友同游邀请" />
              </div>
            </div>
            <div v-if="settings.automation.travel_auto_invite || settings.automation.travel_auto_join" class="auto-subgrid">
              <div class="auto-subcard">
                <BaseInput
                  :model-value="travelInviteUidsText"
                  label="同游好友 UID 白名单"
                  placeholder="输入 5~20 位 UID，逗号或空格分隔…"
                  @update:model-value="updateTravelInviteUids"
                />
                <p class="auto-meta">
                  已识别 <strong>{{ travelWhitelistCount }}</strong> 个有效 UID，优先选择本用户已在线账号。留空不自动同游。
                </p>
              </div>
            </div>
          </div>
        </div>
      </details>

      <!-- 4. 好友互动 -->
      <details class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--blue" aria-hidden="true">
              <span class="i-carbon-user-multiple text-xl" />
            </span>
            <h4 class="min-w-0">
              好友互动
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': friendSummary.active }">
              {{ friendSummary.text }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-section-label auto-section-label--first">
            互动行为
          </div>
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.friend_steal" label="自动偷菜" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.friend_help" label="自动帮忙" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.friend_help_protect_dog_only" label="只帮护主犬好友" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.friend_bad" label="自动捣乱" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.friend_help_exp_limit" label="经验满不帮忙" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.friend_help_protect_dog_ignore_exp_limit" label="护主犬经验满仍帮忙" />
            </div>
          </div>

          <div class="auto-section-label">
            好友申请
          </div>
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.friend_auto_accept" label="自动通过好友申请" />
            </div>
            <template v-if="settings.automation.friend_auto_accept">
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.autoAcceptRequireOwnLevel" label="不低于自己等级" />
              </div>
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.autoAcceptHarvestStealEnabled" label="开启收偷比过滤（默认 8:1）" />
              </div>
            </template>
          </div>
          <div v-if="settings.automation.friend_auto_accept" class="auto-subgrid">
            <div class="auto-subcard">
              <div class="auto-num-field">
                <BaseInput v-model.number="settings.autoAcceptFriendMinLevel" label="好友最低等级（0 不限）" type="number" min="0" max="200" />
              </div>
            </div>
            <div v-if="settings.autoAcceptHarvestStealEnabled" class="auto-subcard">
              <div class="auto-drawer__title">
                收偷比阈值
              </div>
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

          <div class="auto-section-label">
            密友自动化
          </div>
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.close_friend_auto_enabled" label="开启密友自动化" />
            </div>
            <template v-if="settings.automation.close_friend_auto_enabled">
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.automation.close_friend_auto_claim_reward" label="自动领取密友奖励" />
              </div>
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.automation.close_friend_auto_place_item" label="向选定好友自动放互动道具" />
              </div>
            </template>
          </div>
          <div v-if="settings.automation.close_friend_auto_enabled" class="auto-subgrid">
            <div class="auto-subcard">
              <div class="auto-num-field">
                <BaseInput
                  v-model.number="settings.automation.close_friend_auto_interval_minutes"
                  label="密友巡查间隔（分钟）"
                  type="number"
                  min="5"
                  max="1440"
                />
              </div>
            </div>
            <div v-if="settings.automation.close_friend_auto_place_item" class="auto-subcard">
              <BaseInput
                :model-value="closeFriendGidsText"
                label="放道具好友 GID 列表"
                placeholder="输入好友 GID，逗号或空格分隔…"
                @update:model-value="updateCloseFriendGids"
              />
              <p class="auto-meta">
                已选定 <strong>{{ closeFriendTargetCount }}</strong> 位好友，留空不放道具。
              </p>
            </div>
          </div>
        </div>
      </details>

      <!-- 5. 神秘商人 -->
      <details class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--violet" aria-hidden="true">
              <span class="i-carbon-store text-xl" />
            </span>
            <h4 class="min-w-0">
              神秘商人
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': mysterySummary.active }">
              {{ mysterySummary.text }}
            </span>
          </div>
        </summary>

        <div class="auto-card__body">
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" label="自动购买" />
            </div>
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.mystery_shop_arrival_notify" label="到货提醒" />
            </div>
            <div class="auto-row">
              <BaseSwitch
                v-model="settings.automation.mystery_shop_purchase_notify"
                label="购买提醒"
                :disabled="!settings.automation.mystery_shop_auto_buy"
              />
            </div>
          </div>

          <template v-if="settings.automation.mystery_shop_auto_buy">
            <div class="auto-section-label">
              允许购买的商品类型
            </div>
            <div class="auto-subgrid">
              <div class="auto-subcard">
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

                <template v-if="mysteryShopBuyTypes.includes('seed')">
                  <div class="auto-drawer__title mt-1">
                    种子星级筛选
                  </div>
                  <NCheckboxGroup v-model:value="mysteryShopSeedTiers">
                    <div class="auto-land-checks">
                      <NCheckbox v-for="tier in MYSTERY_SHOP_SEED_TIER_OPTIONS" :key="tier.value" :value="tier.value">
                        {{ tier.label }}
                      </NCheckbox>
                    </div>
                  </NCheckboxGroup>
                </template>
              </div>
              <div v-if="mysteryShopBuyTypes.includes('seed')" class="auto-subcard">
                <BaseInput
                  :model-value="mysteryShopSeedIdsText"
                  label="指定种子 ID（可选，逗号或空格分隔）"
                  placeholder="例如：20017, 29007…"
                  @update:model-value="updateMysteryShopSeedIds"
                />
                <p class="auto-meta">
                  填写后仅购买列表中的指定种子；留空按左侧星级自动匹配。
                </p>
              </div>
            </div>

            <div class="auto-section-label">
              允许使用的货币
            </div>
            <div class="auto-list">
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold" label="金币" />
              </div>
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_coupon" label="点券" />
              </div>
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold_bean" label="金豆豆" />
              </div>
              <div class="auto-row auto-row--indent">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_diamond" label="钻石" />
              </div>
            </div>

            <p class="auto-meta mt-2">
              {{ mysteryShopSummary }}
            </p>
          </template>
        </div>
      </details>
      <details class="auto-card farm-card">
        <summary class="auto-card__aside">
          <div class="auto-card__identity">
            <span class="auto-card__icon auto-card__icon--blue" aria-hidden="true"><span class="i-carbon-gem text-xl" /></span>
            <h4 class="min-w-0">
              稀有商店
            </h4>
          </div>
          <div class="auto-card__stats">
            <span class="auto-pill" :class="{ 'is-active': rareSummary.active }">
              {{ rareSummary.text }}
            </span>
          </div>
        </summary>
        <div class="auto-card__body">
          <div class="auto-list">
            <div class="auto-row">
              <BaseSwitch v-model="settings.automation.rare_shop_auto_buy" label="自动购买（金币）" />
            </div>
            <template v-if="settings.automation.rare_shop_auto_buy">
              <div class="auto-row">
                <BaseSwitch v-model="settings.automation.rare_shop_only_uncollected" label="仅购买超变图鉴待解锁种子" />
              </div>
              <div class="auto-row">
                <div class="auto-inline-field">
                  <BaseInput v-model.number="settings.automation.rare_shop_daily_gold" type="number" inputmode="numeric" :min="0" :max="1000000000" label="每日金币预算（0 不限制）" />
                </div>
              </div>
            </template>
          </div>
        </div>
      </details>
    </div>

    <RanchConsumptionSettings v-if="inRanch && panel !== 'strategy'" v-model="settings.automation" />
    <FireworkSettings v-if="!inRanch && panel !== 'strategy'" v-model="settings.automation" />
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

.auto-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.auto-toolbar__actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.auto-toolbar__btn {
  padding: 5px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-solid);
  color: var(--ui-ink);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    color 0.14s ease,
    background-color 0.14s ease;
}

.auto-toolbar__btn:hover {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.auto-toolbar__btn:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.auto-ranch-strategy {
  min-width: 0;
}

/* 方案 A：全宽行卡纵向堆叠（与策略设置同款行节奏） */
.auto-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

/* 2K 基准：左 300px 固定标题摘要栏 + 右单列开关轨（约 880px，视线扫描自然不空旷） */
.auto-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 0 32px;
  min-width: 0;
  padding: 24px 28px;
  border-radius: 16px;
}

.auto-card__aside {
  position: relative;
  top: 0;
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-width: 0;
}

.auto-card__identity {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.auto-card__identity h4 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--ui-ink);
}

.auto-card__stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.auto-card__body {
  min-width: 0;
  margin-top: 20px;
  padding-top: 20px;
  border-top: 1px solid var(--ui-border);
}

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
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.auto-pill.is-active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.auto-section-label {
  margin-top: 14px;
  padding: 12px 0 6px;
  border-top: 1px solid var(--ui-border);
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-muted);
}

.auto-section-label--first {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}

.auto-list {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 每个开关的标题和控件保留在同一行。 */
.auto-row {
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: 7px 10px;
  margin: 0 -10px;
  border-radius: 8px;
  min-width: 0;
  transition: background-color 0.14s ease;
}

.auto-row + .auto-row {
  border-top: 1px solid color-mix(in srgb, var(--ui-border) 52%, transparent);
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}

.auto-row:hover {
  background: color-mix(in srgb, var(--ui-bg-soft) 72%, transparent);
}

.auto-row--indent {
  margin-left: 4px;
  padding-left: 16px;
  border-left: 2px solid color-mix(in srgb, var(--ui-primary) 28%, var(--ui-border));
  border-radius: 0 8px 8px 0;
}

.auto-row--expandable,
.auto-row--stack {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}

.auto-inline-field {
  max-width: 380px;
  width: 100%;
  padding-top: 2px;
  padding-bottom: 4px;
}

.auto-subgrid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px 16px;
  margin-top: 10px;
}

.auto-subcard {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--ui-border) 80%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ui-bg-soft) 68%, var(--ui-surface-solid));
  min-width: 0;
}

.auto-num-field {
  max-width: 260px;
  width: 100%;
}

.auto-drawer__title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-ink);
}

.auto-field-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.auto-field-pair--single {
  grid-template-columns: minmax(0, 1fr);
}

.auto-land-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 24px;
}

.auto-ratio-pair {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  min-width: 0;
  max-width: 360px;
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

/* 桌面端吸底保存栏：改完任意模块随时保存，无需滚到底端 */

.auto-stack :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 16px;
}

.auto-stack :deep(.base-switch__label) {
  margin-right: auto;
  text-align: left;
  font-size: 14px;
  line-height: 1.45;
}

/* 中等宽度（1024px ~ 1279px）：收紧左侧导览栏宽 */
@media (max-width: 1279px) and (min-width: 1024px) {
  .auto-card {
    grid-template-columns: minmax(0, 1fr);
    gap: 0 24px;
    padding: 20px 22px;
  }

  .auto-card__body {
    padding-left: 0;
  }
}

/* 平板与移动端（<= 1023px，手机以 iPhone 14 为基准）：左侧摘要栏平滑收到卡片顶部，保存栏随文档流落底不遮挡底部导航 */
@media (max-width: 1023px) {
  .auto-card {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    padding: 18px;
  }

  .auto-card__aside {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--ui-border);
  }

  .auto-card__stats {
    padding-left: 0;
  }

  .auto-card__body {
    padding-left: 0;
    border-left: 0;
  }
}

@media (max-width: 639px) {
  .auto-card {
    padding: 16px;
    border-radius: 14px;
  }

  .auto-row {
    min-height: 44px;
    padding: 8px 4px;
    margin: 0 -4px;
  }

  .auto-row--indent {
    margin-left: 2px;
    padding-left: 12px;
  }

  .auto-inline-field,
  .auto-num-field,
  .auto-ratio-pair {
    max-width: none;
  }

  .auto-field-pair {
    grid-template-columns: minmax(0, 1fr);
  }

  .auto-land-checks {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .auto-row {
    transition: none;
  }
}

/* Native disclosure keeps controls and drafts mounted while sections start closed. */
.auto-card:not([open]) {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
}
.auto-card:not([open]) .auto-card__body {
  display: none;
}
.auto-card:not([open]) .auto-card__aside {
  border: 0;
  padding-bottom: 0;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}
.auto-card:not([open]) .auto-card__stats {
  padding-left: 0;
}
summary.auto-card__aside {
  position: relative;
  top: 0;
  cursor: pointer;
  list-style: none;
  padding-right: 28px;
}
summary.auto-card__aside::-webkit-details-marker {
  display: none;
}
summary.auto-card__aside::after {
  content: '＋';
  position: absolute;
  right: 0;
  top: 18px;
  transform: translateY(-50%);
  color: var(--ui-muted);
  font-size: 20px;
  line-height: 1;
}
.auto-card[open] > summary.auto-card__aside::after {
  content: '−';
}
summary.auto-card__aside:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 6px;
  border-radius: 4px;
}

.auto-card__body {
  container-type: inline-size;
}

@container (min-width: 760px) {
  .auto-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 8px 16px;
  }

  .auto-subgrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: stretch;
  }

  .auto-list > .auto-row {
    margin-inline: 0;
    border: 1px solid var(--ui-border);
    border-radius: 8px;
  }

  .auto-list > :not(.auto-row),
  .auto-list > .auto-row--expandable {
    grid-column: 1 / -1;
  }
}
</style>
