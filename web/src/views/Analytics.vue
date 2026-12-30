<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NSelect } from 'naive-ui/es/select'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import FarmCalculators from '@/components/FarmCalculators.vue'
import PageTabs from '@/components/PageTabs.vue'
import { useAccountStore } from '@/stores/account'
import { usePlantBlacklistStore } from '@/stores/plant-blacklist'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { getPlantingStrategyLabel } from '@/utils/planting-strategy'
import ConfigManage from '@/views/ConfigManage.vue'

const props = defineProps<{ embedded?: boolean }>()

const accountStore = useAccountStore()
const plantBlacklistStore = usePlantBlacklistStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const statusStore = useStatusStore()
const { currentAccountId } = storeToRefs(accountStore)
const { blacklist, mode: blacklistMode } = storeToRefs(plantBlacklistStore)
const { settings } = storeToRefs(settingStore)
const { status } = storeToRefs(statusStore)

const loading = ref(false)
const list = ref<any[]>([])
const catalogSeeds = ref<any[]>([])
const sortKey = ref('exp')
const imageErrors = ref<Record<string | number, boolean>>({})
const batchLoading = ref(false)
const modeSaving = ref(false)
const quickAddSeedIds = ref<number[]>([])
const selectedBlacklistIds = ref<number[]>([])

const isWhitelistMode = computed(() => blacklistMode.value === 'whitelist')
const listModeLabel = computed(() => isWhitelistMode.value ? '白名单' : '黑名单')

type AnalysisTab = 'strategy' | 'blacklist' | 'seeds' | 'fruits' | 'items' | 'calculators'
type ConfigSection = 'seeds' | 'fruits' | 'items'

const activeTab = ref<AnalysisTab>('strategy')
const isConfigTab = computed(() => ['seeds', 'fruits', 'items'].includes(activeTab.value))
const configSection = computed(() => activeTab.value as ConfigSection)
const configTabs: Array<{ key: ConfigSection, icon: string, label: string }> = [
  { key: 'seeds', icon: 'i-carbon-sprout', label: '种子' },
  { key: 'fruits', icon: 'i-carbon-apple', label: '果实' },
  { key: 'items', icon: 'i-carbon-tool-box', label: '道具' },
]

const strategyLevel = ref(1)

watch(() => status.value?.status?.level, (newLevel) => {
  if (newLevel && Number(newLevel) > 0) {
    strategyLevel.value = Number(newLevel)
  }
}, { immediate: true })

const strategies = [
  {
    key: 'max_exp',
    label: '经验/时',
    metric: 'expPerHour',
    color: 'purple',
    icon: 'i-carbon-chart-line',
    unit: 'EXP',
    desc: '每小时经验收益最高',
  },
  {
    key: 'max_profit',
    label: '利润/时',
    metric: 'profitPerHour',
    color: 'amber',
    icon: 'i-carbon-currency-dollar',
    unit: '金币',
    desc: '每小时净利润最高',
  },
  {
    key: 'max_fert_exp',
    label: '普肥经验/时',
    metric: 'normalFertilizerExpPerHour',
    color: 'blue',
    icon: 'i-carbon-chemistry',
    unit: 'EXP',
    desc: '使用普通化肥后经验最高',
  },
  {
    key: 'max_fert_profit',
    label: '普肥利润/时',
    metric: 'normalFertilizerProfitPerHour',
    color: 'green',
    icon: 'i-carbon-money',
    unit: '金币',
    desc: '使用普通化肥后利润最高',
  },
  {
    key: 'level',
    label: '最高等级',
    metric: 'level',
    color: 'rose',
    icon: 'i-carbon-star',
    unit: 'Lv',
    desc: '等级最高的作物',
  },
]

const currentStrategy = computed(() => settings.value?.plantingStrategy || 'max_exp')
const currentStrategyLabel = computed(() => getPlantingStrategyLabel(currentStrategy.value))
const preferredSeedId = computed(() => settings.value?.preferredSeedId || 0)
const bagFallbackStrategy = computed(() => settings.value?.bagSeedFallbackStrategy || 'level')
const bagFallbackStrategyLabel = computed(() => getPlantingStrategyLabel(bagFallbackStrategy.value))

const currentStrategyBestPlant = computed(() => {
  if (currentStrategy.value === 'preferred' && preferredSeedId.value > 0) {
    const found = list.value.find((item: any) => Number(item.seedId) === Number(preferredSeedId.value))
    if (found)
      return found
    const fromCatalog = catalogSeeds.value.find((item: any) => Number(item.seedId) === Number(preferredSeedId.value))
    if (fromCatalog) {
      return {
        seedId: fromCatalog.seedId,
        name: fromCatalog.name,
        level: fromCatalog.requiredLevel,
        seasons: fromCatalog.seasons || 1,
        image: fromCatalog.image || '',
        isActivity: Boolean(fromCatalog.isActivity),
      }
    }
  }
  if (currentStrategy.value === 'bag_priority') {
    return null
  }
  if (currentStrategy.value === 'bag_smart') {
    return getStrategyBestPlant('max_exp')
  }
  return getStrategyBestPlant(currentStrategy.value)
})

function getStrategyBestPlant(strategyKey: string) {
  const strategy = strategies.find(s => s.key === strategyKey)
  if (!strategy)
    return null

  const metric = strategy.metric
  const filtered = list.value.filter((item) => {
    const level = item.level
    if (level === null || level === undefined)
      return true
    return Number(level) <= strategyLevel.value
  })

  if (filtered.length === 0)
    return null

  if (strategyKey === 'level') {
    return [...filtered].sort((a, b) => {
      const av = a.level ?? -1
      const bv = b.level ?? -1
      return bv - av
    })[0]
  }

  return [...filtered].sort((a, b) => {
    const av = Number(a[metric])
    const bv = Number(b[metric])
    if (!Number.isFinite(av) && !Number.isFinite(bv))
      return 0
    if (!Number.isFinite(av))
      return 1
    if (!Number.isFinite(bv))
      return -1
    return bv - av
  })[0]
}

function getStrategyAvailableCount() {
  return list.value.filter((item) => {
    const level = item.level
    if (level === null || level === undefined)
      return true
    return Number(level) <= strategyLevel.value
  }).length
}

function getColorClass(color: string, type: 'bg' | 'text' | 'border' | 'gradient') {
  const colorMap: Record<string, Record<string, string>> = {
    purple: {
      bg: 'bg-purple-100 dark:bg-purple-900/30',
      text: 'text-purple-600 dark:text-purple-400',
      border: 'border-purple-200 dark:border-purple-800',
      gradient: 'from-purple-500 to-purple-600',
    },
    blue: {
      bg: 'bg-blue-100 dark:bg-blue-900/30',
      text: 'text-blue-600 dark:text-blue-400',
      border: 'border-blue-200 dark:border-blue-800',
      gradient: 'from-blue-500 to-blue-600',
    },
    amber: {
      bg: 'bg-amber-100 dark:bg-amber-900/30',
      text: 'text-amber-600 dark:text-amber-400',
      border: 'border-amber-200 dark:border-amber-800',
      gradient: 'from-amber-500 to-amber-600',
    },
    green: {
      bg: 'bg-green-100 dark:bg-green-900/30',
      text: 'text-green-600 dark:text-green-400',
      border: 'border-green-200 dark:border-green-800',
      gradient: 'from-green-500 to-green-600',
    },
    rose: {
      bg: 'bg-rose-100 dark:bg-rose-900/30',
      text: 'text-rose-600 dark:text-rose-400',
      border: 'border-rose-200 dark:border-rose-800',
      gradient: 'from-rose-500 to-rose-600',
    },
  }
  return colorMap[color]?.[type] || ''
}

async function loadAnalytics() {
  if (!currentAccountId.value)
    return
  loading.value = true
  try {
    const res = await api.get(`/api/analytics`, {
      params: { sort: sortKey.value },
      headers: { 'x-account-id': currentAccountId.value },
    })
    const data = res.data.data
    if (Array.isArray(data)) {
      list.value = data
    }
    else {
      list.value = []
    }
  }
  catch (e) {
    console.error(e)
    list.value = []
  }
  finally {
    loading.value = false
  }
}

const allSeedPool = computed(() => {
  const map = new Map<number, { seedId: number, name: string, level?: number, image?: string }>()
  for (const item of catalogSeeds.value) {
    const id = Number(item?.seedId)
    if (id > 0)
      map.set(id, { seedId: id, name: String(item.name || `种子 #${id}`), level: item.requiredLevel, image: item.image || '' })
  }
  for (const item of list.value) {
    const id = Number(item?.seedId)
    if (id > 0) {
      const prev = map.get(id)
      map.set(id, {
        seedId: id,
        name: String(item.name || prev?.name || `种子 #${id}`),
        level: item.level ?? prev?.level,
        image: item.image || prev?.image || '',
      })
    }
  }
  return [...map.values()].sort((a, b) => Number(a.level ?? 999) - Number(b.level ?? 999) || a.seedId - b.seedId)
})

const quickAddOptions = computed(() =>
  allSeedPool.value
    .filter(item => !blacklist.value.includes(item.seedId))
    .map(item => ({
      value: item.seedId,
      label: `${item.name}（ID:${item.seedId}${item.level != null ? ` · Lv.${item.level}` : ''}）`,
    })),
)

async function handleSwitchListMode(nextMode: 'blacklist' | 'whitelist') {
  if (modeSaving.value || blacklistMode.value === nextMode)
    return
  modeSaving.value = true
  try {
    await plantBlacklistStore.setMode(nextMode)
    toast.success(nextMode === 'whitelist' ? '已切换为白名单模式（仅偷取名单内作物）' : '已切换为黑名单模式（跳过名单内作物）')
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '切换模式失败'))
  }
  finally {
    modeSaving.value = false
  }
}

async function handleQuickAddSeeds() {
  if (batchLoading.value || !quickAddSeedIds.value.length)
    return
  batchLoading.value = true
  try {
    const count = quickAddSeedIds.value.length
    await plantBlacklistStore.addAllToBlacklist([...quickAddSeedIds.value])
    quickAddSeedIds.value = []
    toast.success(`已将 ${count} 种作物加入偷菜${listModeLabel.value}`)
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '加入名单失败'))
  }
  finally {
    batchLoading.value = false
  }
}

async function handleAddAllToBlacklist() {
  if (batchLoading.value)
    return
  batchLoading.value = true
  try {
    const allSeedIds = allSeedPool.value.length
      ? allSeedPool.value.map(item => item.seedId)
      : list.value.map((item: any) => item.seedId)
    await plantBlacklistStore.addAllToBlacklist(allSeedIds)
    toast.success(`已将 ${allSeedIds.length} 种作物加入偷菜${listModeLabel.value}`)
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '批量加入失败'))
  }
  finally {
    batchLoading.value = false
  }
}

async function handleRemoveSelectedFromBlacklist() {
  if (batchLoading.value || !selectedBlacklistIds.value.length)
    return
  batchLoading.value = true
  try {
    const ids = [...selectedBlacklistIds.value]
    await plantBlacklistStore.removeBatchFromBlacklist(ids)
    selectedBlacklistIds.value = []
    toast.success(`已将 ${ids.length} 种作物移出偷菜${listModeLabel.value}`)
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '批量移出失败'))
  }
  finally {
    batchLoading.value = false
  }
}

async function handleRemoveOneFromBlacklist(seedId: number) {
  try {
    await plantBlacklistStore.removeFromBlacklist(seedId)
    selectedBlacklistIds.value = selectedBlacklistIds.value.filter(id => id !== seedId)
    toast.success(`已将「${getSeedNameById(seedId)}」移出偷菜${listModeLabel.value}`)
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '移出名单失败'))
  }
}

function toggleSelectBlacklistId(seedId: number) {
  if (selectedBlacklistIds.value.includes(seedId))
    selectedBlacklistIds.value = selectedBlacklistIds.value.filter(id => id !== seedId)
  else
    selectedBlacklistIds.value = [...selectedBlacklistIds.value, seedId]
}

function toggleSelectAllBlacklist() {
  if (selectedBlacklistIds.value.length === blacklist.value.length)
    selectedBlacklistIds.value = []
  else
    selectedBlacklistIds.value = [...blacklist.value]
}

async function handleClearBlacklist() {
  if (batchLoading.value)
    return
  batchLoading.value = true
  try {
    await plantBlacklistStore.clearBlacklist()
    selectedBlacklistIds.value = []
    toast.success(`已清空偷菜${listModeLabel.value}`)
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '清空名单失败'))
  }
  finally {
    batchLoading.value = false
  }
}

async function loadCatalogSeeds() {
  if (catalogSeeds.value.length > 0)
    return
  try {
    const res = await api.get('/api/config/seeds', { skipErrorToast: true } as any)
    if (Array.isArray(res?.data?.data))
      catalogSeeds.value = res.data.data
  }
  catch {
    // 忽略目录加载失败，保留排行数据显示
  }
}

onMounted(() => {
  loadAnalytics()
  loadCatalogSeeds()
  plantBlacklistStore.fetchBlacklist()
  if (currentAccountId.value) {
    settingStore.fetchSettings(currentAccountId.value)
  }
})

watch([currentAccountId, sortKey], () => {
  loadAnalytics()
  if (currentAccountId.value) {
    settingStore.fetchSettings(currentAccountId.value)
    plantBlacklistStore.fetchBlacklist()
  }
})

watch(blacklist, (ids) => {
  const valid = new Set(ids)
  selectedBlacklistIds.value = selectedBlacklistIds.value.filter(id => valid.has(id))
})

function formatLv(level: any) {
  if (level === null || level === undefined || level === '' || Number(level) < 0)
    return '未知'
  return String(level)
}

function getSeedMetaById(seedId: number) {
  return list.value.find((i: any) => Number(i.seedId) === seedId)
    || catalogSeeds.value.find((i: any) => Number(i.seedId) === seedId)
    || null
}

function getSeedNameById(seedId: number) {
  return getSeedMetaById(seedId)?.name || `蔬菜ID:${seedId}`
}
</script>

<template>
  <div class="page-stack space-y-4">
    <PageTabs v-model:value="activeTab" :inline="props.embedded" :compact="props.embedded">
      <NTab name="strategy">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-chart-line" />种植策略</span>
      </NTab>
      <NTab name="blacklist">
        <span class="inline-flex items-center gap-2">
          <span :class="isWhitelistMode ? 'i-carbon-checkmark-outline' : 'i-carbon-rule-cancelled'" />{{ listModeLabel }}
          <span
            v-if="blacklist.length"
            class="rounded-full px-2 py-0.5 text-xs"
            :class="isWhitelistMode
              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'
              : 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300'"
          >
            {{ blacklist.length }}
          </span>
        </span>
      </NTab>
      <NTab v-for="tab in configTabs" :key="tab.key" :name="tab.key">
        <span class="inline-flex items-center gap-2"><span :class="tab.icon" />{{ tab.label }}</span>
      </NTab>
      <NTab name="calculators">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-calculator" />计算器</span>
      </NTab>
    </PageTabs>

    <div>
      <FarmCalculators v-if="activeTab === 'calculators'" />
      <div v-else-if="activeTab === 'strategy'" class="space-y-4">
        <div class="overflow-hidden border farm-card border-blue-200 rounded-2xl from-blue-50 to-indigo-50 bg-gradient-to-r shadow-md dark:border-blue-800 dark:from-blue-900/20 dark:to-indigo-900/20">
          <div class="p-4">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-3">
                <span class="i-carbon-center-circle text-xl text-blue-500" />
                <div>
                  <h3 class="text-gray-700 font-semibold dark:text-gray-300">
                    当前策略: {{ currentStrategyLabel }}
                  </h3>
                  <p class="text-xs text-gray-500 dark:text-gray-400">
                    与设置页种植策略同步
                  </p>
                </div>
              </div>
            </div>

            <div v-if="currentStrategy === 'bag_priority'" class="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
              背包种子优先策略：优先按背包优先级种植库存种子，用完后回退至「{{ bagFallbackStrategyLabel }}」。具体种植内容取决于背包中实际持有的种子。
            </div>
            <div v-else-if="currentStrategy === 'bag_smart'" class="mt-3 space-y-3">
              <div class="rounded-lg bg-blue-50/90 px-3 py-2 text-sm text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                背包智能比较策略：优先种植背包中的活动种子，再比较背包库存与商店最佳作物的经验/金币收益；无更优库存时自动回退至商店「最大经验/时」作物。
              </div>
              <div v-if="currentStrategyBestPlant" class="flex items-center gap-3">
                <div class="h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden border border-blue-200 rounded-lg bg-white dark:border-blue-700 dark:bg-gray-800">
                  <img
                    v-if="currentStrategyBestPlant.image && !imageErrors[currentStrategyBestPlant.seedId]"
                    :src="currentStrategyBestPlant.image"
                    alt=""
                    class="h-10 w-10 object-contain"
                    loading="lazy"
                    @error="imageErrors[currentStrategyBestPlant.seedId] = true"
                  >
                  <span v-else class="i-carbon-sprout text-2xl text-gray-400" />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-xs text-gray-500 dark:text-gray-400">
                    商店回退参考（最大经验/时）
                  </div>
                  <div class="text-gray-800 font-bold dark:text-gray-100">
                    {{ currentStrategyBestPlant.name }}
                    <span class="ml-1 text-xs text-gray-500">Lv{{ formatLv(currentStrategyBestPlant.level) }}</span>
                    <span class="ml-1 text-xs text-gray-400">{{ currentStrategyBestPlant.seasons }}季</span>
                  </div>
                  <div class="mt-1 flex flex-wrap gap-3 text-xs">
                    <span v-if="currentStrategyBestPlant.expPerHour" class="text-purple-600 dark:text-purple-400">经验/时: {{ currentStrategyBestPlant.expPerHour }}</span>
                    <span v-if="currentStrategyBestPlant.profitPerHour" class="text-amber-600 dark:text-amber-400">利润/时: {{ currentStrategyBestPlant.profitPerHour }}</span>
                  </div>
                </div>
              </div>
            </div>
            <div v-else-if="currentStrategyBestPlant" class="mt-3 flex items-center gap-3">
              <div class="h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden border border-blue-200 rounded-lg bg-white dark:border-blue-700 dark:bg-gray-800">
                <img
                  v-if="currentStrategyBestPlant.image && !imageErrors[currentStrategyBestPlant.seedId]"
                  :src="currentStrategyBestPlant.image"
                  alt=""
                  class="h-10 w-10 object-contain"
                  loading="lazy"
                  @error="imageErrors[currentStrategyBestPlant.seedId] = true"
                >
                <span v-else class="i-carbon-sprout text-2xl text-gray-400" />
              </div>
              <div class="flex-1">
                <div class="text-gray-800 font-bold dark:text-gray-100">
                  {{ currentStrategyBestPlant.name }}
                  <span class="ml-1 text-xs text-gray-500">Lv{{ formatLv(currentStrategyBestPlant.level) }}</span>
                  <span class="ml-1 text-xs text-gray-400">{{ currentStrategyBestPlant.seasons }}季</span>
                  <span v-if="currentStrategyBestPlant.isActivity" class="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-700 font-medium dark:bg-amber-900/40 dark:text-amber-300">活动种子</span>
                </div>
                <div class="mt-1 flex flex-wrap gap-3 text-xs">
                  <span v-if="currentStrategyBestPlant.expPerHour" class="text-purple-600 dark:text-purple-400">经验/时: {{ currentStrategyBestPlant.expPerHour }}</span>
                  <span v-if="currentStrategyBestPlant.profitPerHour" class="text-amber-600 dark:text-amber-400">利润/时: {{ currentStrategyBestPlant.profitPerHour }}</span>
                  <span v-if="currentStrategyBestPlant.normalFertilizerExpPerHour" class="text-blue-600 dark:text-blue-400">普肥经验/时: {{ currentStrategyBestPlant.normalFertilizerExpPerHour }}</span>
                  <span v-if="currentStrategyBestPlant.normalFertilizerProfitPerHour" class="text-green-600 dark:text-green-400">普肥利润/时: {{ currentStrategyBestPlant.normalFertilizerProfitPerHour }}</span>
                </div>
              </div>
            </div>
            <div v-else class="mt-3 text-sm text-gray-400">
              暂无可种植作物
            </div>
          </div>
        </div>

        <div class="overflow-hidden border farm-card border-gray-200 rounded-2xl bg-white shadow-md dark:border-gray-700 dark:bg-gray-800">
          <div class="border-b border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-700/50">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-3">
                <span class="i-carbon-chart-line text-xl text-blue-500" />
                <div>
                  <h3 class="text-gray-700 font-semibold dark:text-gray-300">
                    策略对比
                  </h3>
                  <p class="text-xs text-gray-500 dark:text-gray-400">
                    各策略下可种植的最优作物
                  </p>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <span class="text-sm text-gray-500">参考等级:</span>
                <NInputNumber
                  v-model:value="strategyLevel"
                  class="w-24"
                  :min="1"
                  :max="200"
                  :show-button="false"
                  size="small"
                />
              </div>
            </div>
          </div>

          <div class="p-4">
            <div class="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
              <div
                v-for="strategy in strategies"
                :key="strategy.key"
                class="overflow-hidden border cartoon-card rounded-2xl bg-white transition-shadow dark:bg-gray-800 hover:shadow-md"
                :class="[
                  getColorClass(strategy.color, 'border'),
                  currentStrategy === strategy.key ? 'ring-2 ring-blue-400 dark:ring-blue-500' : '',
                ]"
              >
                <div class="p-3">
                  <div class="mb-2 flex items-center gap-2">
                    <div
                      class="h-7 w-7 flex shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white"
                      :class="getColorClass(strategy.color, 'gradient')"
                    >
                      <div class="text-sm" :class="strategy.icon" />
                    </div>
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-sm font-semibold" :class="getColorClass(strategy.color, 'text')">
                        {{ strategy.label }}
                      </div>
                      <div v-if="currentStrategy === strategy.key" class="text-[10px] text-blue-500 font-medium dark:text-blue-400">
                        当前策略
                      </div>
                    </div>
                  </div>

                  <div v-if="getStrategyBestPlant(strategy.key)" class="space-y-2">
                    <div class="flex items-center gap-2">
                      <div class="h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden border rounded-lg bg-gray-50 dark:border-gray-600 dark:bg-gray-700" :class="getColorClass(strategy.color, 'border')">
                        <img
                          v-if="getStrategyBestPlant(strategy.key)?.image && !imageErrors[getStrategyBestPlant(strategy.key)?.seedId]"
                          :src="getStrategyBestPlant(strategy.key)?.image"
                          alt=""
                          class="h-8 w-8 object-contain"
                          loading="lazy"
                          @error="imageErrors[getStrategyBestPlant(strategy.key)?.seedId] = true"
                        >
                        <span v-else class="i-carbon-sprout text-lg text-gray-400" />
                      </div>
                      <div class="min-w-0 flex-1">
                        <div class="truncate text-sm text-gray-800 font-medium dark:text-gray-200">
                          {{ getStrategyBestPlant(strategy.key)?.name }}
                        </div>
                        <div class="text-xs text-gray-500">
                          Lv{{ formatLv(getStrategyBestPlant(strategy.key)?.level) }}
                        </div>
                      </div>
                    </div>
                    <div class="rounded-md bg-gray-50 px-2 py-1.5 dark:bg-gray-900/50">
                      <div class="flex items-baseline justify-between">
                        <span class="text-xs text-gray-500">{{ strategy.unit }}/时</span>
                        <span class="text-base font-bold" :class="getColorClass(strategy.color, 'text')">
                          {{ getStrategyBestPlant(strategy.key)?.[strategy.metric] }}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div v-else class="py-3 text-center text-xs text-gray-400">
                    暂无可种植作物
                  </div>
                </div>
              </div>
            </div>

            <div class="mt-3 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <span class="i-carbon-idea" />
              <span>可种植 {{ getStrategyAvailableCount() }}/{{ list.length }} 种作物 · 蓝色边框为当前设置的种植策略</span>
            </div>
          </div>
        </div>
      </div>

      <div v-if="activeTab === 'blacklist'" class="farm-card overflow-hidden rounded-2xl p-4 sm:p-5">
        <div class="mb-4 flex flex-col items-stretch gap-3 border-b border-[var(--ui-border)] pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div class="min-w-0 flex items-center gap-3">
            <span class="h-9 w-9 grid shrink-0 place-items-center border border-[var(--glass-border)] rounded-xl bg-[var(--ui-surface-soft)]">
              <img src="/nav-icons/op-steal.svg" alt="" width="20" height="20" class="h-5 w-5 object-contain" aria-hidden="true">
            </span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-[15px] text-[var(--ui-ink)] font-semibold">
                  偷菜{{ listModeLabel }}
                </h3>
                <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="偷菜名单模式">
                  <button
                    type="button"
                    role="tab"
                    :aria-selected="!isWhitelistMode"
                    :class="{ 'is-active': !isWhitelistMode }"
                    :disabled="modeSaving"
                    @click="handleSwitchListMode('blacklist')"
                  >
                    <span>黑名单模式</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    :aria-selected="isWhitelistMode"
                    :class="{ 'is-active': isWhitelistMode }"
                    :disabled="modeSaving"
                    @click="handleSwitchListMode('whitelist')"
                  >
                    <span>白名单模式</span>
                  </button>
                </div>
              </div>
              <p class="mt-1 text-xs text-[var(--ui-muted)]">
                <template v-if="isWhitelistMode">
                  白名单模式：自动偷菜时仅偷取下方名单内的作物，游戏新增作物不会误偷（名单为空时不偷菜），不影响自己种植。
                </template>
                <template v-else>
                  黑名单模式：加入下方名单的作物在自动偷菜时会被跳过，其余作物正常偷取，不影响自己种植。
                </template>
              </p>
            </div>
          </div>
          <div class="w-full flex flex-wrap items-center gap-2 lg:w-auto">
            <NButton
              v-if="selectedBlacklistIds.length > 0"
              size="small"
              type="warning"
              secondary
              :disabled="batchLoading"
              :loading="batchLoading"
              @click="handleRemoveSelectedFromBlacklist"
            >
              批量移出 ({{ selectedBlacklistIds.length }})
            </NButton>
            <NButton
              size="small"
              type="warning"
              secondary
              :disabled="batchLoading || (allSeedPool.length === 0 && list.length === 0)"
              :loading="batchLoading"
              @click="handleAddAllToBlacklist"
            >
              <template #icon>
                <span class="i-carbon-add" />
              </template>
              一键全部加入
            </NButton>
            <NButton
              v-if="blacklist.length > 0"
              size="small"
              type="error"
              secondary
              :disabled="batchLoading"
              @click="handleClearBlacklist"
            >
              <span class="i-carbon-trash-can mr-1" />
              清空{{ listModeLabel }}
            </NButton>
          </div>
        </div>

        <div class="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div class="min-w-0 flex-1">
            <NSelect
              v-model:value="quickAddSeedIds"
              multiple
              filterable
              clearable
              :options="quickAddOptions"
              :placeholder="`直接搜索作物名称或 ID 加入偷菜${listModeLabel}…`"
            />
          </div>
          <NButton
            type="primary"
            size="medium"
            :disabled="batchLoading || quickAddSeedIds.length === 0"
            :loading="batchLoading"
            @click="handleQuickAddSeeds"
          >
            加入{{ listModeLabel }}{{ quickAddSeedIds.length ? ` (${quickAddSeedIds.length})` : '' }}
          </NButton>
        </div>

        <div>
          <div v-if="blacklist.length === 0" class="py-8 text-center text-gray-500 dark:text-gray-400">
            {{ isWhitelistMode ? '当前白名单为空，请在上方搜索添加需要偷取的作物，或在「种子」页批量勾选加入' : '暂无黑名单作物，可在上方搜索添加或在「种子」页直接切换' }}
          </div>
          <template v-else>
            <div class="mb-2 flex items-center justify-between text-xs text-[var(--ui-muted)]">
              <label class="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  :checked="selectedBlacklistIds.length > 0 && selectedBlacklistIds.length === blacklist.length"
                  @change="toggleSelectAllBlacklist"
                >
                <span>全选当前 {{ blacklist.length }} 种作物</span>
              </label>
              <span v-if="selectedBlacklistIds.length">已选 {{ selectedBlacklistIds.length }} 项</span>
            </div>
            <div class="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <div
                v-for="seedId in blacklist"
                :key="seedId"
                class="flex items-center justify-between gap-3 border border-[var(--ui-border)] rounded-xl bg-[var(--ui-surface-soft)] px-3 py-2.5"
              >
                <div class="min-w-0 flex items-center gap-3">
                  <input
                    type="checkbox"
                    :checked="selectedBlacklistIds.includes(seedId)"
                    :aria-label="`选择 ${getSeedNameById(seedId)}`"
                    @change="toggleSelectBlacklistId(seedId)"
                  >
                  <div class="relative h-9 w-9 flex shrink-0 items-center justify-center overflow-hidden border border-[var(--ui-border)] rounded-lg bg-[var(--ui-bg-soft)]">
                    <img
                      v-if="getSeedMetaById(seedId)?.image"
                      :src="getSeedMetaById(seedId)?.image"
                      alt=""
                      class="h-7 w-7 object-contain"
                      loading="lazy"
                    >
                    <span v-else class="i-carbon-sprout text-lg text-gray-400" />
                  </div>
                  <div class="min-w-0">
                    <div class="truncate text-sm text-[var(--ui-ink)] font-medium">
                      {{ getSeedNameById(seedId) }}
                    </div>
                    <div class="text-xs text-[var(--ui-muted)]">
                      ID: {{ seedId }}
                    </div>
                  </div>
                </div>
                <NButton
                  type="error"
                  secondary
                  size="small"
                  @click="handleRemoveOneFromBlacklist(seedId)"
                >
                  移出{{ listModeLabel }}
                </NButton>
              </div>
            </div>
          </template>
        </div>
      </div>

      <ConfigManage v-if="isConfigTab" :section="configSection" />
    </div>
  </div>
</template>
