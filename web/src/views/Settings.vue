<script setup lang="ts">
import type { ReleasesSummary, RollbackReleaseItem } from '@/components/settings/ReleaseRollbackPanel.vue'
import type { SeedCatalogEntry } from '@/utils/planting-strategy'
import { NButton } from 'naive-ui/es/button'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import AccountModal from '@/components/AccountModal.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import AutomationSettingsForm from '@/components/settings/AutomationSettingsForm.vue'
import BagSeedPriorityItem from '@/components/settings/BagSeedPriorityItem.vue'
import HarvestLinkSettings from '@/components/settings/HarvestLinkSettings.vue'
import PanelUsersSettings from '@/components/settings/PanelUsersSettings.vue'
import PlantingOverridesSettings from '@/components/settings/PlantingOverridesSettings.vue'
import QqGatewaySettings from '@/components/settings/QqGatewaySettings.vue'
import RanchSettingsForm from '@/components/settings/RanchSettingsForm.vue'
import ReleaseRollbackPanel from '@/components/settings/ReleaseRollbackPanel.vue'
import RestaurantSettingsForm from '@/components/settings/RestaurantSettingsForm.vue'
import RuntimeEnvironmentSettings from '@/components/settings/RuntimeEnvironmentSettings.vue'
import SettingsSaveBar from '@/components/settings/SettingsSaveBar.vue'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import StrategySettingsCard from '@/components/settings/StrategySettingsCard.vue'
import StrategyTemplates from '@/components/settings/StrategyTemplates.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseDateTimeInput from '@/components/ui/BaseDateTimeInput.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import QuietHoursFields from '@/components/ui/QuietHoursFields.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { resolveSettingsTab, visibleSettingsTabs } from '@/router/settings-tabs'
import { getAccountLoginLabel, getPlatformClass, useAccountStore } from '@/stores/account'
import { useAppUpdateStore } from '@/stores/app-update'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import { saveSettingsToAllAccounts } from '@/utils/bulk-account-settings'
import {
  DEFAULT_MYSTERY_SHOP_BUY_TYPES,
  DEFAULT_MYSTERY_SHOP_SEED_TIERS,
  normalizeMysteryShopBuyTypes,
  normalizeMysteryShopSeedIds,
  normalizeMysteryShopSeedTiers,
} from '@/utils/mystery-shop'
import {
  BAG_FALLBACK_STRATEGY_OPTIONS,
  buildPreferredSeedOptions,
  mergeSeedCatalog,
  PLANTING_STRATEGY_OPTIONS,
} from '@/utils/planting-strategy'

const fertilizerLandTypeOptions = [
  { label: '蓝晶土地', value: 'blue-crystal' },
  { label: '紫金土地', value: 'purple-gold' },
  { label: '金土地', value: 'gold' },
  { label: '黑土地', value: 'black' },
  { label: '红土地', value: 'red' },
  { label: '普通土地', value: 'normal' },
]

const router = useRouter()
const route = useRoute()
const inRanch = computed(() => route.meta.gameSpace === 'ranch')
const inRestaurant = computed(() => route.meta.gameSpace === 'restaurant')
const accountStore = useAccountStore()
const userStore = useUserStore()
const settingStore = useSettingStore()
const statusStore = useStatusStore()
const appUpdateStore = useAppUpdateStore()
const toast = useToastStore()

const settingsSection = computed(() => route.meta.settingsSection === 'configuration' ? 'configuration' : 'general')
const configuration = computed(() => settingsSection.value === 'configuration')
const canManageUsers = computed(() => userStore.userInfo?.role === 'admin')
const tabs = computed(() => visibleSettingsTabs(settingsSection.value, canManageUsers.value))
const NotificationSettingsPanel = defineAsyncComponent(() => import('@/components/settings/NotificationSettings.vue'))
const AccountSecurityPanel = defineAsyncComponent(() => import('@/components/settings/AccountSecuritySettings.vue'))
const OfficialResourcesPanel = defineAsyncComponent(() => import('@/components/settings/OfficialResourcesPanel.vue'))
const RuntimeDiagnosticsPanel = defineAsyncComponent(() => import('@/components/settings/RuntimeDiagnosticsPanel.vue'))
const SecurityAuditPanel = defineAsyncComponent(() => import('@/components/settings/SecurityAuditPanel.vue'))
const RuntimeMonitorPanel = defineAsyncComponent(() => import('@/components/settings/RuntimeMonitorPanel.vue'))
const tabStorageKey = computed(() => configuration.value ? 'configuration-active-tab' : 'general-settings-active-tab')
const activeTab = computed(() => {
  const stored = localStorage.getItem(tabStorageKey.value) ?? localStorage.getItem('settings-active-tab')
  const tab = !configuration.value && route.hash === '#admin-credentials' && route.query.tab === 'system' ? 'security' : route.query.tab
  return resolveSettingsTab(settingsSection.value, tab, stored === 'user' ? 'system' : stored, canManageUsers.value)
})

watch(activeTab, (tab) => {
  localStorage.setItem(tabStorageKey.value, tab)
}, { immediate: true })

function setActiveTab(value: string) {
  if (tabs.value.some(tab => tab.key === value) && value !== activeTab.value)
    void router.replace({ query: { ...route.query, tab: value, section: value === 'automation' ? route.query.section : undefined }, hash: '' })
}

watch([() => route.query.tab, () => route.query.systemTab, canManageUsers], ([tab, tool, admin]) => {
  const target = tab === 'runtime-diagnostics' || tab === 'official-resources' ? tab : tool
  if (!configuration.value && admin && (target === 'runtime-diagnostics' || target === 'official-resources'))
    void router.replace({ query: { ...route.query, tab: 'system', systemTab: undefined }, hash: `#system-${target}` })
}, { immediate: true })
const systemTools = ref<HTMLElement | null>(null)
watch([systemTools, () => route.hash], ([host, hash]) => {
  if (host && (hash === '#system-runtime-diagnostics' || hash === '#system-official-resources'))
    host.querySelector(hash)?.scrollIntoView({ block: 'start' })
}, { flush: 'post' })

const modalVisible = ref(false)
const modalConfig = ref({
  title: '',
  message: '',
  type: 'primary' as 'primary' | 'danger',
  isAlert: true,
})

function showAlert(message: string, type: 'primary' | 'danger' = 'primary') {
  modalConfig.value = {
    title: type === 'danger' ? '错误' : '提示',
    message,
    type,
    isAlert: true,
  }
  modalVisible.value = true
}

// ==================== 账号管理 ====================
const { accounts, loading: accountsLoading, currentAccountId } = storeToRefs(accountStore)
const { status: runtimeStatus } = storeToRefs(statusStore)
const analyticsSortByMap: Record<string, string> = {
  max_exp: 'exp',
  max_fert_exp: 'fert',
  max_profit: 'profit',
  max_fert_profit: 'fert_profit',
}
const automationSaving = ref(false)
const harvestLinkSummary = ref<{ text: string, active: boolean }>({ text: '账号关联', active: false })

const showModal = ref(false)
const showDeleteConfirm = ref(false)
const deleteLoading = ref(false)
const editingAccount = ref<any>(null)
const accountToDelete = ref<any>(null)
const showClearStoppedConfirm = ref(false)
const clearStoppedLoading = ref(false)
const accountAvatarErrors = ref<Set<string>>(new Set())

function getAccountAvatar(account: any) {
  const accountId = String(account?.id || '')
  const liveAccountId = String(runtimeStatus.value?.accountId || '')
  const liveAvatar = accountId && accountId === liveAccountId
    ? String(runtimeStatus.value?.status?.avatarUrl || '').trim()
    : ''
  return liveAvatar || String(account?.avatar || '').trim()
}

function canShowAccountAvatar(account: any) {
  const accountId = String(account?.id || '')
  return !!getAccountAvatar(account) && !accountAvatarErrors.value.has(accountId)
}

function handleAccountAvatarError(account: any) {
  const accountId = String(account?.id || '')
  if (accountId)
    accountAvatarErrors.value.add(accountId)
}

const stoppedAccounts = computed(() => accounts.value.filter((acc: any) => !acc.running && !acc.yybScan?.pending))
const stoppedAccountsCount = computed(() => stoppedAccounts.value.length)

onMounted(async () => {
  if (!userStore.userInfo)
    await userStore.fetchUserInfo()
  const isAdmin = userStore.userInfo?.role === 'admin'
  await accountStore.fetchAccounts()
  if (!currentAccountId.value && accounts.value.length > 0 && accounts.value[0]) {
    accountStore.selectAccount(String(accounts.value[0].id))
  }
  if (currentAccountId.value)
    await loadStrategyData(currentAccountId.value)
  else if (isAdmin)
    await settingStore.fetchSettings('')
  if (!configuration.value) {
    if (isAdmin)
      await loadUpdateStatus()
  }
})

function openSettings(account: any) {
  accountStore.selectAccount(account.id)
  const targetName = inRanch.value ? 'ranch-Configuration' : inRestaurant.value ? 'restaurant-Configuration' : 'Configuration'
  void router.push({ name: targetName, query: { tab: 'strategy' } })
}

function openAddModal() {
  editingAccount.value = null
  showModal.value = true
}

function openEditModal(account: any) {
  editingAccount.value = { ...account }
  showModal.value = true
}

async function handleDelete(account: any) {
  accountToDelete.value = account
  showDeleteConfirm.value = true
}

async function confirmDelete() {
  if (accountToDelete.value) {
    try {
      deleteLoading.value = true
      await accountStore.deleteAccount(accountToDelete.value.id)
      accountToDelete.value = null
      showDeleteConfirm.value = false
    }
    finally {
      deleteLoading.value = false
    }
  }
}

async function toggleAccount(account: any) {
  const id = String(account?.id || '')
  if (!id || accountStore.getAccountTransition(id))
    return
  if (account.running || account.yybScan?.pending) {
    await accountStore.stopAccount(id)
  }
  else {
    await accountStore.startAccount(id)
  }
}

async function handleSaved(savedId?: string) {
  await accountStore.fetchAccounts()
  if (savedId)
    accountStore.selectAccount(savedId)
}

function selectAccount(account: any) {
  if (!account || !account.id)
    return
  accountStore.selectAccount(String(account.id))
}

function openClearStoppedConfirm() {
  if (stoppedAccountsCount.value === 0) {
    showAlert('没有已停止的账号需要清理', 'primary')
    return
  }
  showClearStoppedConfirm.value = true
}

async function confirmClearStopped() {
  clearStoppedLoading.value = true
  try {
    const stoppedIds = stoppedAccounts.value.map((acc: any) => acc.id)
    let deletedCount = 0
    for (const id of stoppedIds) {
      try {
        await accountStore.deleteAccount(id)
        deletedCount++
      }
      catch (e) {
        console.error(`删除账号 ${id} 失败:`, e)
      }
    }
    showClearStoppedConfirm.value = false
    showAlert(`成功清理 ${deletedCount} 个已停止的账号`, 'primary')
    await accountStore.fetchAccounts()
  }
  finally {
    clearStoppedLoading.value = false
  }
}

// ==================== 策略设置 ====================
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)
const pauseDateTime = ref<number | null>(null)
const pausePanelOpen = ref(false)
const pauseSaving = ref(false)
const pauseClock = ref(Date.now())
const activePauseUntil = computed(() => settings.value.automationPausedUntil > pauseClock.value
  ? settings.value.automationPausedUntil
  : 0)

watch(currentAccountId, () => {
  pauseDateTime.value = null
  pausePanelOpen.value = false
})

async function saveAutomationPause(resume: boolean) {
  const accountId = currentAccountId.value
  if (!accountId || accountId !== loadedAccountId.value || pauseSaving.value)
    return
  const until = resume ? 0 : pauseDateTime.value ?? 0
  if (!resume && (!Number.isFinite(until) || until <= Date.now())) {
    toast.error('请选择晚于当前时间的恢复时间')
    return
  }

  pauseSaving.value = true
  try {
    const result = await settingStore.saveSettings(accountId, { automationPausedUntil: until })
    if (currentAccountId.value !== accountId)
      return
    if (result.ok)
      toast.success(resume ? '已恢复自动任务' : '已暂停自动任务')
    else
      toast.error(result.error || '自动任务设置保存失败')
    pauseClock.value = Date.now()
  }
  finally {
    pauseSaving.value = false
  }
}

const pauseClockTimer = setInterval(() => {
  pauseClock.value = Date.now()
}, 1000)
onBeforeUnmount(() => clearInterval(pauseClockTimer))

interface SeedOptionItem {
  seedId: number
  name: string
  requiredLevel: number
  price: number
  locked?: boolean
  soldOut?: boolean
  plantSize?: number
}

const seedOptions = ref<SeedOptionItem[]>([])
const catalogSeeds = ref<SeedCatalogEntry[]>([])
const seedOptionsRevision = ref(0)
const strategySaving = ref(false)
let catalogSeedsLoaded = false
let catalogSeedsLoadingPromise: Promise<void> | null = null
let strategyLoadRevision = 0
let seedOptionsRequestRevision = 0
let bagSeedsRequestRevision = 0
let seedOptionsRequestAccountId = ''
let seedOptionsLoadedAccountId = ''
let bagSeedsRequestAccountId = ''
let bagSeedsLoadedAccountId = ''
let bagSortRequestRevision = 0
let previewRequestRevision = 0

async function ensureCatalogSeedsLoaded() {
  if (catalogSeedsLoaded)
    return
  if (catalogSeedsLoadingPromise)
    return catalogSeedsLoadingPromise
  catalogSeedsLoadingPromise = (async () => {
    try {
      const { data } = await api.get('/api/config/seeds', { skipErrorToast: true } as any)
      if (data?.ok && Array.isArray(data.data)) {
        catalogSeeds.value = data.data
        catalogSeedsLoaded = true
      }
    }
    catch {
      // 目录拉取失败时保留商店与背包种子列表
    }
    finally {
      catalogSeedsLoadingPromise = null
    }
  })()
  return catalogSeedsLoadingPromise
}

// 游戏本地配置的种子名称（seedId -> name），与后端 getBagSeeds 的名称来源（Plant.json）同源。
const plantNameBySeedId = ref(new Map<number, string>())
let plantConfigLoaded = false

async function ensurePlantConfigLoaded() {
  if (plantConfigLoaded)
    return
  plantConfigLoaded = true
  try {
    const res = await api.get('/game-config/Plant.json', { skipErrorToast: true } as any)
    const plants = Array.isArray(res?.data) ? res.data : []
    plantNameBySeedId.value = new Map(
      plants
        .map((plant: any): [number, string] => [Number(plant?.seed_id) || 0, String(plant?.name || '').trim()])
        .filter(([seedId, name]) => seedId > 0 && !!name),
    )
  }
  catch {
    // 静态配置加载失败时保持按种子 ID 显示
  }
}

const localStrategySettings = ref({
  plantingStrategy: 'max_exp',
  preferredSeedId: 0,
  bagSeedPriority: [] as number[],
  bagSeedMultiLandReservationEnabled: false,
  bagSeedLandTypes: {} as Record<string, string[]>,
  plantingLandOverrides: {} as Record<string, number>,
  twoByTwoRegion: [] as number[],
  bagSeedFallbackStrategy: 'level',
  stealDelaySeconds: 0,
  plantOrderRandom: false,
  plantDelaySeconds: 0,
  intervals: { farmMin: 2, farmMax: 5, friendMin: 10, friendMax: 15, protectDogHelpMin: 30, protectDogHelpMax: 30 },
  friendQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
  friendStealQuietHours: { enabled: false, start: '23:00', end: '07:00' },
})

const plantingStrategyOptions = PLANTING_STRATEGY_OPTIONS

interface BagSeedItem {
  seedId: number
  name: string
  count: number
  requiredLevel: number
  plantSize: number
  image?: string
}

const bagSeeds = ref<BagSeedItem[]>([])
const bagSeedsLoading = ref(false)
const bagSeedsError = ref<string | null>(null)
const draggingBagSeedId = ref<number | null>(null)

const visibleBagSeedIds = computed(() => bagSeeds.value.map(seed => seed.seedId))

function normalizeVisibleBagSeedOrder(priority: number[] = localStrategySettings.value.bagSeedPriority) {
  const visibleIds = visibleBagSeedIds.value
  const visibleSet = new Set(visibleIds)
  const normalized: number[] = []
  for (const seedId of priority || []) {
    const id = Number(seedId)
    if (visibleSet.has(id) && !normalized.includes(id))
      normalized.push(id)
  }
  for (const seedId of visibleIds) {
    if (!normalized.includes(seedId))
      normalized.push(seedId)
  }
  return normalized
}

function mergeVisibleBagSeedOrder(visibleOrder: number[]) {
  const visibleIds = visibleBagSeedIds.value
  const visibleSet = new Set(visibleIds)
  const normalizedVisible = normalizeVisibleBagSeedOrder(visibleOrder)
  const existing = [...new Set((localStrategySettings.value.bagSeedPriority || [])
    .map(Number)
    .filter(id => Number.isFinite(id) && id > 0))]
  const merged: number[] = []
  let visibleIndex = 0

  for (const seedId of existing) {
    if (visibleSet.has(seedId)) {
      const replacement = normalizedVisible[visibleIndex++]
      if (replacement !== undefined && !merged.includes(replacement))
        merged.push(replacement)
    }
    else if (!merged.includes(seedId)) {
      // 暂时缺货的种子保留原有优先级位置，重新入库后仍按原顺序执行。
      merged.push(seedId)
    }
  }
  while (visibleIndex < normalizedVisible.length) {
    const seedId = normalizedVisible[visibleIndex++]!
    if (!merged.includes(seedId))
      merged.push(seedId)
  }
  return merged
}

const sortedBagSeeds = computed(() => {
  const itemMap = new Map(bagSeeds.value.map(seed => [seed.seedId, seed]))
  return normalizeVisibleBagSeedOrder()
    .map(seedId => itemMap.get(seedId))
    .filter((seed): seed is BagSeedItem => !!seed)
})

function setBagSeedLandTypes(seedId: number, types: string[]) {
  const next = { ...localStrategySettings.value.bagSeedLandTypes }
  // 按固定顺序收敛；不勾或勾满都等价于不限制，直接去掉该 seedId。
  const normalized = fertilizerLandTypeOptions
    .map(option => option.value)
    .filter(value => types.includes(value))
  if (normalized.length === 0 || normalized.length === fertilizerLandTypeOptions.length)
    delete next[String(seedId)]
  else
    next[String(seedId)] = normalized
  localStrategySettings.value.bagSeedLandTypes = next
}

// 设置页只列背包里现有的种子，缺货种子的限制仍保留，这里显式列出以免出现看不见的规则。
const orphanRestrictedSeeds = computed(() => {
  // 背包列表未加载时无法判断谁真的缺货，此时不显示，避免误清除已有限制。
  if (bagSeeds.value.length === 0)
    return []
  const visible = new Set(visibleBagSeedIds.value)
  return Object.entries(localStrategySettings.value.bagSeedLandTypes)
    .map(([seedId, types]) => ({ seedId: Number(seedId), types: types || [] }))
    .filter(item => item.seedId > 0 && item.types.length > 0 && !visible.has(item.seedId))
    .sort((a, b) => a.seedId - b.seedId)
    .map((item) => {
      const labels = fertilizerLandTypeOptions
        .filter(option => item.types.includes(option.value))
        .map(option => option.label)
      return {
        seedId: item.seedId,
        name: plantNameBySeedId.value.get(item.seedId) || `种子 #${item.seedId}`,
        scope: `仅种 ${labels.join('、')}`,
      }
    })
})

function isAccountConnected(accountId: string) {
  return String(runtimeStatus.value?.accountId || '') === String(accountId)
    && runtimeStatus.value?.connection?.connected === true
}

async function fetchSeedOptions(accountId: string) {
  if (
    !accountId
    || !isAccountConnected(accountId)
    || seedOptionsRequestAccountId === accountId
    || seedOptionsLoadedAccountId === accountId
  ) {
    return
  }
  const requestRevision = ++seedOptionsRequestRevision
  seedOptionsRequestAccountId = accountId
  try {
    const { data } = await api.get('/api/seeds', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (requestRevision !== seedOptionsRequestRevision || accountId !== currentAccountId.value)
      return
    seedOptions.value = data?.ok ? (data.data || []) : []
    seedOptionsRevision.value++
    if (accountId === currentAccountId.value)
      seedOptionsLoadedAccountId = accountId
  }
  catch {
    if (requestRevision === seedOptionsRequestRevision && accountId === currentAccountId.value) {
      seedOptions.value = []
      seedOptionsRevision.value++
      seedOptionsLoadedAccountId = accountId
    }
  }
  finally {
    if (seedOptionsRequestAccountId === accountId)
      seedOptionsRequestAccountId = ''
  }
}

async function fetchBagSeeds(accountId = currentAccountId.value) {
  if (
    !accountId
    || !isAccountConnected(accountId)
    || bagSeedsRequestAccountId === accountId
    || bagSeedsLoadedAccountId === accountId
  ) {
    return
  }
  const requestRevision = ++bagSeedsRequestRevision
  bagSeedsRequestAccountId = accountId
  bagSeedsLoading.value = true
  bagSeedsError.value = null
  ensurePlantConfigLoaded()
  try {
    const res = await api.get('/api/bag/seeds', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (requestRevision !== bagSeedsRequestRevision || accountId !== currentAccountId.value)
      return
    if (res.data.ok) {
      bagSeeds.value = (res.data.data || []).filter((seed: BagSeedItem) => seed.plantSize >= 1)
    }
    else {
      bagSeeds.value = []
      bagSeedsError.value = getApiErrorMessage(res.data, '加载失败')
      bagSeedsLoadedAccountId = accountId
    }
    if (accountId === currentAccountId.value)
      bagSeedsLoadedAccountId = accountId
  }
  catch (e: any) {
    e.message = getApiErrorMessage(e, '加载失败')
    if (requestRevision === bagSeedsRequestRevision && accountId === currentAccountId.value) {
      bagSeedsError.value = e.message || '加载失败'
      bagSeedsLoadedAccountId = accountId
    }
  }
  finally {
    if (requestRevision === bagSeedsRequestRevision && accountId === currentAccountId.value)
      bagSeedsLoading.value = false
    if (bagSeedsRequestAccountId === accountId)
      bagSeedsRequestAccountId = ''
  }
}

function materializeVisibleBagSeedOrder() {
  return normalizeVisibleBagSeedOrder()
}

function saveVisibleBagSeedOrder(visibleOrder: number[]) {
  bagSortRequestRevision++
  localStrategySettings.value.bagSeedPriority = mergeVisibleBagSeedOrder(visibleOrder)
}

function compareBagSeedsByLevel(a: BagSeedItem, b: BagSeedItem) {
  if (a.requiredLevel !== b.requiredLevel)
    return b.requiredLevel - a.requiredLevel
  return a.seedId - b.seedId
}

async function sortBagSeedsByFallbackStrategy(strategy: string, accountId = currentAccountId.value) {
  if (!accountId || accountId !== currentAccountId.value)
    return
  const requestRevision = ++bagSortRequestRevision
  const strategyAtRequest = strategy
  const items = [...bagSeeds.value]
  const ordered = [...items].sort(compareBagSeedsByLevel)

  if (strategyAtRequest === 'preferred') {
    const preferredSeedId = Number(localStrategySettings.value.preferredSeedId || 0)
    ordered.sort((a, b) => {
      const aPreferred = a.seedId === preferredSeedId ? 0 : 1
      const bPreferred = b.seedId === preferredSeedId ? 0 : 1
      return aPreferred - bPreferred || compareBagSeedsByLevel(a, b)
    })
  }
  else if (strategyAtRequest !== 'level') {
    const sortBy = analyticsSortByMap[strategyAtRequest]
    if (sortBy) {
      try {
        const { data } = await api.get('/api/analytics', {
          params: { sort: sortBy },
          headers: { 'x-account-id': accountId },
        })
        if (requestRevision !== bagSortRequestRevision || accountId !== currentAccountId.value || localStrategySettings.value.bagSeedFallbackStrategy !== strategyAtRequest)
          return
        const rankMap = new Map<number, number>()
        const rankings: any[] = data?.ok ? (data.data || []) : []
        rankings.forEach((item, index) => rankMap.set(Number(item.seedId), index))
        ordered.sort((a, b) => {
          const aRank = rankMap.get(a.seedId) ?? Number.MAX_SAFE_INTEGER
          const bRank = rankMap.get(b.seedId) ?? Number.MAX_SAFE_INTEGER
          return aRank - bRank || compareBagSeedsByLevel(a, b)
        })
      }
      catch {
        // 排名请求失败时保留稳定的等级/ID顺序。
      }
    }
  }

  if (requestRevision !== bagSortRequestRevision || accountId !== currentAccountId.value || localStrategySettings.value.bagSeedFallbackStrategy !== strategyAtRequest)
    return
  saveVisibleBagSeedOrder(ordered.map(seed => seed.seedId))
}

async function ensureBagSeedsForUserSort(accountId: string) {
  if (bagSeedsLoading.value || bagSeeds.value.length === 0)
    await fetchBagSeeds(accountId)
}

async function handleBagFallbackStrategyChange(value: string | number) {
  const accountId = currentAccountId.value
  const strategy = String(value)
  if (!accountId)
    return
  await ensureBagSeedsForUserSort(accountId)
  if (accountId === currentAccountId.value && localStrategySettings.value.bagSeedFallbackStrategy === strategy)
    await sortBagSeedsByFallbackStrategy(strategy, accountId)
}

async function handlePreferredSeedChange() {
  const accountId = currentAccountId.value
  if (!accountId || localStrategySettings.value.plantingStrategy !== 'bag_priority' || localStrategySettings.value.bagSeedFallbackStrategy !== 'preferred')
    return
  await ensureBagSeedsForUserSort(accountId)
  if (accountId === currentAccountId.value && localStrategySettings.value.bagSeedFallbackStrategy === 'preferred')
    await sortBagSeedsByFallbackStrategy('preferred', accountId)
}

async function resetBagSeedPriority() {
  const accountId = currentAccountId.value
  const strategy = localStrategySettings.value.bagSeedFallbackStrategy
  if (!accountId)
    return
  await ensureBagSeedsForUserSort(accountId)
  if (accountId === currentAccountId.value && localStrategySettings.value.bagSeedFallbackStrategy === strategy)
    await sortBagSeedsByFallbackStrategy(strategy, accountId)
}

function moveBagSeed(seedId: number, direction: -1 | 1) {
  const nextOrder = materializeVisibleBagSeedOrder()
  const index = nextOrder.indexOf(seedId)
  const targetIndex = index + direction
  if (index < 0 || targetIndex < 0 || targetIndex >= nextOrder.length)
    return

  const temp = nextOrder[index]!
  nextOrder[index] = nextOrder[targetIndex]!
  nextOrder[targetIndex] = temp
  saveVisibleBagSeedOrder(nextOrder)
}

function moveBagSeedUp(seedId: number) {
  moveBagSeed(seedId, -1)
}

function moveBagSeedDown(seedId: number) {
  moveBagSeed(seedId, 1)
}

function startBagSeedDrag(seedId: number, event: DragEvent) {
  materializeVisibleBagSeedOrder()
  draggingBagSeedId.value = seedId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(seedId))
  }
}

function endBagSeedDrag() {
  draggingBagSeedId.value = null
}

function dragOverBagSeed(_seedId: number, event: DragEvent) {
  if (draggingBagSeedId.value === null)
    return
  event.preventDefault()
  if (event.dataTransfer)
    event.dataTransfer.dropEffect = 'move'
}

function dropBagSeed(seedId: number, event: DragEvent) {
  event.preventDefault()
  const sourceSeedId = draggingBagSeedId.value ?? Number(event.dataTransfer?.getData('text/plain') || '')
  if (!sourceSeedId || sourceSeedId === seedId) {
    endBagSeedDrag()
    return
  }

  const nextOrder = materializeVisibleBagSeedOrder()
  const sourceIndex = nextOrder.indexOf(sourceSeedId)
  const targetIndex = nextOrder.indexOf(seedId)
  if (sourceIndex < 0 || targetIndex < 0) {
    endBagSeedDrag()
    return
  }

  const [source] = nextOrder.splice(sourceIndex, 1)
  const newTargetIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex
  nextOrder.splice(newTargetIndex, 0, source!)
  saveVisibleBagSeedOrder(nextOrder)
  endBagSeedDrag()
}

watch(() => [localStrategySettings.value.plantingStrategy, currentAccountId.value] as const, ([strategy, accountId], previous) => {
  if (
    (strategy === 'bag_priority' || strategy === 'preferred')
    && accountId
    && isAccountConnected(accountId)
    && (previous?.[0] !== strategy || previous?.[1] !== accountId)
  ) {
    fetchBagSeeds(accountId)
  }
}, { immediate: true })

const allPlantableSeeds = computed(() =>
  mergeSeedCatalog(seedOptions.value, catalogSeeds.value, bagSeeds.value),
)

const preferredSeedOptions = computed(() =>
  buildPreferredSeedOptions(
    seedOptions.value,
    catalogSeeds.value,
    bagSeeds.value,
    Number(localStrategySettings.value.preferredSeedId || 0),
  ),
)

const strategyPreviewLabel = ref<string | null>(null)

watch(() => [
  localStrategySettings.value.plantingStrategy,
  localStrategySettings.value.bagSeedFallbackStrategy,
  localStrategySettings.value.preferredSeedId,
  seedOptionsRevision.value,
  catalogSeeds.value.length,
  currentAccountId.value,
] as const, async ([plantingStrategy, fallbackStrategy, preferredSeedId, , , accountId]) => {
  const currentSeeds = seedOptions.value
  const requestRevision = ++previewRequestRevision
  let strategy = plantingStrategy
  if (strategy === 'preferred') {
    strategyPreviewLabel.value = null
    return
  }
  if (strategy === 'bag_smart') {
    strategyPreviewLabel.value = '按背包库存自动优选（活动 > 经验 > 金币）'
    return
  }
  if (strategy === 'bag_priority') {
    strategy = fallbackStrategy || 'level'
    if (strategy === 'preferred') {
      const seed = preferredSeedId > 0 ? allPlantableSeeds.value.find(item => item.seedId === preferredSeedId) : undefined
      strategyPreviewLabel.value = seed
        ? `${seed.requiredLevel > 0 ? `${seed.requiredLevel}级 ` : ''}${seed.name}`
        : '未选择优先种子'
      return
    }
  }
  if (currentSeeds.length === 0) {
    strategyPreviewLabel.value = isAccountConnected(accountId) ? '暂无种子数据' : '账号上线后显示'
    return
  }
  const available = currentSeeds.filter(seed => !seed.locked && !seed.soldOut)
  if (available.length === 0) {
    strategyPreviewLabel.value = '暂无可用种子'
    return
  }
  if (strategy === 'level') {
    const best = [...available].sort((a, b) => b.requiredLevel - a.requiredLevel || a.seedId - b.seedId)[0]
    strategyPreviewLabel.value = best ? `${best.requiredLevel}级 ${best.name}` : null
    return
  }
  const sortBy = analyticsSortByMap[strategy]
  if (!sortBy)
    return

  try {
    const { data } = await api.get('/api/analytics', {
      params: { sort: sortBy },
      headers: accountId ? { 'x-account-id': accountId } : undefined,
    })
    if (requestRevision !== previewRequestRevision || accountId !== currentAccountId.value)
      return
    const rankings: any[] = data?.ok ? (data.data || []) : []
    const availableIds = new Set(available.map(seed => seed.seedId))
    const match = rankings.find(item => availableIds.has(Number(item.seedId)))
    const seed = match ? available.find(item => item.seedId === Number(match.seedId)) : undefined
    strategyPreviewLabel.value = seed ? `${seed.requiredLevel}级 ${seed.name}` : '暂无匹配种子'
  }
  catch {
    if (requestRevision === previewRequestRevision && accountId === currentAccountId.value)
      strategyPreviewLabel.value = null
  }
}, { immediate: true })

const savedStrategySnapshot = ref('')
const savedAutomationSnapshot = ref('')

function syncLocalStrategySettings() {
  if (settings.value) {
    localStrategySettings.value = JSON.parse(JSON.stringify({
      plantingStrategy: settings.value.plantingStrategy,
      preferredSeedId: settings.value.preferredSeedId,
      bagSeedPriority: settings.value.bagSeedPriority ?? [],
      bagSeedMultiLandReservationEnabled: !!settings.value.bagSeedMultiLandReservationEnabled,
      bagSeedLandTypes: settings.value.bagSeedLandTypes ?? {},
      plantingLandOverrides: { ...(settings.value.plantingLandOverrides || {}) },
      twoByTwoRegion: [...(settings.value.twoByTwoRegion || [])],
      bagSeedFallbackStrategy: settings.value.bagSeedFallbackStrategy ?? 'level',
      stealDelaySeconds: settings.value.stealDelaySeconds ?? 0,
      plantOrderRandom: !!settings.value.plantOrderRandom,
      plantDelaySeconds: settings.value.plantDelaySeconds ?? 0,
      intervals: {
        ...settings.value.intervals,
        protectDogHelpMin: settings.value.intervals.protectDogHelpMin ?? settings.value.intervals.protectDogHelpSeconds ?? 30,
        protectDogHelpMax: settings.value.intervals.protectDogHelpMax ?? settings.value.intervals.protectDogHelpSeconds ?? 30,
      },
      friendQuietHours: {
        enabled: false,
        start: '23:00',
        end: '07:00',
        continueFarm: true,
        ...(settings.value.friendQuietHours || {}),
      },
      friendStealQuietHours: {
        enabled: false,
        start: '23:00',
        end: '07:00',
        ...(settings.value.friendStealQuietHours || {}),
      },
    }))
    savedStrategySnapshot.value = JSON.stringify(localStrategySettings.value)
  }
}

async function loadStrategyData(accountId = currentAccountId.value) {
  if (!accountId)
    return
  const requestRevision = ++strategyLoadRevision
  const loaded = await settingStore.fetchSettings(accountId)
  if (!loaded || requestRevision !== strategyLoadRevision || accountId !== currentAccountId.value)
    return
  syncLocalStrategySettings()
  syncLocalAutomationSettings()
  if (configuration.value && !inRanch.value) {
    void ensureCatalogSeedsLoaded()
    if (isAccountConnected(accountId)) {
      await fetchSeedOptions(accountId)
      if (localStrategySettings.value.plantingStrategy === 'preferred' || localStrategySettings.value.plantingStrategy === 'bag_priority')
        void fetchBagSeeds(accountId)
    }
  }
}

async function saveStrategySettings() {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  strategySaving.value = true
  try {
    const payload = JSON.parse(JSON.stringify(localStrategySettings.value))
    if (payload.plantingStrategy === 'bag_priority') {
      bagSortRequestRevision++
      payload.bagSeedPriority = mergeVisibleBagSeedOrder(normalizeVisibleBagSeedOrder(payload.bagSeedPriority))
    }
    const res = await settingStore.saveSettings(accountId, payload)
    if (accountId !== currentAccountId.value)
      return
    if (res.ok) {
      syncLocalStrategySettings()
      showAlert('策略设置已保存', 'primary')
    }
    else {
      const message = res.unconfirmed && res.saved
        ? `策略已保存，但运行进程尚未确认应用：${res.error || '请稍后重试或重启账号'}`
        : `保存失败: ${res.error}`
      showAlert(message, res.unconfirmed && res.saved ? 'primary' : 'danger')
    }
  }
  finally {
    if (accountId === currentAccountId.value)
      strategySaving.value = false
  }
}

watch(currentAccountId, (accountId) => {
  savedAutomationSnapshot.value = ''
  savedStrategySnapshot.value = ''
  strategySaving.value = false
  automationSaving.value = false
  draggingBagSeedId.value = null
  bagSeeds.value = []
  bagSeedsError.value = null
  seedOptions.value = []
  seedOptionsRequestAccountId = ''
  seedOptionsLoadedAccountId = ''
  bagSeedsRequestAccountId = ''
  bagSeedsLoadedAccountId = ''
  strategyPreviewLabel.value = null
  if (accountId)
    loadStrategyData(accountId)
})

watch(() => [
  runtimeStatus.value?.accountId,
  runtimeStatus.value?.connection?.connected,
  currentAccountId.value,
] as const, ([statusAccountId, connected, accountId]) => {
  if (!configuration.value || inRanch.value || !connected || !accountId || String(statusAccountId || '') !== String(accountId))
    return
  fetchSeedOptions(accountId)
  void ensureCatalogSeedsLoaded()
  if (localStrategySettings.value.plantingStrategy === 'bag_priority' || localStrategySettings.value.plantingStrategy === 'preferred')
    fetchBagSeeds(accountId)
})

// ==================== 自动控制 ====================
const allFertilizerLandTypes = ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal']
const defaultFertilizerLandTypes = allFertilizerLandTypes.filter(type => type !== 'blue-crystal')

function normalizeFertilizerLandTypes(input: unknown) {
  const source = Array.isArray(input) ? input : defaultFertilizerLandTypes
  const normalized: string[] = []
  for (const item of source) {
    const value = String(item || '').trim().toLowerCase()
    if (!allFertilizerLandTypes.includes(value))
      continue
    if (normalized.includes(value))
      continue
    normalized.push(value)
  }
  return normalized
}

function normalizeTravelInviteUids(value: unknown): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\s,，;；]+/)
      : []
  const normalized: string[] = []
  for (const item of rawList) {
    const uid = String(item ?? '').trim()
    if (!/^[1-9]\d{4,19}$/.test(uid) || normalized.includes(uid))
      continue
    normalized.push(uid)
  }
  return normalized
}

function normalizeCloseFriendAutoGids(value: unknown): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\s,，;；]+/)
      : []
  const normalized: string[] = []
  for (const item of rawList) {
    const gid = String(item ?? '').trim()
    if (!/^[1-9]\d*$/.test(gid) || normalized.includes(gid))
      continue
    normalized.push(gid)
  }
  return normalized
}

function normalizeTravelDogStrategy(value: unknown): 'priority' | 'smart' | 'random' | 'fastest' {
  const raw = String(value ?? '').trim().toLowerCase()
  return (raw === 'smart' || raw === 'random' || raw === 'fastest') ? raw : 'priority'
}

const defaultTravelAutomation = {
  travel_auto_enabled: false,
  travel_auto_depart: true,
  travel_auto_claim_initial: true,
  travel_auto_claim_letter: true,
  travel_auto_claim_settle: true,
  travel_auto_claim_pass: false,
  journey_auto_claim_pass: false,
  travel_auto_claim_album: true,
  travel_auto_activate_collection: true,
  travel_auto_claim_card: false,
  travel_auto_guard_swap: false,
  travel_auto_guard_protect_min: 0,
  travel_auto_dog_strategy: 'priority' as 'priority' | 'smart' | 'random' | 'fastest',
  travel_auto_dog_priority: [] as string[],
  travel_auto_dog_strict: false,
  travel_auto_food_strategy: 'highest_level' as 'smart' | 'priority' | 'gold_first' | 'highest_level',
  travel_auto_food_priority: [] as string[],
  travel_auto_food_count: 1,
  travel_auto_food_shortage: 'strict' as 'strict' | 'downgrade',
  travel_auto_toy_strategy: 'highest_rarity' as 'none' | 'smart' | 'priority' | 'highest_rarity',
  travel_auto_toy_priority: [] as string[],
  travel_auto_toy_reserve: 0,
  travel_auto_buy_food: false,
  travel_auto_budget_enabled: false,
  travel_auto_limits: { 1001: 0, 1002: 0, 1004: 0 } as Record<string, number>,
  travel_auto_reserves: { 1001: 0, 1002: 0, 1004: 0 } as Record<string, number>,
  travel_auto_join: false,
  travel_auto_buy_allow_gold: true,
  travel_auto_buy_allow_coupon: false,
  travel_auto_buy_allow_diamond: false,
  travel_auto_invite: false,
  travel_auto_invite_uids: [] as string[],
  close_friend_auto_enabled: false,
  close_friend_auto_interval_minutes: 30,
  close_friend_auto_place_item: false,
  close_friend_auto_claim_reward: true,
  close_friend_auto_gids: [] as string[],
  close_friend_auto_item_id: 0,
  close_friend_auto_daily_limit: 0,
  close_friend_auto_reserve: 0,
}

const defaultFarmAutomation = {
  farm: false,
  farm_harvest_tiangong: true,
  farm_growth_task_planting: false,
  farm_auto_illustrated: false,
  solar_auto_claim: false,
  solar_auto_answer: false,
  activity_deadline_notify: false,
  daily_report: false,
  daily_report_hour: 21,
  farm_auto_collection_rewards: false,
  task: false,
  sell: false,
  sell_gold_fruits: true,
  friend_auto_accept: true,
  farm_push: false,
  land_upgrade: false,
  friend_steal: false,
  friend_help: false,
  friend_bad: false,
  friend_help_exp_limit: false,
  friend_help_protect_dog_ignore_exp_limit: true,
  friend_help_protect_dog_only: false,
  friend_close_help_harvest: false,
  friend_close_help_plant: false,
  open_companion_gift: false,
  pet_maturity_guard: false,
  pet_guard_dog_id: 0,
  pet_guard_lead_seconds: 10,
  pet_guard_max_seconds: 120,
  pet_guard_recall_seconds: 5,
  pet_auto_feed: false,
  pet_feed_keep_days: 10,
  pet_auto_buy_food: false,
  pet_buy_food_item_id: 90004,
  pet_buy_food_min_count: 1,
  pet_buy_food_count: 1,
  fertilizer_gift: false,
  fertilizer_buy_organic: false,
  fertilizer_buy_normal: false,
  mystery_shop_auto_buy: false,
  mystery_shop_buy_types: [...DEFAULT_MYSTERY_SHOP_BUY_TYPES],
  mystery_shop_seed_tiers: [...DEFAULT_MYSTERY_SHOP_SEED_TIERS],
  mystery_shop_seed_ids: [] as number[],
  mystery_shop_allow_gold: true,
  mystery_shop_allow_coupon: false,
  mystery_shop_allow_gold_bean: false,
  mystery_shop_allow_diamond: false,
  mystery_shop_arrival_notify: false,
  mystery_shop_purchase_notify: false,
  rare_shop_auto_buy: false,
  rare_shop_only_uncollected: false,
  rare_shop_daily_gold: 0,
  firework_auto_enabled: false,
  firework_auto_gids: [] as string[],
  firework_auto_item_id: 0,
  firework_auto_daily_limit: 1,
  firework_auto_reserve: 0,
  fertilizer: 'none',
  skip_own_weed_bug: false,
  farm_auto_clean_interaction_items: false,
  farm_auto_ignite_fireworks: false,
  fertilizer_multi_season: false,
  fertilizer_land_types: [...defaultFertilizerLandTypes],
  fertilizer_smart_seconds: 300,
  show_manual_fertilizer: true,
  ...defaultTravelAutomation,
  travel_auto_invite_uids: [] as string[],
}

function normalizeInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = value === '' || value === null || value === undefined ? Number.NaN : Number(value)
  if (!Number.isFinite(n))
    return fallback
  return Math.max(min, Math.min(max, Math.trunc(n)))
}

function normalizeFarmAutomationFields(auto: Record<string, any>) {
  auto.fertilizer_land_types = normalizeFertilizerLandTypes(auto.fertilizer_land_types)
  auto.mystery_shop_buy_types = auto.mystery_shop_buy_types === undefined
    ? [...DEFAULT_MYSTERY_SHOP_BUY_TYPES]
    : normalizeMysteryShopBuyTypes(auto.mystery_shop_buy_types)
  auto.mystery_shop_seed_tiers = auto.mystery_shop_seed_tiers === undefined
    ? [...DEFAULT_MYSTERY_SHOP_SEED_TIERS]
    : normalizeMysteryShopSeedTiers(auto.mystery_shop_seed_tiers)
  auto.mystery_shop_seed_ids = normalizeMysteryShopSeedIds(auto.mystery_shop_seed_ids)
  auto.travel_auto_depart = auto.travel_auto_depart !== false
  auto.travel_auto_dog_strategy = normalizeTravelDogStrategy(auto.travel_auto_dog_strategy)
  auto.travel_auto_dog_strict = Boolean(auto.travel_auto_dog_strict)
  auto.travel_auto_guard_protect_min = normalizeInt(auto.travel_auto_guard_protect_min, 0, 0, 180)
  const rawFoodStrat = String(auto.travel_auto_food_strategy ?? '').trim().toLowerCase()
  auto.travel_auto_food_strategy = (['smart', 'priority', 'gold_first', 'highest_level'].includes(rawFoodStrat) ? rawFoodStrat : 'highest_level')
  auto.travel_auto_food_priority = Array.isArray(auto.travel_auto_food_priority)
    ? [...new Set(auto.travel_auto_food_priority.map((v: unknown) => String(v ?? '').trim()).filter((v: string) => /^[1-9]\d{0,15}$/.test(v)))].slice(0, 50)
    : []
  auto.travel_auto_food_count = normalizeInt(auto.travel_auto_food_count, 1, 1, 9)
  auto.travel_auto_food_shortage = String(auto.travel_auto_food_shortage ?? '').trim().toLowerCase() === 'downgrade' ? 'downgrade' : 'strict'
  const rawToyStrat = String(auto.travel_auto_toy_strategy ?? '').trim().toLowerCase()
  auto.travel_auto_toy_strategy = (['none', 'smart', 'priority', 'highest_rarity'].includes(rawToyStrat) ? rawToyStrat : 'highest_rarity')
  auto.travel_auto_toy_priority = Array.isArray(auto.travel_auto_toy_priority)
    ? [...new Set(auto.travel_auto_toy_priority.map((v: unknown) => String(v ?? '').trim()).filter((v: string) => /^[1-9]\d{0,15}$/.test(v)))].slice(0, 30)
    : []
  auto.travel_auto_toy_reserve = normalizeInt(auto.travel_auto_toy_reserve, 0, 0, 99)
  auto.travel_auto_invite_uids = normalizeTravelInviteUids(auto.travel_auto_invite_uids)
  auto.close_friend_auto_gids = normalizeCloseFriendAutoGids(auto.close_friend_auto_gids)
  auto.firework_auto_gids = normalizeCloseFriendAutoGids(auto.firework_auto_gids)
  auto.daily_report_hour = normalizeInt(auto.daily_report_hour, 21, 0, 23)
  auto.rare_shop_daily_gold = normalizeInt(auto.rare_shop_daily_gold, 0, 0, 1_000_000_000)
  const fwItem = normalizeInt(auto.firework_auto_item_id, 0, 0, 1_000_000)
  auto.firework_auto_item_id = [0, 6001, 6002, 6011].includes(fwItem) ? fwItem : 0
  auto.firework_auto_daily_limit = normalizeInt(auto.firework_auto_daily_limit, 1, 0, 20)
  auto.firework_auto_reserve = normalizeInt(auto.firework_auto_reserve, 0, 0, 1_000_000)
  const cfItem = normalizeInt(auto.close_friend_auto_item_id, 0, 0, 1_000_000)
  auto.close_friend_auto_item_id = [0, 5005, 6011].includes(cfItem) ? cfItem : 0
  auto.close_friend_auto_daily_limit = normalizeInt(auto.close_friend_auto_daily_limit, 0, 0, 50)
  auto.close_friend_auto_reserve = normalizeInt(auto.close_friend_auto_reserve, 0, 0, 1_000_000)
  auto.pet_maturity_guard = auto.pet_maturity_guard === true
  auto.pet_guard_dog_id = normalizeInt(auto.pet_guard_dog_id, 0, 0, 1_000_000)
  auto.pet_guard_lead_seconds = normalizeInt(auto.pet_guard_lead_seconds, 10, 5, 300)
  auto.pet_guard_max_seconds = normalizeInt(auto.pet_guard_max_seconds, 120, 1, 3600)
  auto.pet_guard_recall_seconds = normalizeInt(auto.pet_guard_recall_seconds, 5, 0, 300)
  auto.pet_auto_feed = auto.pet_auto_feed === true
  auto.pet_feed_keep_days = normalizeInt(auto.pet_feed_keep_days, 10, 1, 30)
  auto.pet_auto_buy_food = auto.pet_auto_buy_food === true
  const petFoodItem = normalizeInt(auto.pet_buy_food_item_id, 90004, 1, 1_000_000)
  auto.pet_buy_food_item_id = [90004, 90005, 90006].includes(petFoodItem) ? petFoodItem : 90004
  auto.pet_buy_food_min_count = normalizeInt(auto.pet_buy_food_min_count, 1, 1, 100)
  auto.pet_buy_food_count = normalizeInt(auto.pet_buy_food_count, 1, 1, 100)
}

const localAutomationSettings = ref({
  automation: {
    ...defaultFarmAutomation,
    sell: true,
    land_upgrade: true,
    friend_bad: true,
    fertilizer_land_types: [...defaultFertilizerLandTypes],
    travel_auto_invite_uids: [] as string[],
    firework_auto_gids: [] as string[],
  },
  fertilizerBuyOrganicCount: 10,
  fertilizerBuyOrganicThresholdHours: 10,
  fertilizerBuyNormalCount: 10,
  fertilizerBuyNormalThresholdHours: 10,
  fertilizerBuyCheckIntervalMinutes: 30,
  emailClaimHour: 10 as number | string,
  autoAcceptFriendMinLevel: 0,
  autoAcceptRequireOwnLevel: false,
  autoAcceptHarvestStealEnabled: true,
  autoAcceptHarvestStealHarvest: 8,
  autoAcceptHarvestStealSteal: 1,
})

const fertilizerOptions = [
  { label: '不施肥', value: 'none' },
  { label: '普通 + 有机', value: 'both' },
  { label: '仅普通化肥', value: 'normal' },
  { label: '仅有机化肥', value: 'organic' },
  { label: '仅普通化肥催熟', value: 'normal_ripen' },
  { label: '仅有机化肥催熟', value: 'organic_ripen' },
  { label: '智能施肥（普通 + 有机催熟）', value: 'smart' },
]

function syncLocalAutomationSettings() {
  if (settings.value) {
    if (!settings.value.automation) {
      localAutomationSettings.value.automation = {
        ...defaultFarmAutomation,
        fertilizer_land_types: [...allFertilizerLandTypes],
        travel_auto_invite_uids: [],
        firework_auto_gids: [],
      }
    }
    else {
      const defaults = {
        ...defaultFarmAutomation,
        fertilizer_land_types: [...allFertilizerLandTypes],
        travel_auto_invite_uids: [] as string[],
        firework_auto_gids: [] as string[],
      }
      localAutomationSettings.value.automation = {
        ...defaults,
        ...settings.value.automation,
      }
    }
    normalizeFarmAutomationFields(localAutomationSettings.value.automation)
    if (localAutomationSettings.value.automation.fertilizer_smart_seconds === undefined) {
      localAutomationSettings.value.automation.fertilizer_smart_seconds = 300
    }
    if (localAutomationSettings.value.automation.show_manual_fertilizer === undefined) {
      localAutomationSettings.value.automation.show_manual_fertilizer = true
    }
    localAutomationSettings.value.fertilizerBuyOrganicCount = settings.value.fertilizerBuyOrganicCount ?? 10
    localAutomationSettings.value.fertilizerBuyOrganicThresholdHours = settings.value.fertilizerBuyOrganicThresholdHours ?? 10
    localAutomationSettings.value.fertilizerBuyNormalCount = settings.value.fertilizerBuyNormalCount ?? 10
    localAutomationSettings.value.fertilizerBuyNormalThresholdHours = settings.value.fertilizerBuyNormalThresholdHours ?? 10
    localAutomationSettings.value.fertilizerBuyCheckIntervalMinutes = settings.value.fertilizerBuyCheckIntervalMinutes ?? 30
    localAutomationSettings.value.emailClaimHour = settings.value.emailClaimHour
    localAutomationSettings.value.autoAcceptFriendMinLevel = settings.value.autoAcceptFriendMinLevel ?? 0
    localAutomationSettings.value.autoAcceptRequireOwnLevel = settings.value.autoAcceptRequireOwnLevel ?? false
    localAutomationSettings.value.autoAcceptHarvestStealEnabled = settings.value.autoAcceptHarvestStealEnabled ?? true
    localAutomationSettings.value.autoAcceptHarvestStealHarvest = settings.value.autoAcceptHarvestStealHarvest ?? 8
    localAutomationSettings.value.autoAcceptHarvestStealSteal = settings.value.autoAcceptHarvestStealSteal ?? 1
    savedAutomationSnapshot.value = JSON.stringify(localAutomationSettings.value)
  }
}

async function saveAutomationSettings() {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  const source = localAutomationSettings.value
  if (!inRanch.value && source.automation.pet_maturity_guard && !Number(source.automation.pet_guard_dog_id || 0)) {
    toast.error('开启资本模式时，请先在「宠物托管」中选择守护宠物')
    return
  }
  automationSaving.value = true
  try {
    const automation = Object.fromEntries(Object.entries(source.automation).filter(([key]) => !key.startsWith('journey_') && !key.startsWith('winter_wish_') && key !== 'travel_auto_claim_pass' && key.startsWith('ranch_') === inRanch.value))
    const payload = inRanch.value ? { automation } : { ...JSON.parse(JSON.stringify(source)), automation }
    if (!inRanch.value) {
      normalizeFarmAutomationFields(payload.automation)
    }
    const res = await settingStore.saveSettings(accountId, payload)
    if (accountId !== currentAccountId.value)
      return
    if (res.ok) {
      syncLocalAutomationSettings()
      showAlert('自动控制设置已保存', 'primary')

      // 如果启用了自动购买化肥，立即检测并购买
      if (!inRanch.value && (payload.automation.fertilizer_buy_organic || payload.automation.fertilizer_buy_normal)) {
        try {
          const buyRes = await api.post('/api/fertilizer/check-and-buy', {
            buyOrganic: payload.automation.fertilizer_buy_organic,
            buyNormal: payload.automation.fertilizer_buy_normal,
            organicCount: payload.fertilizerBuyOrganicCount,
            organicThresholdHours: payload.fertilizerBuyOrganicThresholdHours,
            normalCount: payload.fertilizerBuyNormalCount,
            normalThresholdHours: payload.fertilizerBuyNormalThresholdHours,
          }, {
            headers: { 'x-account-id': accountId },
          })
          if (accountId === currentAccountId.value && buyRes.data?.ok) {
            const totalBought = (buyRes.data.organicBought || 0) + (buyRes.data.normalBought || 0)
            if (totalBought > 0)
              showAlert(`已自动购买 ${totalBought} 个化肥`, 'primary')
          }
        }
        catch (e) {
          console.error('检测购买化肥失败', e)
        }
      }
    }
    else {
      const message = res.unconfirmed && res.saved
        ? `自动控制已保存，但运行进程尚未确认应用：${res.error || '请稍后重试或重启账号'}`
        : `保存失败: ${res.error}`
      showAlert(message, res.unconfirmed && res.saved ? 'primary' : 'danger')
    }
  }
  finally {
    if (accountId === currentAccountId.value)
      automationSaving.value = false
  }
}

const bulkSaveTarget = ref<'strategy' | 'automation' | null>(null)
const bulkSaving = ref(false)
const canBulkSaveAccounts = computed(() => (accountStore.accounts || []).length > 1)

function buildStrategyPayload() {
  const payload = JSON.parse(JSON.stringify(localStrategySettings.value))
  if (payload.plantingStrategy === 'bag_priority') {
    bagSortRequestRevision++
    payload.bagSeedPriority = mergeVisibleBagSeedOrder(normalizeVisibleBagSeedOrder(payload.bagSeedPriority))
  }
  return payload
}

function buildAutomationPayload() {
  const source = localAutomationSettings.value
  const automation = Object.fromEntries(Object.entries(source.automation).filter(([key]) => !key.startsWith('journey_') && !key.startsWith('winter_wish_') && key !== 'travel_auto_claim_pass' && key.startsWith('ranch_') === inRanch.value))
  const payload = inRanch.value ? { automation } : { ...JSON.parse(JSON.stringify(source)), automation }
  if (!inRanch.value) {
    normalizeFarmAutomationFields(payload.automation)
  }
  return payload
}

async function confirmBulkSave() {
  const target = bulkSaveTarget.value
  if (!target || bulkSaving.value)
    return
  const allAccounts = accountStore.accounts || []
  if (!allAccounts.length) {
    bulkSaveTarget.value = null
    return
  }
  bulkSaving.value = true
  try {
    const payload = target === 'strategy' ? buildStrategyPayload() : buildAutomationPayload()
    const summary = await saveSettingsToAllAccounts(api, allAccounts, payload)
    bulkSaveTarget.value = null
    if (currentAccountId.value)
      await loadStrategyData(currentAccountId.value)
    if (summary.failed.length === 0) {
      toast.success(`已同步保存到全部 ${summary.succeeded.length} 个账号`)
    }
    else {
      const names = summary.failed.slice(0, 3).map(item => `${item.name}（${item.error || '失败'}）`).join('、')
      showAlert(`已保存 ${summary.succeeded.length}/${summary.total} 个账号，失败：${names}`, 'danger')
    }
  }
  finally {
    bulkSaving.value = false
  }
}

// ==================== 系统设置 ====================
const hasUnsavedSettings = computed(() =>
  showModal.value
  || (Boolean(savedStrategySnapshot.value) && JSON.stringify(localStrategySettings.value) !== savedStrategySnapshot.value)
  || (Boolean(savedAutomationSnapshot.value) && JSON.stringify(localAutomationSettings.value) !== savedAutomationSnapshot.value),
)
useUnsavedEditGuard(hasUnsavedSettings)

// ==================== 版本更新 ====================
interface IncomingCommitItem {
  hash: string
  shortHash: string
  subject: string
  author: string
  timestampMs: number
}

interface PanelUpdateJob {
  id: string
  pid?: number
  status: 'running' | 'succeeded' | 'failed'
  phase: string
  detail?: string
  startedAt: number
  updatedAt: number
  finishedAt?: number
  exitCode?: number | null
  error?: string
  fromCommit?: string
  targetCommit?: string
  recentLines: string[]
}

interface VersionInfo {
  releaseVersion: string
  coreVersion: string
  webVersion: string
}

interface ReleaseCheckInfo {
  status: 'idle' | 'up_to_date' | 'update_available' | 'offline'
  latestVersion: string
  hasUpdate: boolean
  source: string
  releaseUrl: string
  checkedAt: number | null
  message: string
}

interface SystemUpdateState {
  mode: 'source' | 'docker' | 'binary' | 'unknown'
  versionInfo?: VersionInfo
  releaseCheck?: ReleaseCheckInfo
  gitSupported: boolean
  unsupportedReason: string
  applySupported: boolean
  applyUnsupportedReason: string
  branch: string
  detached: boolean
  commit: string
  shortCommit: string
  commitSubject: string
  startupCommit: string
  needsApply: boolean
  updateHint: string
  hostMaintenance: string
  upstream: string
  remote: string
  remoteBranch: string
  behindCount: number
  aheadCount: number
  dirtyFiles: string[]
  incomingCommits: IncomingCommitItem[]
  canCheck: boolean
  canPull: boolean
  canApply: boolean
  deployBusy: boolean
  lastCheckedAt: number | null
  lastCheckError: string
  lastPulledAt: number | null
  job: PanelUpdateJob | null
  releases: RollbackReleaseItem[]
  releasesSummary: ReleasesSummary
  keepBackups?: boolean
}

const emptyReleasesSummary: ReleasesSummary = {
  totalCount: 0,
  compatibleCount: 0,
  outdatedCount: 0,
  totalSizeBytes: 0,
  outdatedSizeBytes: 0,
  orphanHostCount: 0,
  orphanWebCount: 0,
  orphanSizeBytes: 0,
}

const updateStatus = ref<SystemUpdateState | null>(null)
const updateLoading = ref(false)
const updateChecking = ref(false)
const updatePulling = ref(false)
const updateApplying = ref(false)
const updateActionError = ref('')
const updateRequestConfig = { skipErrorToast: true, timeout: 90_000 }
let updateViewActive = true
let updatePollTimer: ReturnType<typeof setTimeout> | null = null

function handleReleaseStatusUpdated(nextStatus: SystemUpdateState) {
  updateStatus.value = nextStatus
  scheduleUpdatePollIfBusy()
}

function clearUpdatePollTimer() {
  if (updatePollTimer) {
    clearTimeout(updatePollTimer)
    updatePollTimer = null
  }
}

function scheduleUpdatePollIfBusy() {
  clearUpdatePollTimer()
  if (!updateViewActive)
    return
  const status = updateStatus.value
  if (status?.job?.status === 'running' || status?.deployBusy) {
    updatePollTimer = setTimeout(() => {
      void loadUpdateStatus({ silent: true })
    }, 2000)
  }
}

async function loadUpdateStatus(options: { silent?: boolean } = {}) {
  if (!options.silent) {
    updateActionError.value = ''
    updateLoading.value = true
  }
  try {
    const { data } = await api.get('/api/system/update/status', updateRequestConfig)
    if (data?.ok && data.data) {
      updateStatus.value = data.data
      scheduleUpdatePollIfBusy()
    }
  }
  catch (e: any) {
    if (!options.silent)
      updateActionError.value = getApiErrorMessage(e, '获取更新状态失败')
    if (updateStatus.value?.job?.status === 'running')
      scheduleUpdatePollIfBusy()
  }
  finally {
    if (!options.silent)
      updateLoading.value = false
  }
}

async function handleCheckSystemUpdates() {
  updateChecking.value = true
  updateActionError.value = ''
  try {
    const { data } = await api.post('/api/system/update/check', {}, updateRequestConfig)
    if (data?.ok && data.data) {
      updateStatus.value = data.data
      scheduleUpdatePollIfBusy()
      if (data.data.behindCount > 0)
        toast.info(`发现 ${data.data.behindCount} 个可拉取更新`)
      else if (data.data.needsApply)
        toast.info(data.data.updateHint)
      else if (data.data.releaseCheck?.hasUpdate)
        toast.info(data.data.releaseCheck.message || `发现新版本 ${data.data.releaseCheck.latestVersion}`)
      else if (data.data.releaseCheck?.status === 'offline')
        toast.info(data.data.releaseCheck.message || '当前网络暂无法连接更新源')
      else if (!data.data.gitSupported)
        toast.success(data.data.releaseCheck?.message || '当前已是最新正式版本')
      else
        toast.success('当前分支已是最新')
    }
    else {
      updateActionError.value = getApiErrorMessage(data, '检查更新失败')
    }
  }
  catch (e: any) {
    updateActionError.value = getApiErrorMessage(e, '检查更新失败')
  }
  finally {
    updateChecking.value = false
  }
}

async function handlePullSystemUpdates() {
  updatePulling.value = true
  updateActionError.value = ''
  try {
    const { data } = await api.post('/api/system/update/pull', {}, updateRequestConfig)
    if (data?.ok && data.data?.status) {
      updateStatus.value = data.data.status
      scheduleUpdatePollIfBusy()
      if (data.data.pulled)
        toast.success(`代码已更新到 ${data.data.toCommit}`)
      else
        toast.info('当前没有可拉取的提交')
    }
    else {
      updateActionError.value = getApiErrorMessage(data, '拉取更新失败')
    }
  }
  catch (e: any) {
    updateActionError.value = getApiErrorMessage(e, '拉取更新失败')
  }
  finally {
    updatePulling.value = false
  }
}

async function handleApplySystemUpdate(pullFirst: boolean) {
  updateApplying.value = true
  updateActionError.value = ''
  try {
    const { data } = await api.post('/api/system/update/apply', { pullFirst }, updateRequestConfig)
    if (data?.ok && data.data?.status) {
      updateStatus.value = data.data.status
      scheduleUpdatePollIfBusy()
      if (data.data.job)
        toast.info('已开始更新，准备新版期间可以继续使用面板')
      else
        toast.success('网页端和服务端均无需更新')
    }
    else {
      updateActionError.value = getApiErrorMessage(data, '启动在线更新失败')
    }
  }
  catch (e: any) {
    updateActionError.value = getApiErrorMessage(e, '启动在线更新失败')
  }
  finally {
    updateApplying.value = false
  }
}

/** 标题行的一句话状态，按任务、待更新、本地异常、最新的优先级取一项。 */
const updateHeadline = computed<{ label: string, tone: 'busy' | 'pending' | 'warn' | 'ok' | 'muted' }>(() => {
  const status = updateStatus.value
  if (!status)
    return { label: '', tone: 'muted' }
  if (status.job?.status === 'running' || status.deployBusy)
    return { label: '更新中', tone: 'busy' }
  if (status.behindCount > 0)
    return { label: `${status.behindCount} 个可更新`, tone: 'pending' }
  if (status.needsApply)
    return { label: '待应用', tone: 'pending' }
  if (status.releaseCheck?.hasUpdate)
    return { label: `有新版 ${status.releaseCheck.latestVersion}`, tone: 'pending' }
  if (!status.gitSupported) {
    if (status.releaseCheck?.status === 'up_to_date')
      return { label: '已是最新', tone: 'ok' }
    if (status.releaseCheck?.status === 'offline')
      return { label: '更新源暂不可达', tone: 'muted' }
    return { label: status.versionInfo?.releaseVersion && status.versionInfo.releaseVersion !== 'unknown' ? status.versionInfo.releaseVersion : '离线版本', tone: 'muted' }
  }
  if (status.dirtyFiles.length || status.aheadCount > 0)
    return { label: '本地有改动', tone: 'warn' }
  if (status.hostMaintenance)
    return { label: '游戏连接服务', tone: 'muted' }
  if (!status.lastCheckedAt)
    return { label: '未检查', tone: 'muted' }
  return { label: '已是最新', tone: 'ok' }
})

function formatUpdateTimestamp(ms: number | null | undefined): string {
  if (!ms)
    return '未检查'
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getMonth() + 1}-${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

watch(() => statusStore.realtimeReconnectCount, (count) => {
  if (configuration.value || userStore.userInfo?.role === 'user' || count <= 0)
    return
  void loadUpdateStatus({ silent: true })
  void appUpdateStore.checkVersionNow(true)
})

onBeforeUnmount(() => {
  updateViewActive = false
  clearUpdatePollTimer()
})
</script>

<template>
  <div class="settings-page page-stack">
    <div class="settings-content">
      <PageTabs :value="activeTab" @update:value="setActiveTab">
        <NTab v-for="tab in tabs" :key="tab.key" :name="tab.key">
          <span class="inline-flex items-center gap-2">
            <span :class="tab.icon" aria-hidden="true" />
            {{ tab.label }}
          </span>
        </NTab>
      </PageTabs>

      <div v-if="!configuration && !canManageUsers && activeTab === 'personal'" class="settings-body personal-settings space-y-4">
        <NotificationSettingsPanel />
        <AccountSecurityPanel />
        <RuntimeEnvironmentSettings />
      </div>
      <div v-else class="settings-body">
        <!-- 账号管理 -->
        <div v-if="activeTab === 'account'" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="text-sm text-[var(--ui-muted)]">
              <template v-if="!canManageUsers && Number(userStore.userInfo?.accountLimit || 0) > 0">
                共 {{ accounts.length }} / {{ userStore.userInfo?.accountLimit }} 个游戏账号
              </template>
              <template v-else>
                共 {{ accounts.length }} 个游戏账号
              </template>
            </span>
            <div class="flex flex-wrap gap-2">
              <BaseButton
                variant="secondary"
                size="sm"
                :disabled="stoppedAccountsCount === 0"
                @click="openClearStoppedConfirm"
              >
                <span class="i-carbon-trash-can mr-1.5" aria-hidden="true" />
                清理已停止 ({{ stoppedAccountsCount }})
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                @click="openAddModal"
              >
                <span class="i-carbon-add mr-1.5" aria-hidden="true" />
                添加账号
              </BaseButton>
            </div>
          </div>

          <div v-if="accountsLoading && accounts.length === 0" class="py-8 text-center text-gray-500">
            <span class="i-carbon-circle-dash mb-2 inline-block animate-spin text-2xl" />
            <div>加载中...</div>
          </div>

          <div v-else-if="accounts.length === 0" class="farm-card py-12 text-center">
            <div class="i-carbon-user-avatar mb-4 inline-block text-4xl text-[var(--ui-subtle)]" />
            <p class="mb-4 text-[var(--ui-muted)]">
              暂无账号
            </p>
            <BaseButton
              variant="text"
              size="sm"
              @click="openAddModal"
            >
              立即添加
            </BaseButton>
          </div>

          <div v-else class="grid grid-cols-1 gap-4 lg:grid-cols-3 sm:grid-cols-2 xl:grid-cols-4">
            <div
              v-for="acc in accounts"
              :key="acc.id"
              class="cursor-pointer border cartoon-card p-3 transition-colors duration-200 sm:p-4"
              :class="String(currentAccountId) === String(acc.id)
                ? 'is-account-selected'
                : 'border-transparent'"
              @click="selectAccount(acc)"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div class="min-w-0 flex flex-1 items-center gap-3">
                  <div class="h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-100 sm:h-12 sm:w-12 dark:bg-gray-700">
                    <img
                      v-if="canShowAccountAvatar(acc)"
                      :src="getAccountAvatar(acc)"
                      alt=""
                      class="h-full w-full object-cover"
                      @error="handleAccountAvatarError(acc)"
                    >
                    <span v-else class="i-carbon-user text-xl text-gray-400 sm:text-2xl" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <h4 class="truncate text-base font-bold sm:text-lg">
                      {{ acc.name || acc.nick || acc.id }}
                    </h4>
                    <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span
                        v-if="acc.platform"
                        class="rounded px-1.5 py-0.5 text-[10px] leading-tight font-medium"
                        :class="getPlatformClass(acc.platform)"
                      >
                        {{ getAccountLoginLabel(acc) }}
                      </span>
                      <span v-if="acc.uin" class="truncate text-xs text-gray-500 sm:text-sm">
                        {{ acc.uin }}
                      </span>
                    </div>
                  </div>
                </div>
                <div class="flex items-center justify-end gap-2 sm:flex-col sm:items-end">
                  <span class="flex items-center gap-1 text-xs text-gray-500 sm:hidden">
                    <div class="h-2 w-2 rounded-full" :class="acc.running ? 'bg-green-500' : 'bg-gray-300'" />
                    {{ acc.running ? '运行中' : '已停止' }}
                  </span>
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    :disabled="!!accountStore.getAccountTransition(String(acc.id))"
                    :loading="!!accountStore.getAccountTransition(String(acc.id))"
                    class="border rounded-full shadow-sm transition-all duration-500 ease-in-out sm:w-20 active:scale-95"
                    :class="acc.running ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-100 focus:ring-red-500 active:border-red-300 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400 dark:hover:bg-red-900/30 dark:focus:ring-red-500 dark:active:border-red-700' : 'border-green-200 bg-green-50 text-green-600 hover:bg-green-100 focus:ring-green-500 active:border-green-300 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400 dark:hover:bg-green-900/30 dark:focus:ring-green-500 dark:active:border-green-700'"
                    @click="toggleAccount(acc)"
                  >
                    <span v-if="!accountStore.getAccountTransition(String(acc.id))" class="mr-1" :class="acc.running ? 'i-carbon-stop-filled' : 'i-carbon-play-filled'" />
                    {{ accountStore.getAccountTransition(String(acc.id)) === 'starting' ? '启动中…' : accountStore.getAccountTransition(String(acc.id)) === 'stopping' ? '停止中…' : (acc.running || acc.yybScan?.pending) ? '停止' : '启动' }}
                  </BaseButton>
                </div>
              </div>

              <div class="mt-3 flex items-center justify-between border-t border-gray-100 pt-3 sm:mt-4 dark:border-gray-700 sm:pt-4">
                <div class="hidden items-center gap-2 text-sm text-gray-500 sm:flex">
                  <span class="flex items-center gap-1">
                    <div class="h-2 w-2 rounded-full" :class="acc.running ? 'bg-green-500' : 'bg-gray-300'" />
                    {{ acc.running ? '运行中' : '已停止' }}
                  </span>
                </div>

                <div class="flex flex-1 justify-end gap-1 sm:flex-initial sm:gap-2">
                  <BaseButton
                    variant="ghost"
                    class="min-h-[36px] min-w-[36px] !p-2"
                    title="设置"
                    @click="openSettings(acc)"
                  >
                    <span class="i-carbon-settings" />
                  </BaseButton>
                  <BaseButton
                    variant="ghost"
                    class="min-h-[36px] min-w-[36px] !p-2"
                    title="编辑"
                    @click="openEditModal(acc)"
                  >
                    <span class="i-carbon-edit" />
                  </BaseButton>
                  <BaseButton
                    variant="ghost"
                    class="min-h-[36px] min-w-[36px] text-red-500 !p-2 dark:text-red-400 hover:text-red-600 dark:hover:text-red-300"
                    title="删除"
                    @click="handleDelete(acc)"
                  >
                    <span class="i-carbon-trash-can" />
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>

          <AccountModal
            :show="showModal"
            :edit-data="editingAccount"
            @close="showModal = false"
            @saved="handleSaved"
          />

          <ConfirmModal
            :show="showDeleteConfirm"
            :loading="deleteLoading"
            title="删除账号"
            :message="accountToDelete ? `确定要删除账号 ${accountToDelete.name || accountToDelete.id} 吗?` : ''"
            confirm-text="删除"
            type="danger"
            @close="!deleteLoading && (showDeleteConfirm = false)"
            @cancel="!deleteLoading && (showDeleteConfirm = false)"
            @confirm="confirmDelete"
          />

          <ConfirmModal
            :show="showClearStoppedConfirm"
            :loading="clearStoppedLoading"
            title="一键清理已停止账号"
            :message="`确定要清理 ${stoppedAccountsCount} 个已停止的账号吗？此操作不可恢复！`"
            confirm-text="确认清理"
            type="danger"
            @close="!clearStoppedLoading && (showClearStoppedConfirm = false)"
            @cancel="!clearStoppedLoading && (showClearStoppedConfirm = false)"
            @confirm="confirmClearStopped"
          />
        </div>

        <NotificationSettingsPanel v-else-if="activeTab === 'notifications'" />
        <AccountSecurityPanel v-else-if="activeTab === 'security'" />
        <PanelUsersSettings v-else-if="activeTab === 'users' && canManageUsers" />
        <SecurityAuditPanel v-else-if="activeTab === 'security-audit' && canManageUsers" />

        <!-- 策略设置 -->
        <RanchSettingsForm
          v-else-if="inRanch && (activeTab === 'strategy' || activeTab === 'automation')"
          :key="`${currentAccountId}-${activeTab}`" :panel="activeTab"
          :fertilizer-land-type-options="fertilizerLandTypeOptions"
          :fertilizer-options="fertilizerOptions"
        >
          <template v-if="activeTab === 'automation' && currentAccountId && currentAccountId === loadedAccountId" #rail-footer>
            <section class="pause-dock" aria-label="暂停自动任务">
              <div class="pause-dock__head">
                <span class="i-carbon-pause-outline text-sm text-[var(--ui-muted)]" aria-hidden="true" />
                <span class="pause-dock__title">定时暂停</span>
                <span class="pause-dock__state" :class="{ 'is-paused': !!activePauseUntil }">
                  {{ activePauseUntil ? '暂停中' : '运行中' }}
                </span>
              </div>
              <p v-if="activePauseUntil" class="pause-dock__time">
                至 {{ new Date(activePauseUntil).toLocaleString() }}
              </p>
              <div class="pause-dock__actions">
                <BaseButton v-if="activePauseUntil" size="sm" variant="primary" :disabled="pauseSaving" @click="saveAutomationPause(true)">
                  恢复
                </BaseButton>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :aria-expanded="pausePanelOpen || !!activePauseUntil"
                  @click="pausePanelOpen = !pausePanelOpen"
                >
                  {{ pausePanelOpen ? '收起' : (activePauseUntil ? '调整' : '设置暂停') }}
                </BaseButton>
              </div>
              <div v-if="pausePanelOpen" class="pause-dock__picker">
                <BaseDateTimeInput v-model="pauseDateTime" label="恢复时间" hide-label class="w-full" :disabled="pauseSaving" />
                <BaseButton size="sm" class="w-full" :loading="pauseSaving" :disabled="!pauseDateTime" @click="saveAutomationPause(false)">
                  暂停至该时间
                </BaseButton>
              </div>
            </section>
          </template>
        </RanchSettingsForm>
        <RestaurantSettingsForm
          v-else-if="inRestaurant && (activeTab === 'strategy' || activeTab === 'automation')"
          :key="`rst-${currentAccountId}-${activeTab}`"
          :panel="activeTab"
        >
          <template v-if="activeTab === 'automation' && currentAccountId && currentAccountId === loadedAccountId" #rail-footer>
            <section class="pause-dock" aria-label="暂停自动任务">
              <div class="pause-dock__head">
                <span class="i-carbon-pause-outline text-sm text-[var(--ui-muted)]" aria-hidden="true" />
                <span class="pause-dock__title">定时暂停</span>
                <span class="pause-dock__state" :class="{ 'is-paused': !!activePauseUntil }">
                  {{ activePauseUntil ? '暂停中' : '运行中' }}
                </span>
              </div>
              <p v-if="activePauseUntil" class="pause-dock__time">
                至 {{ new Date(activePauseUntil).toLocaleString() }}
              </p>
              <div class="pause-dock__actions">
                <BaseButton v-if="activePauseUntil" size="sm" variant="primary" :disabled="pauseSaving" @click="saveAutomationPause(true)">
                  恢复
                </BaseButton>
                <BaseButton
                  size="sm"
                  variant="secondary"
                  :aria-expanded="pausePanelOpen || !!activePauseUntil"
                  @click="pausePanelOpen = !pausePanelOpen"
                >
                  {{ pausePanelOpen ? '收起' : (activePauseUntil ? '调整' : '设置暂停') }}
                </BaseButton>
              </div>
              <div v-if="pausePanelOpen" class="pause-dock__picker">
                <BaseDateTimeInput v-model="pauseDateTime" label="恢复时间" hide-label class="w-full" :disabled="pauseSaving" />
                <BaseButton size="sm" class="w-full" :loading="pauseSaving" :disabled="!pauseDateTime" @click="saveAutomationPause(false)">
                  暂停至该时间
                </BaseButton>
              </div>
            </section>
          </template>
        </RestaurantSettingsForm>
        <div v-else-if="activeTab === 'strategy'" class="space-y-4">
          <div v-if="settingsLoading" class="py-4 text-center text-gray-500">
            <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
            <p>加载中...</p>
          </div>

          <div v-else-if="!currentAccountId || loadedAccountId !== currentAccountId" class="py-8 text-center text-gray-500">
            <div class="i-carbon-settings mx-auto mb-2 text-3xl text-gray-400" />
            <p>{{ currentAccountId ? '账号设置加载失败，请切换账号或刷新页面重试' : '请先选择账号' }}</p>
          </div>

          <div v-else class="space-y-4">
            <div class="strategy-pair" :class="{ 'strategy-pair--single': localStrategySettings.plantingStrategy === 'bag_priority' }">
              <StrategySettingsCard title="种植策略" icon="i-carbon-sprout">
                <template #actions>
                  <StrategyTemplates
                    :source-account-id="currentAccountId"
                    :accounts="accounts"
                    @applied="ids => { if (ids.includes(currentAccountId)) loadStrategyData(currentAccountId) }"
                  />
                </template>
                <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <BaseSelect
                    v-model="localStrategySettings.plantingStrategy"
                    label="选种方式"
                    :options="plantingStrategyOptions"
                  />
                  <BaseSelect
                    v-if="localStrategySettings.plantingStrategy === 'preferred'"
                    v-model="localStrategySettings.preferredSeedId"
                    label="优先种植种子"
                    filterable
                    :options="preferredSeedOptions"
                  />
                  <BaseSelect
                    v-else-if="localStrategySettings.plantingStrategy === 'bag_priority' && localStrategySettings.bagSeedFallbackStrategy === 'preferred'"
                    v-model="localStrategySettings.preferredSeedId"
                    label="优先种植种子"
                    filterable
                    :options="preferredSeedOptions"
                    @change="handlePreferredSeedChange"
                  />
                  <div v-else class="base-field">
                    <span id="strategy-preview-label" class="base-field__label">
                      {{ localStrategySettings.plantingStrategy === 'bag_priority' ? '第二优先策略预览' : '策略选种预览' }}
                    </span>
                    <output class="strategy-preview-value" aria-labelledby="strategy-preview-label">
                      <span class="truncate">{{ strategyPreviewLabel ?? '暂无预览' }}</span>
                    </output>
                  </div>
                </div>

                <div v-if="localStrategySettings.plantingStrategy === 'bag_priority'" class="space-y-3">
                  <div class="grid grid-cols-1 items-end gap-3 md:grid-cols-2">
                    <BaseSelect
                      v-model="localStrategySettings.bagSeedFallbackStrategy"
                      label="第二优先策略"
                      :options="BAG_FALLBACK_STRATEGY_OPTIONS"
                      @change="handleBagFallbackStrategyChange"
                    />
                    <div class="config-inline-switch">
                      <BaseSwitch
                        v-model="localStrategySettings.bagSeedMultiLandReservationEnabled"
                        label="为高优先级多格种子预留土地"
                      />
                      <p class="config-inline-switch__note">
                        开启后可能暂时留空部分土地，直到排在前面的多格种子凑齐连续布局；默认关闭。
                      </p>
                    </div>
                  </div>
                  <div class="border border-amber-200 rounded-lg bg-amber-50/70 p-3 space-y-3 dark:border-amber-800/50 dark:bg-amber-900/20">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div class="text-sm text-amber-900 font-semibold dark:text-amber-200">
                          背包种子优先顺序
                        </div>
                        <p class="mt-1 text-xs text-amber-700/90 dark:text-amber-300/90">
                          先按下方顺序消耗背包中的 1x1 / 2x2 种子；背包种子不足时，再按“第二优先策略”补种。切换第二优先策略或重置时会据此重新排序。
                        </p>
                        <p class="mt-1 text-xs text-amber-700/90 dark:text-amber-300/90">
                          配了土地限制的种子会先占用它能种的地块，再由不限制的种子使用剩余空地。
                        </p>
                      </div>
                      <NButton
                        size="tiny"
                        type="warning"
                        secondary
                        @click="resetBagSeedPriority"
                      >
                        重置顺序
                      </NButton>
                    </div>
                    <div v-if="bagSeedsLoading" class="py-4 text-center text-sm text-amber-700 dark:text-amber-300">
                      加载中...
                    </div>
                    <div v-else-if="bagSeedsError" class="py-4 text-center text-sm text-red-600 dark:text-red-400">
                      {{ bagSeedsError }}
                    </div>
                    <div v-else-if="bagSeeds.length === 0" class="py-4 text-center text-sm text-amber-700 dark:text-amber-300">
                      背包中暂无 1x1 / 2x2 种子
                    </div>
                    <div v-else class="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      <BagSeedPriorityItem
                        v-for="(seed, index) in sortedBagSeeds"
                        :key="seed.seedId"
                        :seed="seed"
                        :index="index"
                        :land-types="localStrategySettings.bagSeedLandTypes[String(seed.seedId)]"
                        :land-type-options="fertilizerLandTypeOptions"
                        :dragging="draggingBagSeedId === seed.seedId"
                        :can-move-up="index > 0"
                        :can-move-down="index < sortedBagSeeds.length - 1"
                        @move-up="moveBagSeedUp(seed.seedId)"
                        @move-down="moveBagSeedDown(seed.seedId)"
                        @update:land-types="setBagSeedLandTypes(seed.seedId, $event)"
                        @drag-start="startBagSeedDrag(seed.seedId, $event)"
                        @drag-end="endBagSeedDrag"
                        @drag-over="dragOverBagSeed(seed.seedId, $event)"
                        @drop="dropBagSeed(seed.seedId, $event)"
                      />
                    </div>
                    <div v-if="orphanRestrictedSeeds.length > 0" class="border-t border-amber-200 pt-2 dark:border-amber-800/50">
                      <div class="text-xs text-amber-800 dark:text-amber-300">
                        未持有但已配限制
                      </div>
                      <p class="mt-1 text-[11px] text-amber-700/80 dark:text-amber-300/80">
                        这些种子当前不在背包中，限制已保留，重新入库后仍生效。
                      </p>
                      <div class="mt-2 flex flex-wrap gap-1.5">
                        <span
                          v-for="item in orphanRestrictedSeeds"
                          :key="item.seedId"
                          class="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-[11px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                        >
                          {{ item.name }} · {{ item.scope }}
                          <button
                            type="button"
                            class="i-carbon-close text-amber-600 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-100"
                            :title="`清除 ${item.name} 的土地限制`"
                            :aria-label="`清除 ${item.name} 的土地限制`"
                            @click="setBagSeedLandTypes(item.seedId, [])"
                          />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </StrategySettingsCard>

              <StrategySettingsCard title="操作延迟" icon="i-carbon-timer" tone="amber">
                <div class="flex flex-col gap-3">
                  <div class="config-compact-switch">
                    <BaseSwitch
                      v-model="localStrategySettings.plantOrderRandom"
                      label="种植顺序随机"
                    />
                  </div>
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BaseInput
                      v-model.number="localStrategySettings.plantDelaySeconds"
                      label="种植延迟（秒）"
                      type="number"
                      min="0"
                      max="60"
                    />
                    <BaseInput
                      v-model.number="localStrategySettings.stealDelaySeconds"
                      label="偷菜延迟（秒）"
                      type="number"
                      min="0"
                      max="300"
                    />
                  </div>
                </div>
              </StrategySettingsCard>
            </div>

            <PlantingOverridesSettings
              v-model:overrides="localStrategySettings.plantingLandOverrides"
              v-model:region="localStrategySettings.twoByTwoRegion"
              :account-id="currentAccountId"
              :connected="isAccountConnected(currentAccountId)"
              :seeds="allPlantableSeeds"
            />

            <div class="strategy-pair strategy-pair--even">
              <StrategySettingsCard title="巡查间隔" icon="i-carbon-time" tone="blue">
                <div class="strategy-interval-list">
                  <div class="strategy-interval-row">
                    <span class="strategy-interval-row__label">自家农场（秒）</span>
                    <div class="grid grid-cols-2 gap-2.5">
                      <BaseInput
                        v-model.number="localStrategySettings.intervals.farmMin"
                        label="最小"
                        type="number"
                        min="1"
                      />
                      <BaseInput
                        v-model.number="localStrategySettings.intervals.farmMax"
                        label="最大"
                        type="number"
                        min="1"
                      />
                    </div>
                  </div>
                  <div class="strategy-interval-row">
                    <span class="strategy-interval-row__label">好友巡查（秒）</span>
                    <div class="grid grid-cols-2 gap-2.5">
                      <BaseInput
                        v-model.number="localStrategySettings.intervals.friendMin"
                        label="最小"
                        type="number"
                        min="1"
                      />
                      <BaseInput
                        v-model.number="localStrategySettings.intervals.friendMax"
                        label="最大"
                        type="number"
                        min="1"
                      />
                    </div>
                  </div>
                  <div class="strategy-interval-row">
                    <span class="strategy-interval-row__label">护主犬好友（秒）</span>
                    <div class="grid grid-cols-2 gap-2.5">
                      <BaseInput
                        v-model.number="localStrategySettings.intervals.protectDogHelpMin"
                        label="最小"
                        type="number"
                        min="1"
                      />
                      <BaseInput
                        v-model.number="localStrategySettings.intervals.protectDogHelpMax"
                        label="最大"
                        type="number"
                        min="1"
                      />
                    </div>
                  </div>
                </div>
              </StrategySettingsCard>

              <StrategySettingsCard title="静默时段" icon="i-carbon-moon" tone="violet">
                <div class="flex flex-col gap-3">
                  <div class="strategy-subbox">
                    <div class="config-compact-switch">
                      <BaseSwitch
                        v-model="localStrategySettings.friendQuietHours.enabled"
                        label="启用全局静默时段"
                      />
                    </div>
                    <QuietHoursFields
                      v-model:start="localStrategySettings.friendQuietHours.start"
                      v-model:end="localStrategySettings.friendQuietHours.end"
                      :disabled="!localStrategySettings.friendQuietHours.enabled"
                    />
                    <div class="config-compact-switch">
                      <BaseSwitch
                        v-model="localStrategySettings.friendQuietHours.continueFarm"
                        label="静默时继续自家巡查"
                        :disabled="!localStrategySettings.friendQuietHours.enabled"
                      />
                    </div>
                  </div>

                  <div class="strategy-subbox">
                    <div class="config-compact-switch">
                      <BaseSwitch
                        v-model="localStrategySettings.friendStealQuietHours.enabled"
                        label="启用偷菜独立静默时段"
                      />
                    </div>
                    <QuietHoursFields
                      v-model:start="localStrategySettings.friendStealQuietHours.start"
                      v-model:end="localStrategySettings.friendStealQuietHours.end"
                      :disabled="!localStrategySettings.friendStealQuietHours.enabled"
                    />
                    <p class="m-0 text-xs text-[var(--ui-muted)]">
                      仅跳过自动偷菜，不影响好友帮忙与自家巡查。
                    </p>
                  </div>
                </div>
              </StrategySettingsCard>
            </div>

            <SettingsSaveBar>
              <BaseButton
                v-if="canBulkSaveAccounts"
                variant="secondary"
                size="md"
                :loading="bulkSaving && bulkSaveTarget === 'strategy'"
                :disabled="strategySaving || bulkSaving"
                @click="bulkSaveTarget = 'strategy'"
              >
                保存到所有账号
              </BaseButton>
              <BaseButton
                variant="primary"
                size="md"
                :loading="strategySaving"
                @click="saveStrategySettings"
              >
                保存策略设置
              </BaseButton>
            </SettingsSaveBar>
          </div>
        </div>

        <!-- 自动控制 -->
        <div v-else-if="activeTab === 'automation'" class="space-y-4">
          <div v-if="settingsLoading" class="py-4 text-center text-gray-500">
            <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
            <p>加载中...</p>
          </div>

          <div v-else-if="!currentAccountId || loadedAccountId !== currentAccountId" class="py-8 text-center text-gray-500">
            <div class="i-carbon-settings mx-auto mb-2 text-3xl text-gray-400" />
            <p>{{ currentAccountId ? '账号设置加载失败，请切换账号或刷新页面重试' : '请先选择账号' }}</p>
          </div>

          <template v-else>
            <AutomationSettingsForm
              v-model="localAutomationSettings"
              :saving="automationSaving"
              :saving-all="bulkSaving && bulkSaveTarget === 'automation'"
              :can-save-all="canBulkSaveAccounts"
              :in-ranch="inRanch"
              :account-id="currentAccountId"
              :connected="isAccountConnected(currentAccountId)"
              :harvest-link-summary="harvestLinkSummary"
              :fertilizer-land-type-options="fertilizerLandTypeOptions"
              :fertilizer-options="fertilizerOptions"
              @save="saveAutomationSettings"
              @save-all="bulkSaveTarget = 'automation'"
            >
              <template #rail-footer>
                <section class="pause-dock" aria-label="暂停自动任务">
                  <div class="pause-dock__head">
                    <span class="i-carbon-pause-outline text-sm text-[var(--ui-muted)]" aria-hidden="true" />
                    <span class="pause-dock__title">定时暂停</span>
                    <span class="pause-dock__state" :class="{ 'is-paused': !!activePauseUntil }">
                      {{ activePauseUntil ? '暂停中' : '运行中' }}
                    </span>
                  </div>
                  <p v-if="activePauseUntil" class="pause-dock__time">
                    至 {{ new Date(activePauseUntil).toLocaleString() }}
                  </p>
                  <div class="pause-dock__actions">
                    <BaseButton v-if="activePauseUntil" size="sm" variant="primary" :disabled="pauseSaving" @click="saveAutomationPause(true)">
                      恢复
                    </BaseButton>
                    <BaseButton
                      size="sm"
                      variant="secondary"
                      :aria-expanded="pausePanelOpen || !!activePauseUntil"
                      @click="pausePanelOpen = !pausePanelOpen"
                    >
                      {{ pausePanelOpen ? '收起' : (activePauseUntil ? '调整' : '设置暂停') }}
                    </BaseButton>
                  </div>
                  <div v-if="pausePanelOpen" class="pause-dock__picker">
                    <BaseDateTimeInput v-model="pauseDateTime" label="恢复时间" hide-label class="w-full" :disabled="pauseSaving" />
                    <BaseButton size="sm" class="w-full" :loading="pauseSaving" :disabled="!pauseDateTime" @click="saveAutomationPause(false)">
                      暂停至该时间
                    </BaseButton>
                  </div>
                </section>
              </template>

              <template v-if="!inRanch && currentAccountId" #harvest-link>
                <HarvestLinkSettings
                  embedded
                  :account-id="currentAccountId"
                  :accounts="accounts"
                  @open-account="id => accountStore.selectAccount(id)"
                  @summary-change="harvestLinkSummary = $event"
                />
              </template>
            </AutomationSettingsForm>
          </template>
        </div>

        <!-- 运行监控 -->
        <div v-else-if="activeTab === 'monitor'" class="space-y-4">
          <RuntimeMonitorPanel :space="inRanch ? 'ranch' : inRestaurant ? 'restaurant' : 'farm'" />
        </div>

        <!-- 系统设置 -->
        <div v-else-if="activeTab === 'system'" class="system-settings-layout">
          <div ref="systemTools" class="system-settings-layout">
            <div class="system-settings-primary" :class="{ 'system-settings-primary--single': !canManageUsers }">
              <RuntimeEnvironmentSettings class="system-environment-card" />
              <div v-if="canManageUsers" class="system-settings-support">
                <QqGatewaySettings />
                <RuntimeDiagnosticsPanel id="system-runtime-diagnostics" class="system-tool-card" />
              </div>
            </div>
            <OfficialResourcesPanel v-if="canManageUsers" id="system-official-resources" class="system-tool-card" />

            <section v-if="userStore.userInfo?.role === 'admin'" class="system-update-card min-w-0 farm-card rounded-lg p-4">
              <SettingsSectionHeader title="版本更新" icon="i-carbon-renew" description="检查分支更新、拉取代码与回滚历史版本" />

              <div v-if="updateLoading && !updateStatus" class="py-6 text-center text-gray-500">
                <span class="i-svg-spinners-90-ring-with-bg inline-block text-2xl" />
              </div>
              <div v-else-if="updateStatus" class="update-workspace">
                <section class="update-pane update-pane--status" aria-labelledby="update-status-title">
                  <header class="update-pane__head">
                    <div class="update-pane__heading">
                      <h5 id="update-status-title" class="update-pane__title">
                        当前版本
                      </h5>
                      <span class="update-state" :class="`update-state--${updateHeadline.tone}`">
                        <span v-if="updateHeadline.tone === 'busy'" class="i-svg-spinners-90-ring-with-bg" aria-hidden="true" />
                        {{ updateHeadline.label }}
                      </span>
                    </div>
                    <div class="update-pane__actions">
                      <BaseButton
                        variant="secondary"
                        size="sm"
                        :loading="updateChecking"
                        :disabled="!updateStatus.canCheck || updatePulling || updateApplying || updateStatus.deployBusy"
                        @click="handleCheckSystemUpdates"
                      >
                        <span class="i-carbon-renew mr-1" aria-hidden="true" />检查更新
                      </BaseButton>
                      <BaseButton
                        v-if="updateStatus.canPull"
                        variant="secondary"
                        size="sm"
                        :loading="updatePulling"
                        :disabled="updateChecking || updateApplying || updateStatus.deployBusy"
                        @click="handlePullSystemUpdates"
                      >
                        仅拉取代码
                      </BaseButton>
                      <BaseButton
                        v-if="updateStatus.applySupported && updateStatus.behindCount > 0"
                        variant="primary"
                        size="sm"
                        :loading="updateApplying"
                        :disabled="!updateStatus.canApply || updateChecking || updatePulling"
                        @click="handleApplySystemUpdate(true)"
                      >
                        拉取并更新
                      </BaseButton>
                      <BaseButton
                        v-else-if="updateStatus.applySupported && updateStatus.needsApply"
                        variant="primary"
                        size="sm"
                        :loading="updateApplying"
                        :disabled="!updateStatus.canApply || updateChecking || updatePulling"
                        @click="handleApplySystemUpdate(false)"
                      >
                        应用更新
                      </BaseButton>
                    </div>
                  </header>

                  <dl class="update-facts">
                    <div v-if="updateStatus.versionInfo" class="update-fact">
                      <dt>发布版本</dt>
                      <dd class="update-fact__value font-mono">
                        <span>{{ updateStatus.versionInfo.releaseVersion }}</span>
                        <span class="update-fact__muted">
                          Core {{ updateStatus.versionInfo.coreVersion }} · Web {{ updateStatus.versionInfo.webVersion }}
                        </span>
                      </dd>
                    </div>
                    <template v-if="updateStatus.gitSupported">
                      <div class="update-fact">
                        <dt>分支</dt>
                        <dd class="update-fact__value font-mono">
                          <span>{{ updateStatus.detached ? '游离 HEAD' : (updateStatus.branch || '-') }}</span>
                          <span class="update-fact__muted" aria-label="跟踪">→</span>
                          <span :class="{ 'update-fact__muted': !updateStatus.upstream }">{{ updateStatus.upstream || '未关联远程' }}</span>
                        </dd>
                      </div>
                      <div class="update-fact">
                        <dt>提交</dt>
                        <dd class="update-fact__value" :title="updateStatus.commitSubject || undefined">
                          <code class="update-fact__sha">{{ updateStatus.shortCommit || '-' }}</code>
                          <span v-if="updateStatus.commitSubject" class="update-fact__subject">{{ updateStatus.commitSubject }}</span>
                        </dd>
                      </div>
                    </template>
                    <div v-else class="update-fact">
                      <dt>运行方式</dt>
                      <dd class="update-fact__value">
                        {{ updateStatus.mode === 'docker' ? 'Docker 容器' : updateStatus.mode === 'binary' ? '独立可执行文件' : '标准部署' }}
                      </dd>
                    </div>
                    <div class="update-fact">
                      <dt>最近检查</dt>
                      <dd class="update-fact__value">
                        {{ formatUpdateTimestamp(updateStatus.lastCheckedAt) }}
                        <span v-if="updateStatus.releaseCheck?.source" class="update-fact__muted">
                          （{{ updateStatus.releaseCheck.source }}）
                        </span>
                      </dd>
                    </div>
                  </dl>

                  <div
                    v-if="updateStatus.releaseCheck?.status === 'update_available'"
                    class="update-notice update-notice--warn"
                  >
                    {{ updateStatus.releaseCheck.message }}
                    <a
                      :href="updateStatus.releaseCheck.releaseUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="ml-1 underline"
                    >
                      查看发布页
                    </a>
                  </div>
                  <div
                    v-else-if="updateStatus.releaseCheck?.status === 'offline'"
                    class="update-notice update-notice--muted"
                  >
                    {{ updateStatus.releaseCheck.message }}
                  </div>

                  <div v-if="!updateStatus.gitSupported" class="update-notice update-notice--muted">
                    {{ updateStatus.unsupportedReason }}
                  </div>

                  <template v-else>
                    <div v-if="updateStatus.dirtyFiles.length" class="update-notice update-notice--warn">
                      检测到未提交的本地修改（{{ updateStatus.dirtyFiles.slice(0, 3).join('，') }}{{ updateStatus.dirtyFiles.length > 3 ? ' 等' : '' }}），已禁用自动拉取以避免覆盖。
                    </div>

                    <div v-if="updateStatus.aheadCount > 0" class="update-notice update-notice--warn">
                      本地有 {{ updateStatus.aheadCount }} 个未推送的提交，无法直接自动拉取更新。
                    </div>

                    <div v-if="updateStatus.needsApply && updateStatus.behindCount === 0" class="update-notice update-notice--info">
                      {{ updateStatus.updateHint }}
                    </div>

                    <div v-if="updateStatus.hostMaintenance" class="update-notice update-notice--muted">
                      {{ updateStatus.hostMaintenance }}
                    </div>

                    <div v-if="updateStatus.behindCount > 0" class="update-block">
                      <div class="update-block__title">
                        可拉取更新<span class="update-block__count">{{ updateStatus.behindCount }}</span>
                      </div>
                      <ul class="update-commits">
                        <li v-for="item in updateStatus.incomingCommits" :key="item.hash" class="update-commits__row">
                          <code class="update-commits__sha">{{ item.shortHash }}</code>
                          <span class="update-commits__subject" :title="item.subject">{{ item.subject }}</span>
                          <span class="update-commits__author">{{ item.author }}</span>
                        </li>
                      </ul>
                    </div>

                    <div v-if="!updateStatus.applySupported && updateStatus.applyUnsupportedReason" class="update-notice update-notice--muted">
                      {{ updateStatus.applyUnsupportedReason }}
                    </div>
                  </template>

                  <div
                    v-if="updateStatus.job"
                    class="update-block update-job"
                    :class="`update-job--${updateStatus.job.status}`"
                    role="status"
                  >
                    <div class="update-block__title">
                      <span
                        v-if="updateStatus.job.status === 'running'"
                        class="update-job__icon i-svg-spinners-90-ring-with-bg"
                        aria-hidden="true"
                      />
                      <span
                        v-else-if="updateStatus.job.status === 'succeeded'"
                        class="update-job__icon i-carbon-checkmark-filled"
                        aria-hidden="true"
                      />
                      <span v-else class="update-job__icon i-carbon-warning-filled" aria-hidden="true" />
                      <span class="min-w-0 truncate">
                        {{ updateStatus.job.phase || '更新任务' }}{{ updateStatus.job.detail ? ` · ${updateStatus.job.detail}` : '' }}
                      </span>
                    </div>
                    <div v-if="updateStatus.job.error" class="update-job__error">
                      {{ updateStatus.job.error }}
                    </div>
                    <pre v-if="updateStatus.job.recentLines?.length" class="update-job__log">{{ updateStatus.job.recentLines.slice(-6).join('\n') }}</pre>
                  </div>

                  <div v-if="updateActionError || updateStatus.lastCheckError" role="alert" class="update-error">
                    {{ updateActionError || updateStatus.lastCheckError }}
                  </div>
                </section>

                <ReleaseRollbackPanel
                  class="update-pane update-pane--releases"
                  :releases="updateStatus.releases || []"
                  :summary="updateStatus.releasesSummary || emptyReleasesSummary"
                  :mode="updateStatus.mode"
                  :apply-supported="updateStatus.applySupported"
                  :apply-unsupported-reason="updateStatus.applyUnsupportedReason"
                  :deploy-busy="updateStatus.deployBusy"
                  :keep-backups="updateStatus.keepBackups"
                  :disabled="updateChecking || updatePulling || updateApplying"
                  @status-updated="handleReleaseStatusUpdated"
                  @backup-changed="updateStatus.keepBackups = $event"
                />
              </div>
              <div v-else-if="updateActionError" class="flex flex-wrap items-center gap-2">
                <span class="text-xs text-red-600 dark:text-red-400">{{ updateActionError }}</span>
                <BaseButton size="sm" variant="secondary" @click="loadUpdateStatus()">
                  重新加载
                </BaseButton>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>

    <ConfirmModal
      :show="!!bulkSaveTarget"
      :title="bulkSaveTarget === 'strategy' ? '批量保存策略设置到所有账号' : '批量保存自动控制到所有账号'"
      :message="`确定将当前${bulkSaveTarget === 'strategy' ? '策略设置' : '自动控制'}同步保存到全部 ${(accountStore.accounts || []).length} 个账号吗？会覆盖其他账号的同类配置。`"
      confirm-text="确认同步保存"
      :loading="bulkSaving"
      @confirm="confirmBulkSave"
      @cancel="bulkSaveTarget = null"
    />

    <ConfirmModal
      :show="modalVisible"
      :title="modalConfig.title"
      :message="modalConfig.message"
      :type="modalConfig.type"
      :is-alert="modalConfig.isAlert"
      confirm-text="知道了"
      @confirm="modalVisible = false"
      @cancel="modalVisible = false"
    />
  </div>
</template>

<style scoped>
.pause-dock {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.pause-dock__head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}

.pause-dock__title {
  font-weight: 600;
  color: var(--ui-ink);
}

.pause-dock__state {
  margin-left: auto;
  font-size: 11px;
  font-weight: 600;
  color: var(--ui-muted);
}

.pause-dock__state.is-paused {
  color: var(--ui-warning);
}

.pause-dock__time {
  margin: 0;
  font-size: 11.5px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.pause-dock__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pause-dock__picker {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border);
}

.strategy-pair {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}

.strategy-pair--even {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.strategy-pair--single {
  grid-template-columns: minmax(0, 1fr);
}

.strategy-interval-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.is-account-selected {
  border-color: var(--ui-selected-border) !important;
  background: var(--ui-selected-bg) !important;
  box-shadow: var(--ui-selected-shadow) !important;
}

.strategy-interval-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.strategy-interval-row__label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}

.strategy-subbox {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
  min-width: 0;
}

.config-inline-switch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
}

.config-inline-switch :deep(.base-switch),
.config-compact-switch :deep(.base-switch) {
  width: auto;
  flex-direction: row;
  justify-content: flex-start;
  gap: 10px;
}

.config-inline-switch__note {
  margin: 0;
  font-size: 12px;
  color: var(--ui-muted);
}

@media (max-width: 1099px) {
  .strategy-pair,
  .strategy-pair--even {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 899px) {
  .pause-dock {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
  }

  .pause-dock__head {
    flex: 1 1 auto;
  }

  .pause-dock__state {
    margin-left: 6px;
  }

  .pause-dock__picker {
    width: 100%;
  }
}

@media (max-width: 639px) {
  .config-inline-switch :deep(.base-switch),
  .config-compact-switch :deep(.base-switch) {
    width: 100%;
    flex-direction: row-reverse;
    justify-content: space-between;
    min-height: 40px;
  }
}

.system-tool-card {
  scroll-margin-top: 20px;
}
.system-settings-layout {
  display: grid;
  min-width: 0;
  gap: 16px;
}
.system-settings-support {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 16px;
  height: 100%;
}
.system-settings-layout {
  container: system-settings / inline-size;
}
.system-settings-primary {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: stretch;
  gap: 16px;
  min-width: 0;
}
.system-environment-card,
.system-settings-support > * {
  min-width: 0;
}
.system-settings-support > :last-child {
  flex: 1 1 auto;
}
@container system-settings (min-width: 1000px) {
  .system-settings-primary:not(.system-settings-primary--single) {
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  }
}
@container system-settings (max-width: 599px) {
  .system-settings-primary,
  .system-settings-support {
    gap: 16px;
  }
}
.strategy-preview-value {
  display: flex;
  min-height: 38px;
  align-items: center;
  padding-inline: 11px;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-control);
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 14px;
}

.notification-type-label {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
  line-height: 20px;
}

.system-update-card {
  container-type: inline-size;
}

/* ==================== 版本更新 ==================== */
.update-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}

/* 两栏同一结构：标题行（标题 + 状态，右侧操作）+ 内容，网格行内等高拉伸。 */
.update-pane {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}

.update-pane--releases {
  padding-top: 18px;
  border-top: 1px solid var(--ui-border);
}

.update-pane__head {
  display: flex;
  min-height: 32px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.update-pane__heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.update-pane__title {
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
  line-height: 20px;
  white-space: nowrap;
}

.update-pane__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.update-state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 18px;
  white-space: nowrap;
}

.update-state--ok {
  background: color-mix(in srgb, var(--ui-primary) 13%, transparent);
  color: var(--ui-primary);
}

.update-state--pending,
.update-state--busy {
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
}

.update-state--warn {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.update-state--muted {
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
}

.update-facts {
  margin: 0;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.update-fact {
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr);
  align-items: baseline;
  gap: 12px;
  padding: 9px 12px;
}

.update-fact + .update-fact {
  border-top: 1px solid var(--ui-border);
}

.update-fact dt {
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 20px;
}

.update-fact__value {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 20px;
  white-space: nowrap;
}

.update-fact__muted {
  color: var(--ui-subtle);
}

.update-fact__sha {
  flex-shrink: 0;
  color: var(--ui-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-weight: var(--fw-600);
}

.update-fact__subject {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.update-notice {
  padding: 9px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  font-size: 12px;
  line-height: 1.55;
}

.update-notice--muted {
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
}

.update-notice--warn {
  border-color: color-mix(in srgb, var(--ui-warning) 35%, var(--ui-border));
  background: var(--ui-warning-soft);
  color: var(--ui-ink);
}

.update-notice--info {
  border-color: color-mix(in srgb, var(--ui-blue) 30%, var(--ui-border));
  background: var(--ui-blue-soft);
  color: var(--ui-ink);
}

/* 可拉取提交与任务日志共用同一种块：标题行 + 内容。 */
.update-block {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.update-block__title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
  line-height: 20px;
}

.update-block__count {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
  font-size: 11px;
  line-height: 18px;
}

.update-commits {
  display: flex;
  max-height: 172px;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0 12px 10px;
  overflow-y: auto;
  list-style: none;
}

.update-commits__row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  line-height: 1.45;
}

.update-commits__sha {
  flex-shrink: 0;
  color: var(--ui-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.update-commits__subject {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--ui-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-commits__author {
  flex-shrink: 0;
  color: var(--ui-muted);
  font-size: 11px;
}

.update-job--running {
  border-color: color-mix(in srgb, var(--ui-blue) 35%, var(--ui-border));
}

.update-job--succeeded {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.update-job--failed {
  border-color: color-mix(in srgb, var(--ui-danger) 40%, var(--ui-border));
}

.update-job__icon {
  flex-shrink: 0;
  font-size: 16px;
}

.update-job--running .update-job__icon {
  color: var(--ui-blue);
}

.update-job--succeeded .update-job__icon {
  color: var(--ui-primary);
}

.update-job--failed .update-job__icon {
  color: var(--ui-danger);
}

.update-job__error {
  padding: 0 12px 9px;
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 1.5;
}

.update-job__log {
  margin: 0;
  padding: 10px 12px;
  border-top: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-ink) 4%, transparent);
  color: var(--ui-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-all;
}

.update-error {
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 1.5;
}

@container (min-width: 860px) {
  .update-workspace {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
    gap: 0;
  }

  .update-pane--status {
    padding-right: 24px;
  }

  .update-pane--releases {
    padding-top: 0;
    padding-left: 24px;
    border-top: none;
    border-left: 1px solid var(--ui-border);
  }
}
</style>
