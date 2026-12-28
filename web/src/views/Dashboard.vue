<script setup lang="ts">
import type { Ref } from 'vue'
import type { CareerHarvestSteal as Career } from '@/components/CareerHarvestSteal.vue'
import type { OverviewSpan } from '@/composables/useOverviewLayout'
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import api from '@/api'
import AccountModal from '@/components/AccountModal.vue'
import OverviewCareerPanel from '@/components/OverviewCareerPanel.vue'
import OverviewEditDock from '@/components/OverviewEditDock.vue'
import OverviewHeroCard from '@/components/OverviewHeroCard.vue'
import OverviewLayoutTrigger from '@/components/OverviewLayoutTrigger.vue'
import OverviewStatsCard from '@/components/OverviewStatsCard.vue'
import OverviewWidgetFrame from '@/components/OverviewWidgetFrame.vue'
import RunLogPanel from '@/components/RunLogPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { FARM_WIDGET_DEFS } from '@/composables/overview-widget-defs'
import { useOverviewLayout } from '@/composables/useOverviewLayout'
import { getAccountLoginLabel, useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useBagStore } from '@/stores/bag'
import { usePetStore } from '@/stores/pet'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { formatFarmBucket } from '@/utils/farm-inventory'

const IMG_BASE = '/game-config/seed_images_named/seed_images'
const PET_DOG_FALLBACK = '/activity-assets/chuanshu/petTravelDogIcon/icon_petTravel_dog_0.png'

const layout = useOverviewLayout('farm', FARM_WIDGET_DEFS)
const draggingId = ref('')
const pageHeaderActionsTarget = inject<Ref<HTMLElement | null>>('page-header-actions-target')

const appStore = useAppStore()
const statusStore = useStatusStore()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const petStore = usePetStore()
const settingStore = useSettingStore()
const showAccountModal = ref(false)

async function handleAccountSaved(savedId?: string) {
  showAccountModal.value = false
  await accountStore.fetchAccounts()
  if (savedId)
    accountStore.selectAccount(savedId)
}

const {
  status,
  dailyGifts,
  diamondBalance,
  realtimeConnected,
  currentAccountConnected,
} = storeToRefs(statusStore)
const { settings } = storeToRefs(settingStore)
const { currentAccountId, currentAccount, accounts } = storeToRefs(accountStore)
const isOnline = computed(() => currentAccountConnected.value)
const { dashboardItems: bagItems, loadedAccountId: bagAccountId } = storeToRefs(bagStore)
const dashboardItems = computed(() => bagAccountId.value === currentAccountId.value ? bagItems.value : [])
const lastBagFetchAt = ref(0)

const displayName = computed(() => {
  const account = accountStore.currentAccount
  const gameName = status.value?.status?.name
  if (gameName) {
    if (account?.name && account.name !== gameName)
      return `${gameName} (${account.name})`
    return gameName
  }
  if (!status.value?.connection?.connected) {
    if (account) {
      if (account.name && account.nick && account.name !== account.nick)
        return `${account.nick} (${account.name})`
      return account.name || account.nick || '未登录'
    }
    return '未登录'
  }
  if (account) {
    if (account.name && account.nick && account.name !== account.nick)
      return `${account.nick} (${account.name})`
    return account.name || account.nick || '未命名'
  }
  return '未命名'
})

const expRate = computed(() => {
  const farmRate = status.value?.farmRate
  if (farmRate?.available && Number.isFinite(Number(farmRate.expPerHour)) && Number(farmRate.expPerHour) > 0)
    return `${Math.floor(Number(farmRate.expPerHour)).toLocaleString('zh-CN')}/时`
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.sessionElapsedSeconds ?? status.value?.uptime ?? 0
  if (!uptime)
    return '0/时'
  const hours = uptime / 3600
  const rate = hours > 0 ? (gain / hours) : 0
  return `${Math.floor(rate).toLocaleString('zh-CN')}/时`
})

const expHintText = computed(() => {
  if (!currentAccount.value)
    return '添加账号后开始同步'
  const farmRate = status.value?.farmRate
  if (isOnline.value && farmRate?.available && Number(farmRate.growingCount) > 0) {
    const goldRate = Math.floor(Number(farmRate.grossGoldPerHour || 0)).toLocaleString('zh-CN')
    return `理论时均（在种 ${farmRate.growingCount} 块 · 金币约 ${goldRate}/时）`
  }
  return '上线后实时预测升级时间'
})

const fertilizerNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1011))
const fertilizerOrganic = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1012))
const collectionNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3001))
const collectionRare = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3002))

const career = ref<Career | null>(null)
const careerOwner = ref('')
const landSummary = ref<{ harvestable: number, growing: number, care: number, empty: number, total: number } | null>(null)
const landSummaryOwner = ref('')
const liveStatus = computed(() => String(status.value?.accountId || '') === String(currentAccountId.value || '') ? status.value : null)

watch(
  [currentAccountId, isOnline, () => liveStatus.value?.operations?.harvest, () => liveStatus.value?.operations?.steal],
  async ([accountId, online], _, onCleanup) => {
    if (careerOwner.value !== accountId)
      career.value = null
    if (landSummaryOwner.value !== accountId)
      landSummary.value = null
    if (!accountId || !online || !liveStatus.value)
      return
    const request = new AbortController()
    onCleanup(() => request.abort())
    try {
      const config = { headers: { 'x-account-id': accountId }, signal: request.signal, skipErrorToast: true }
      const { data } = await api.get('/api/lands', config)
      if (!request.signal.aborted && currentAccountId.value === accountId && data.ok) {
        careerOwner.value = accountId
        career.value = data.data.career ?? null
        const s = data.data.summary || {}
        const list = Array.isArray(data.data.lands) ? data.data.lands : []
        const harvestable = Number(s.harvestable ?? list.filter((l: any) => l.status === 'harvestable').length) || 0
        const growing = Number(s.growing ?? list.filter((l: any) => l.status === 'growing').length) || 0
        const care = Number((s.needWater || 0) + (s.needWeed || 0) + (s.needBug || 0))
          || list.filter((l: any) => l.needWater || l.needWeed || l.needBug).length
        const empty = Number(s.empty ?? list.filter((l: any) => l.status === 'empty').length) || 0
        landSummaryOwner.value = accountId
        landSummary.value = { harvestable, growing, care, empty, total: list.length }
      }
    }
    catch {
      // Keep last known snapshot on transient failures.
    }
  },
  { immediate: true },
)

const petSnapshot = computed(() => petStore.accountId === currentAccountId.value ? petStore.snapshot : null)
const activeDog = computed(() => petSnapshot.value?.dogs?.find(d => d.active) || petSnapshot.value?.dogs?.find(d => d.owned) || null)
const ownedPetCount = computed(() => petSnapshot.value?.dogs?.filter(d => d.owned).length ?? 0)
const petAvatarFailed = ref(false)
watch(() => activeDog.value?.image, () => {
  petAvatarFailed.value = false
})

const protectPercent = computed(() => {
  const remain = Number(petSnapshot.value?.remainingDuration) || 0
  const max = Number(petSnapshot.value?.maxProtectDuration) || 86400
  if (remain <= 0 || max <= 0)
    return 0
  return Math.min(100, Math.max(4, Math.round((remain / max) * 100)))
})

const landBarTotal = computed(() => {
  const s = landSummary.value
  if (!s)
    return 0
  return s.harvestable + s.care + s.growing + s.empty
})

function landSegWidth(val: number) {
  const total = landBarTotal.value
  if (!total || val <= 0)
    return '0%'
  return `${Math.max(4, Math.round((val / total) * 100))}%`
}

function accountStateLabel(acc: any) {
  return acc.running ? '运行中' : '已停止'
}

function formatPetDuration(sec: number | undefined) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  if (!s)
    return '未开启'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}时${m}分` : `${m}分`
}

const STRATEGY_LABELS: Record<string, string> = {
  preferred: '指定种子',
  bag_smart: '背包智能',
  max_exp: '经验优先',
  max_profit: '利润优先',
  max_fert_exp: '施肥经验优先',
  max_fert_profit: '施肥利润优先',
  level: '等级最高',
}

const FERTILIZER_LABELS: Record<string, string> = {
  none: '不施肥',
  normal: '普通化肥',
  organic: '有机化肥',
  both: '双肥混合',
  smart: '智能补肥',
}

const giftSummary = computed(() => {
  const list = Array.isArray(dailyGifts.value?.gifts) ? dailyGifts.value.gifts : []
  const done = list.filter((g: any) => g.doneToday).length
  return { list, done, total: list.length }
})

const farmTasks = computed(() => {
  const list = Array.isArray(dailyGifts.value?.tasks) ? dailyGifts.value.tasks : []
  const claimed = list.filter((t: any) => t.isClaimed || t.claimed).length
  const claimable = list.filter((t: any) => !(t.isClaimed || t.claimed) && (t.canClaim || t.isCompleted)).length
  return { list, claimed, claimable, total: list.length }
})

const dailyHeaderMeta = computed(() => {
  if (!isOnline.value)
    return '离线 · 待同步'
  const parts: string[] = []
  if (giftSummary.value.total)
    parts.push(`礼包 ${giftSummary.value.done}/${giftSummary.value.total}`)
  if (farmTasks.value.total)
    parts.push(`任务 ${farmTasks.value.claimed}/${farmTasks.value.total}`)
  return parts.length ? parts.join(' · ') : '同步中'
})

const strategySummary = computed(() => {
  const s = settings.value
  const auto = (s?.automation || {}) as Record<string, any>
  return {
    planting: STRATEGY_LABELS[String(s?.plantingStrategy || '')] || (s?.plantingStrategy ? String(s.plantingStrategy) : '未配置'),
    fertilizer: FERTILIZER_LABELS[String(auto.fertilizer || 'none')] || '不施肥',
    autoPlant: auto.farm !== false,
    autoFriend: auto.friend !== false,
    autoSell: auto.sell !== false,
  }
})

watch([currentAccountId, isOnline], ([id, online]) => {
  if (id && online) {
    void petStore.fetchPetInfo(id)
    void statusStore.fetchDailyGifts(id)
    void settingStore.fetchSettings(id)
  }
  else if (id) {
    void settingStore.fetchSettings(id)
  }
}, { immediate: true })

const inventory = computed(() => [
  { label: '普通化肥', value: formatFarmBucket(fertilizerNormal.value), image: `${IMG_BASE}/80001.png` },
  { label: '有机化肥', value: formatFarmBucket(fertilizerOrganic.value), image: `${IMG_BASE}/80012.png` },
  { label: '普通收藏点', value: formatPlainNumber(collectionNormal.value?.count), image: `${IMG_BASE}/3001.png` },
  { label: '典藏收藏点', value: formatPlainNumber(collectionRare.value?.count), image: `${IMG_BASE}/3002.png` },
])

const assets = computed(() => [
  { key: 'gold', label: '金币', image: `${IMG_BASE}/1001.png`, value: currentAccount.value ? formatAssetAmount(status.value?.status?.gold) : '—', delta: status.value?.sessionGoldGained || 0 },
  { key: 'coupon', label: '点券', image: `${IMG_BASE}/1002.png`, value: currentAccount.value ? formatAssetAmount(status.value?.status?.coupon) : '—', delta: status.value?.sessionCouponGained || 0 },
  { key: 'goldBean', label: '金豆豆', image: `${IMG_BASE}/1005.png`, value: currentAccount.value ? formatAssetAmount(status.value?.status?.goldBean) : '—', delta: 0 },
  { key: 'diamond', label: '钻石', image: `${IMG_BASE}/1004.png`, value: currentAccount.value ? formatAssetAmount(diamondBalance.value) : '—', delta: 0 },
])
const heroRefreshing = ref(false)
async function handleHeroRefresh() {
  if (heroRefreshing.value)
    return
  heroRefreshing.value = true
  try {
    await refresh()
    await refreshDiamond()
  }
  finally {
    heroRefreshing.value = false
  }
}

const nextFarmCheck = ref('--:--:--')
const nextFriendCheck = ref('--:--:--')
const localUptime = ref(0)
let localNextFarmRemainSec = 0
let localNextFriendRemainSec = 0
let farmQuiet = false
let friendQuiet = false

function updateCountdowns() {
  if (!isOnline.value) {
    nextFarmCheck.value = '离线'
    nextFriendCheck.value = '离线'
  }
  else {
    localUptime.value++
    const paused = Number(status.value?.automationPausedUntil || 0) > Date.now()
    if (paused)
      nextFarmCheck.value = '已暂停'
    else if (farmQuiet)
      nextFarmCheck.value = '静默中'
    else if (localNextFarmRemainSec > 0) {
      localNextFarmRemainSec--
      nextFarmCheck.value = formatDuration(localNextFarmRemainSec)
    }
    else {
      nextFarmCheck.value = '巡查中...'
    }

    if (paused)
      nextFriendCheck.value = '已暂停'
    else if (friendQuiet)
      nextFriendCheck.value = '静默中'
    else if (localNextFriendRemainSec > 0) {
      localNextFriendRemainSec--
      nextFriendCheck.value = formatDuration(localNextFriendRemainSec)
    }
    else {
      nextFriendCheck.value = '巡查中...'
    }
  }
}

watch(() => status.value?.nextChecks, (nextChecks) => {
  if (nextChecks) {
    localNextFarmRemainSec = nextChecks.farmRemainSec || 0
    localNextFriendRemainSec = nextChecks.friendRemainSec
      ?? nextChecks.helpRemainSec
      ?? nextChecks.stealRemainSec
      ?? 0
    farmQuiet = !!nextChecks.farmQuiet
    friendQuiet = nextChecks.friendQuiet
      ?? nextChecks.helpQuiet
      ?? nextChecks.stealQuiet
      ?? false
    updateCountdowns()
  }
}, { immediate: true })

watch(() => status.value?.uptime, (uptime) => {
  if (uptime !== undefined)
    localUptime.value = uptime
}, { immediate: true })

function formatDuration(seconds: number) {
  if (seconds <= 0)
    return '00:00:00'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  const pad = (n: number) => n.toString().padStart(2, '0')
  if (d > 0)
    return `${d}天 ${pad(h)}:${pad(m)}:${pad(s)}`
  return `${pad(h)}:${pad(m)}:${pad(s)}`
}

const OP_META: Record<string, { label: string, image: string }> = {
  harvest: { label: '收获', image: '/nav-icons/op-harvest.svg' },
  farming: { label: '务农', image: `${IMG_BASE}/10007.png` },
  fertilize: { label: '施肥', image: `${IMG_BASE}/80001.png` },
  plant: { label: '种植', image: '/nav-icons/farm-land.svg' },
  steal: { label: '偷菜', image: '/nav-icons/op-steal.svg' },
  helpFarming: { label: '帮务农', image: '/activity-assets/friend-recall/icon.png' },
  taskClaim: { label: '任务', image: '/nav-icons/op-task.svg' },
  sell: { label: '出售', image: `${IMG_BASE}/1001.png` },
}

const todayOperations = computed(() => {
  const ops = status.value?.operations || {}
  return Object.keys(ops)
    .filter(key => key !== 'upgrade' && key !== 'levelUp')
    .map(key => ({
      key,
      count: ops[key],
      label: OP_META[key]?.label || key,
      image: OP_META[key]?.image,
      icon: OP_META[key] ? undefined : 'i-carbon-activity',
    }))
})

const patrolLive = computed(() => isOnline.value && !(Number(status.value?.automationPausedUntil || 0) > Date.now()))
const patrolStatusText = computed(() => {
  if (!isOnline.value)
    return '离线'
  if (Number(status.value?.automationPausedUntil || 0) > Date.now())
    return '已暂停'
  if (farmQuiet && friendQuiet)
    return '安静时段'
  return '托管运行中'
})

const patrols = computed(() => [
  { label: '自家巡查', image: '/nav-icons/farm-land.svg', value: nextFarmCheck.value },
  { label: '好友巡查', image: '/activity-assets/friend-recall/icon.png', value: nextFriendCheck.value },
])

const platformLabel = computed(() => getAccountLoginLabel(accountStore.currentAccount))
const accountAvatar = computed(() => {
  const account = accountStore.currentAccount
  if (!account)
    return ''
  const live = String(status.value?.accountId || '') === String(account.id || '')
    ? String(status.value?.status?.avatarUrl || '').trim()
    : ''
  return live || String(account.avatar || '').trim()
})

function formatPlainNumber(value: unknown) {
  const num = Number(value)
  return Number.isFinite(num) ? num.toLocaleString('zh-CN') : '0'
}

function getExpPercent(p: any) {
  if (!p || !p.needed)
    return 0
  return Math.min(100, Math.max(0, (p.current / p.needed) * 100))
}

function formatAssetAmount(value: unknown) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)).toLocaleString('zh-CN') : '0'
}

function taskPercent(task: any) {
  const total = Number(task.totalProgress ?? task.total ?? 0)
  if (total <= 0)
    return 0
  return Math.min(100, Math.max(0, (Number(task.progress || 0) / total) * 100))
}

async function refreshBag(force = false) {
  if (!currentAccountId.value || !isOnline.value)
    return
  const now = Date.now()
  if (!force && now - lastBagFetchAt.value < 2500)
    return
  lastBagFetchAt.value = now
  await bagStore.fetchBag(currentAccountId.value)
}

async function refreshDiamond() {
  if (!currentAccountId.value || !isOnline.value)
    return
  await statusStore.fetchDiamond(currentAccountId.value)
}

async function refresh() {
  if (!currentAccountId.value || !currentAccount.value)
    return
  if (!realtimeConnected.value)
    await statusStore.fetchStatus(currentAccountId.value)
  await refreshBag()
}

watch(currentAccountId, async () => {
  diamondBalance.value = 0
  await refresh()
  await refreshDiamond()
})

watch(isOnline, (connected) => {
  if (connected) {
    refreshBag(true)
    refreshDiamond()
  }
})

function operationsEqual(next: Record<string, unknown> | null | undefined, prev: Record<string, unknown> | null | undefined) {
  const nextOperations = next || {}
  const prevOperations = prev || {}
  const nextKeys = Object.keys(nextOperations)
  const prevKeys = Object.keys(prevOperations)
  return nextKeys.length === prevKeys.length && nextKeys.every(key => nextOperations[key] === prevOperations[key])
}

watch(() => status.value?.operations, (next, prev) => {
  if (!realtimeConnected.value || operationsEqual(next, prev))
    return
  refreshBag()
})

onMounted(async () => {
  appStore.overviewLayoutHost = {
    title: '农场首页模块',
    items: () => layout.drawerItems.value,
    isEditing: () => layout.editing.value,
    toggleVisible: layout.setWidgetVisible,
    resize: onResize,
    resizeHeight: onResizeHeight,
    move: layout.moveItem,
    startDragMode: () => { layout.editing.value = true },
    stopDragMode: () => { layout.editing.value = false },
    reset: layout.resetLayout,
  }
  await refresh()
  await refreshDiamond()
})

onBeforeUnmount(() => {
  appStore.overviewLayoutHost = null
})

useIntervalFn(updateCountdowns, 1000)

function onDropOn(targetId: string) {
  if (draggingId.value && draggingId.value !== targetId)
    layout.reorderWidget(draggingId.value, targetId)
  draggingId.value = ''
}

function onResize(id: string, span: OverviewSpan) {
  layout.setWidgetSpan(id, span)
}

function onResizeHeight(id: string, height: number | null) {
  layout.setWidgetHeight(id, height)
}
</script>

<template>
  <div class="farm-overview" :class="{ 'is-editing-pad': layout.editing.value }">
    <OverviewLayoutTrigger
      v-model:drawer-open="layout.drawerOpen.value"
      title="农场首页模块"
      :target="pageHeaderActionsTarget ?? null"
      :editing="layout.editing.value"
      :items="layout.drawerItems.value"
      @toggle-visible="layout.setWidgetVisible"
      @resize="onResize"
      @resize-height="onResizeHeight"
      @move="layout.moveItem"
      @start-drag-mode="layout.startDragMode()"
      @stop-drag-mode="layout.editing.value = false"
      @reset="layout.resetLayout()"
    />

    <div v-if="!currentAccount" class="onboarding ov-module">
      <img src="/icon.png" alt="" width="44" height="44" class="onboarding__logo">
      <div class="min-w-0">
        <h2>添加账号以开始管理农场</h2>
        <p>登录后自动同步土地、资产、巡查状态与运行日志。</p>
      </div>
      <BaseButton variant="primary" size="sm" class="onboarding__cta" @click="showAccountModal = true">
        添加账号
      </BaseButton>
    </div>

    <div class="overview-bento" :class="{ 'is-editing': layout.editing.value }">
      <OverviewWidgetFrame
        v-for="item in layout.visibleItems.value"
        :id="item.id"
        :key="item.id"
        :label="layout.labelOf(item.id)"
        :span="item.span"
        :height="item.height"
        :editing="layout.editing.value"
        @hide="layout.setWidgetVisible(item.id, false)"
        @resize="(s) => onResize(item.id, s)"
        @resize-height="(h) => onResizeHeight(item.id, h)"
        @drag-start="(id) => draggingId = id"
        @drag-end="draggingId = ''"
        @drop-on="onDropOn"
      >
        <!-- Row 1: Unified Top Overview Hero -->
        <OverviewHeroCard
          v-if="item.id === 'hero'"
          space="farm"
          section-label="账号与资产"
          :display-name="currentAccount ? displayName : '尚未选择账号'"
          :avatar="accountAvatar"
          :level-text="`Lv.${currentAccount ? status?.status?.level || 0 : '—'}`"
          :level-aria-label="`等级 ${status?.status?.level || 0}`"
          :online="isOnline"
          :status-text="isOnline ? '运行中' : currentAccount ? '离线' : '未添加账号'"
          :platform-label="platformLabel"
          :meta-right="isOnline ? `已运行 ${formatDuration(localUptime)}` : '上线后实时同步'"
          :refreshing="heroRefreshing"
          refresh-title="刷新农场"
          :assets="assets"
          :exp-current="currentAccount ? formatPlainNumber(status?.levelProgress?.current) : '—'"
          :exp-needed="status?.levelProgress?.needed ? formatPlainNumber(status.levelProgress.needed) : '—'"
          :exp-percent="getExpPercent(status?.levelProgress)"
          :exp-rate="currentAccount ? expRate : '—'"
          :forecast="status?.levelForecast"
          :show-forecast="isOnline && !!status?.levelForecast"
          :exp-hint="expHintText"
          @refresh="handleHeroRefresh"
        />

        <!-- Row 2 Left: Farm Lands + Patrol Cadence + Planting Strategy (Zero Fertilizer Duplication) -->
        <section v-else-if="item.id === 'lands'" class="ov-module" aria-label="农田与托管">
          <header class="ov-module__head">
            <div class="ov-module__title-group">
              <h2>农田与托管</h2>
              <span class="ov-module__meta" :class="{ 'is-live': patrolLive }">
                <i class="ov-status-dot" :class="{ 'is-live': patrolLive }" aria-hidden="true" />
                {{ patrolStatusText }}
              </span>
            </div>
            <RouterLink to="/personal" class="ov-module__link">
              前往土地<span class="i-carbon-chevron-right" aria-hidden="true" />
            </RouterLink>
          </header>

          <div class="ov-module__body">
            <RouterLink to="/personal" class="ov-metric-band" aria-label="查看土地详情">
              <div class="ov-metric-cells">
                <div class="ov-metric-cell">
                  <span class="ov-metric-cell__label"><i class="ov-dot ov-dot--ready" />可收获</span>
                  <strong class="ov-metric-cell__val">{{ landSummary ? landSummary.harvestable : 0 }}</strong>
                </div>
                <div class="ov-metric-cell">
                  <span class="ov-metric-cell__label"><i class="ov-dot ov-dot--care" />待护理</span>
                  <strong class="ov-metric-cell__val">{{ landSummary ? landSummary.care : 0 }}</strong>
                </div>
                <div class="ov-metric-cell">
                  <span class="ov-metric-cell__label"><i class="ov-dot ov-dot--grow" />生长中</span>
                  <strong class="ov-metric-cell__val">{{ landSummary ? landSummary.growing : 0 }}</strong>
                </div>
                <div class="ov-metric-cell">
                  <span class="ov-metric-cell__label"><i class="ov-dot ov-dot--idle" />空闲地</span>
                  <strong class="ov-metric-cell__val">{{ landSummary ? landSummary.empty : 0 }}</strong>
                </div>
              </div>
              <div v-if="landBarTotal > 0" class="ov-metric-band__progress-wrap" aria-hidden="true">
                <div class="ov-metric-band__progress">
                  <i v-if="landSummary && landSummary.harvestable > 0" class="is-ready" :style="{ width: landSegWidth(landSummary.harvestable) }" />
                  <i v-if="landSummary && landSummary.care > 0" class="is-care" :style="{ width: landSegWidth(landSummary.care) }" />
                  <i v-if="landSummary && landSummary.growing > 0" class="is-grow" :style="{ width: landSegWidth(landSummary.growing) }" />
                </div>
              </div>
            </RouterLink>

            <div class="ov-dual-band">
              <div class="ov-dual-pane">
                <div class="ov-pane-head">
                  <h3>巡查倒计时</h3>
                  <span class="ov-pane-head__meta">{{ patrolLive ? '自动轮询' : '待启动' }}</span>
                </div>
                <div class="ov-list">
                  <div v-for="row in patrols" :key="row.label" class="ov-row">
                    <span class="ov-row__label">
                      <span class="ov-row__chip">
                        <img :src="row.image" alt="" width="18" height="18" loading="lazy">
                      </span>
                      <span>{{ row.label }}</span>
                    </span>
                    <strong class="ov-row__val">{{ row.value }}</strong>
                  </div>
                </div>
              </div>

              <div class="ov-dual-pane">
                <div class="ov-pane-head">
                  <h3>当前策略</h3>
                  <RouterLink to="/farm/config" class="ov-pane-head__link">
                    调整<span class="i-carbon-chevron-right" aria-hidden="true" />
                  </RouterLink>
                </div>
                <div class="ov-list">
                  <div class="ov-row">
                    <span class="ov-row__label">种植策略</span>
                    <strong class="ov-row__val">{{ strategySummary.planting }}</strong>
                  </div>
                  <div class="ov-row">
                    <span class="ov-row__label">自动施肥</span>
                    <strong class="ov-row__val">{{ strategySummary.fertilizer }}</strong>
                  </div>
                </div>
                <div class="ov-inline-flags">
                  <span class="ov-inline-flag" :class="{ 'is-on': strategySummary.autoPlant }"><i />自动种收</span>
                  <span class="ov-inline-flag" :class="{ 'is-on': strategySummary.autoFriend }"><i />好友巡查</span>
                  <span class="ov-inline-flag" :class="{ 'is-on': strategySummary.autoSell }"><i />自动出售</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Row 2 Right: Today's Operations & 7-Day Trend -->
        <OverviewStatsCard
          v-else-if="item.id === 'operations'"
          space="farm"
          :account-id="currentAccountId"
          :online="isOnline"
          :operations="todayOperations"
          :today-currency-delta="status?.sessionGoldGained || 0"
        />

        <!-- Row 3 Left: Inventory (Shown Once!) + Pet Guard Overview -->
        <section v-else-if="item.id === 'inventory-pet'" class="ov-module" aria-label="库存与宠物">
          <header class="ov-module__head">
            <div class="ov-module__title-group">
              <h2>库存与宠物</h2>
              <span class="ov-module__meta">{{ isOnline ? `守护 ${formatPetDuration(petSnapshot?.remainingDuration)}` : '离线 · 待同步' }}</span>
            </div>
            <RouterLink :to="{ path: '/personal', query: { tab: 'bag' } }" class="ov-module__link">
              查看背包<span class="i-carbon-chevron-right" aria-hidden="true" />
            </RouterLink>
          </header>

          <div class="ov-module__body">
            <div class="ov-dual-band">
              <div class="ov-dual-pane">
                <div class="ov-pane-head">
                  <h3>农场库存</h3>
                  <span class="ov-pane-head__meta">化肥与收藏点</span>
                </div>
                <dl class="ov-list">
                  <div v-for="entry in inventory" :key="entry.label" class="ov-row">
                    <dt class="ov-row__label">
                      <span class="ov-row__chip">
                        <img :src="entry.image" alt="" width="18" height="18" loading="lazy">
                      </span>
                      <span class="truncate">{{ entry.label }}</span>
                    </dt>
                    <dd class="ov-row__val m-0">
                      {{ currentAccount ? entry.value : '—' }}
                    </dd>
                  </div>
                </dl>
              </div>

              <div class="ov-dual-pane">
                <div class="ov-pane-head">
                  <h3>宠物看护</h3>
                  <RouterLink to="/pets" class="ov-pane-head__link">
                    前往宠物<span class="i-carbon-chevron-right" aria-hidden="true" />
                  </RouterLink>
                </div>
                <div class="ov-list">
                  <div class="ov-pet-lead">
                    <img
                      :src="activeDog?.image && !petAvatarFailed ? activeDog.image : PET_DOG_FALLBACK"
                      alt=""
                      width="38"
                      height="38"
                      class="ov-pet-lead__avatar"
                      @error="petAvatarFailed = true"
                    >
                    <div class="ov-pet-lead__main">
                      <div class="ov-row__top">
                        <span class="ov-row__label ov-row__label--strong truncate">{{ activeDog ? activeDog.name : '当前守护犬' }}</span>
                        <strong class="ov-row__val">{{ isOnline ? formatPetDuration(petSnapshot?.remainingDuration) : '待同步' }}</strong>
                      </div>
                      <div class="ov-bar-track" aria-hidden="true">
                        <i :style="{ width: `${isOnline ? protectPercent : 0}%` }" />
                      </div>
                    </div>
                  </div>
                  <div class="ov-row">
                    <span class="ov-row__label">已拥有宠物</span>
                    <strong class="ov-row__val">{{ isOnline ? `${ownedPetCount} 只` : '—' }}</strong>
                  </div>
                  <div class="ov-row">
                    <span class="ov-row__label">待领宠物礼包</span>
                    <strong class="ov-row__status" :class="isOnline && (petSnapshot?.pendingGiftCount ?? 0) > 0 ? 'ov-tone-ok' : 'ov-tone-muted'">
                      {{ isOnline ? ((petSnapshot?.pendingGiftCount ?? 0) > 0 ? `${petSnapshot?.pendingGiftCount} 份可领` : '暂无待领') : '—' }}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Row 3 Right: Daily Gifts & Daily Tasks Combined -->
        <section v-else-if="item.id === 'daily-tasks'" class="ov-module" aria-label="日常与任务">
          <header class="ov-module__head">
            <div class="ov-module__title-group">
              <h2>日常与任务</h2>
              <span class="ov-module__meta">{{ dailyHeaderMeta }}</span>
            </div>
            <RouterLink :to="{ path: '/personal', query: { tab: 'task' } }" class="ov-module__link">
              任务与福利<span class="i-carbon-chevron-right" aria-hidden="true" />
            </RouterLink>
          </header>

          <div class="ov-module__body">
            <div class="ov-dual-band">
              <div class="ov-dual-pane">
                <div class="ov-pane-head">
                  <h3>每日礼包</h3>
                  <span class="ov-pane-head__meta">{{ giftSummary.total ? `${giftSummary.done} / ${giftSummary.total}` : '—' }}</span>
                </div>
                <div v-if="giftSummary.list.length" class="ov-list">
                  <div v-for="gift in giftSummary.list.slice(0, 4)" :key="gift.key" class="ov-row">
                    <span class="ov-row__label truncate">{{ gift.label }}</span>
                    <span class="ov-row__status" :class="gift.doneToday ? 'ov-tone-ok' : gift.result === 'error' ? 'ov-tone-err' : 'ov-tone-muted'">
                      {{ gift.doneToday ? '已完成' : gift.result === 'error' ? '失败' : gift.enabled ? '等待中' : '未开启' }}
                    </span>
                  </div>
                </div>
                <div v-else class="ov-pane-empty">
                  <span class="i-carbon-gift ov-pane-empty__icon" aria-hidden="true" />
                  <strong>{{ isOnline ? '等待礼包同步' : '账号未登录' }}</strong>
                  <span>上线后显示每日礼包领取进度</span>
                </div>
              </div>

              <div class="ov-dual-pane">
                <div class="ov-pane-head">
                  <h3>今日任务</h3>
                  <span class="ov-pane-head__meta">
                    {{ farmTasks.total ? `${farmTasks.claimed}/${farmTasks.total}${farmTasks.claimable ? ` · ${farmTasks.claimable} 待领` : ''}` : '—' }}
                  </span>
                </div>
                <div v-if="farmTasks.list.length" class="ov-list">
                  <div v-for="task in farmTasks.list.slice(0, 4)" :key="task.id" class="ov-row ov-row--stacked">
                    <div class="ov-row__top">
                      <span class="ov-row__label truncate">{{ task.desc || task.name }}</span>
                      <span class="ov-row__status ov-tone-muted">{{ task.progress ?? 0 }}/{{ task.totalProgress ?? task.total ?? 0 }}</span>
                    </div>
                    <div class="ov-bar-track" aria-hidden="true">
                      <i :style="{ width: `${taskPercent(task)}%` }" />
                    </div>
                  </div>
                </div>
                <div v-else class="ov-pane-empty">
                  <span class="i-carbon-task-complete ov-pane-empty__icon" aria-hidden="true" />
                  <strong>{{ isOnline ? '暂无进行中任务' : '账号未登录' }}</strong>
                  <span>上线后同步日常任务进度</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Optional: Farm Career -->
        <OverviewCareerPanel
          v-else-if="item.id === 'career'"
          :career="careerOwner === currentAccountId ? career : null"
          :online="isOnline"
          title="农场生涯"
        />

        <!-- Optional: Multi-Account Health -->
        <section v-else-if="item.id === 'accounts'" class="ov-module" aria-label="多账号健康">
          <header class="ov-module__head">
            <div class="ov-module__title-group">
              <h2>多账号健康</h2>
              <span class="ov-module__meta">共 {{ accounts.length }} 个账号</span>
            </div>
          </header>
          <div class="ov-module__body">
            <div v-if="accounts.length" class="ov-acc-list">
              <div v-for="acc in accounts" :key="acc.id" class="ov-acc-row">
                <span class="ov-status-dot" :class="{ 'is-live': acc.running }" />
                <span class="ov-acc-name" :title="acc.name || acc.nick || acc.id">{{ acc.name || acc.nick || acc.id }}</span>
                <span class="ov-acc-meta">{{ getAccountLoginLabel(acc) }} · {{ accountStateLabel(acc) }}</span>
                <button
                  type="button"
                  class="ov-acc-btn"
                  :class="{ 'is-current': String(acc.id) === String(currentAccountId) }"
                  @click="accountStore.selectAccount(String(acc.id))"
                >
                  {{ String(acc.id) === String(currentAccountId) ? '当前' : '切换' }}
                </button>
              </div>
            </div>
            <div v-else class="ov-list--framed ov-pane-empty">
              <span class="i-carbon-network-3 ov-pane-empty__icon" aria-hidden="true" />
              <strong>暂无账号</strong>
              <span>添加账号后可在此快速切换</span>
            </div>
          </div>
        </section>

        <!-- Row 4: Full-Width Scrollable Logs -->
        <section v-else-if="item.id === 'logs'" class="ov-module ov-module--log" aria-label="运行日志">
          <RunLogPanel default-module="farm" :max-logs="200" />
        </section>
      </OverviewWidgetFrame>
    </div>

    <OverviewEditDock
      v-if="layout.editing.value"
      @open-drawer="layout.editing.value = false; layout.openDrawer()"
      @reset="layout.resetLayout"
      @done="layout.editing.value = false"
    />

    <AccountModal :show="showAccountModal" @close="showAccountModal = false" @saved="handleAccountSaved" />
  </div>
</template>

<style scoped src="@/styles/overview-modules.css"></style>
<style scoped>
.farm-overview {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.farm-overview.is-editing-pad {
  padding-bottom: 96px;
}

.onboarding {
  flex-direction: row;
  align-items: center;
  gap: 14px;
}

.onboarding__logo {
  flex: none;
  border-radius: 12px;
}

.onboarding h2 {
  margin: 0;
  font-size: 16px;
  font-weight: var(--fw-700);
  color: var(--ui-ink);
}

.onboarding p {
  margin: 3px 0 0;
  font-size: 13px;
  color: var(--ui-muted);
}

.onboarding__cta {
  margin-left: auto;
  flex: none;
}

@media (max-width: 639px) {
  .onboarding {
    flex-direction: column;
    align-items: flex-start;
  }
  .onboarding__cta {
    margin-left: 0;
  }
}
</style>
