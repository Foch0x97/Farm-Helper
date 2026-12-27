<script setup lang="ts">
import type { Ref } from 'vue'
import type { OverviewSpan } from '@/composables/useOverviewLayout'
import { useDebounceFn, useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import OverviewCareerPanel from '@/components/OverviewCareerPanel.vue'
import OverviewEditDock from '@/components/OverviewEditDock.vue'
import OverviewHeroCard from '@/components/OverviewHeroCard.vue'
import OverviewLayoutTrigger from '@/components/OverviewLayoutTrigger.vue'
import OverviewStatsCard from '@/components/OverviewStatsCard.vue'
import OverviewWidgetFrame from '@/components/OverviewWidgetFrame.vue'
import { BUCKETS, formatCount, formatDuration, formatHours, sortFacilities, useRanchClock, useRanchLoader, useRanchUnmountReset } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import RunLogPanel from '@/components/RunLogPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { RANCH_WIDGET_DEFS } from '@/composables/overview-widget-defs'
import { useOverviewLayout } from '@/composables/useOverviewLayout'
import { getAccountLoginLabel, useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'
import { useStatusStore } from '@/stores/status'

const IMG_BASE = '/game-config/seed_images_named/seed_images'

const layout = useOverviewLayout('ranch', RANCH_WIDGET_DEFS)
const draggingId = ref('')
const pageHeaderActionsTarget = inject<Ref<HTMLElement | null>>('page-header-actions-target')

const appStore = useAppStore()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const { currentAccountId, currentAccount, accounts } = storeToRefs(accountStore)
const { status, dailyGifts, currentAccountConnected: isOnline } = storeToRefs(statusStore)
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('overview')
const { remainingSeconds } = useRanchClock()
useRanchUnmountReset()

const facilities = computed<any[]>(() => sortFacilities(state.value?.facilities || []))
const pens = computed(() => facilities.value.filter(f => f.ranch))
const animals = computed(() => pens.value.flatMap(f => (f.ranch.animals || []).map((animal: any) => ({ animal, pen: f.name }))))
const blocked = computed(() => animals.value.filter(({ animal }) => animal.grassBlocked).length)
const readyAnimals = computed(() => animals.value.filter(({ animal }) => animal.canHarvest || animal.state === 'harvestable' || animal.mature).length)
const ranchGifts = computed(() => Array.isArray(dailyGifts.value?.ranch?.gifts) ? dailyGifts.value.ranch.gifts : [])
const ranchGiftDone = computed(() => ranchGifts.value.filter((g: any) => g.doneToday).length)
const ranchTasks = computed<any[]>(() => Array.isArray(state.value?.tasks) ? state.value.tasks : [])
const ranchTasksDone = computed(() => ranchTasks.value.filter((t: any) => t.isClaimed || t.claimed || (Number(t.totalProgress || 0) > 0 && Number(t.progress || 0) >= Number(t.totalProgress))).length)

const dailyHeaderMeta = computed(() => {
  if (!isOnline.value)
    return '离线 · 待同步'
  const parts: string[] = []
  if (ranchGifts.value.length)
    parts.push(`福利 ${ranchGiftDone.value}/${ranchGifts.value.length}`)
  if (ranchTasks.value.length)
    parts.push(`任务 ${ranchTasksDone.value}/${ranchTasks.value.length}`)
  return parts.length ? parts.join(' · ') : '同步中'
})

watch([currentAccountId, isOnline], ([id, online]) => {
  if (id && online)
    void statusStore.fetchDailyGifts(id)
}, { immediate: true })

const displayName = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? status.value?.status?.name : ''
  const name = live || account?.nick || account?.name || '我的牧场'
  return account?.name && account.name !== name ? `${name} (${account.name})` : name
})
const avatar = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? String(status.value?.status?.avatarUrl || '').trim() : ''
  return live || String(account?.avatar || '').trim()
})
const platformLabel = computed(() => getAccountLoginLabel(currentAccount.value))
const clock = useNow({ interval: 1000 })
const statusReceivedAt = ref(Date.now())
const liveStatus = computed(() => String(status.value?.accountId || '') === String(currentAccountId.value || '') ? status.value : null)
watch(liveStatus, () => {
  statusReceivedAt.value = Date.now()
}, { immediate: true })
const statusAge = computed(() => Math.max(0, Math.floor((clock.value.getTime() - statusReceivedAt.value) / 1000)))
const uptime = computed(() => liveStatus.value ? (Number(liveStatus.value.uptime) || 0) + statusAge.value : 0)
const expRate = computed(() => {
  const rate = state.value?.experience?.expPerHour
  return typeof rate === 'number' && Number.isFinite(rate) ? `${formatCount(Math.floor(rate))}/时` : '0/时'
})

const expPercent = computed(() => {
  const needed = Number(state.value?.neededExp) || 0
  if (!state.value)
    return 0
  return needed > 0 ? Math.min(100, Math.max(0, Number(state.value.currentExp) / needed * 100)) : 100
})
const expHint = computed(() => {
  if (!isOnline.value || !state.value)
    return '上线后实时预测升级时间'
  if (!state.value?.neededExp)
    return '牧场已满级'
  const remain = Number(state.value.neededExp) - Number(state.value.currentExp)
  return `距 Lv.${Number(state.value.level) + 1} 还差 ${formatCount(Math.max(0, remain))} 经验`
})

const currency = (id: number) => state.value?.currencies?.find((c: any) => Number(c.id) === id)
const RANCH_ASSET_DEFAULTS = [
  { id: 1007, name: '金券' },
  { id: 1002, name: '点券' },
  { id: 1005, name: '金豆豆' },
  { id: 1008, name: '松果' },
] as const
const assetTiles = computed(() => RANCH_ASSET_DEFAULTS.map((def) => {
  const item = currency(def.id)
  const count = item ? formatCount(item.count) : '0'
  return {
    key: String(def.id),
    label: item?.name || def.name,
    image: `${IMG_BASE}/${def.id}.png`,
    value: currentAccountId.value ? count : '—',
    title: count,
  }
}))

const inventoryItems = computed(() => {
  const buckets = BUCKETS.map(bucket => ({
    label: bucket.name,
    image: `${IMG_BASE}/${bucket.id}.png`,
    value: formatHours(state.value?.buckets?.find((b: any) => Number(b.id) === bucket.id)?.seconds ?? 0),
  }))
  const dung = currency(7002)
  return [
    { label: '牧草', image: `${IMG_BASE}/7001.png`, value: formatCount(state.value?.grass ?? 0) },
    { label: dung?.name || '粑粑', image: `${IMG_BASE}/7002.png`, value: formatCount(dung?.count ?? 0) },
    ...buckets,
  ]
})

function countdown(remain: number | null | undefined, quiet: boolean | undefined) {
  if (!isOnline.value)
    return '离线'
  if (Number(liveStatus.value?.automationPausedUntil || 0) > Date.now())
    return '已暂停'
  if (quiet)
    return '静默中'
  if (remain === null)
    return '暂无待巡查'
  if (remain === undefined)
    return '--:--:--'
  const seconds = Math.max(0, remain - statusAge.value)
  return seconds ? formatUptime(seconds) : '巡查中…'
}
function formatUptime(seconds: number) {
  const part = (value: number) => String(Math.floor(value)).padStart(2, '0')
  return `${part(seconds / 3600)}:${part(seconds / 60 % 60)}:${part(seconds % 60)}`
}

const patrolLive = computed(() => isOnline.value && !(Number(liveStatus.value?.automationPausedUntil || 0) > Date.now()))
const patrolStatusText = computed(() => {
  const next = liveStatus.value?.ranchNextChecks
  if (!isOnline.value)
    return '离线'
  if (Number(liveStatus.value?.automationPausedUntil || 0) > Date.now())
    return '已暂停'
  if (next?.ownQuiet && next?.friendQuiet)
    return '安静时段'
  return '托管运行中'
})

const patrols = computed(() => {
  const next = liveStatus.value?.ranchNextChecks
  return [
    { label: '自家巡查', image: '/nav-icons/ranch-pasture.svg', value: countdown(next?.ownRemainSec, next?.ownQuiet) },
    { label: '好友巡查', image: '/activity-assets/friend-recall/icon.png', value: countdown(next?.friendRemainSec, next?.friendQuiet) },
  ]
})

const refreshAfterOperation = useDebounceFn((accountId: string) => {
  if (accountId === currentAccountId.value && isOnline.value && !loading.value)
    void refresh()
}, 750)
watch(
  () => [liveStatus.value?.ranchOperations?.harvest, liveStatus.value?.ranchOperations?.produce] as const,
  ([harvest, produce], [previousHarvest, previousProduce]) => {
    if (state.value?.unlocked && currentAccountId.value && (harvest !== previousHarvest || produce !== previousProduce))
      void refreshAfterOperation(currentAccountId.value)
  },
)

const todayOperations = computed(() => {
  const operations = liveStatus.value?.ranchOperations
  return [
    { key: 'harvest', label: '收获', image: '/nav-icons/op-egg.svg', count: Number(operations?.harvest ?? 0) || 0 },
    { key: 'produce', label: '生产', image: '/nav-icons/op-produce.svg', count: Number(operations?.produce ?? 0) || 0 },
    { key: 'helpFarming', label: '帮忙', image: '/activity-assets/friend-recall/icon.png', count: Number(operations?.helpFarming ?? 0) || 0 },
    { key: 'steal', label: '偷取', image: '/nav-icons/op-steal.svg', count: Number(operations?.steal ?? 0) || 0 },
  ]
})

function facilityMeter(f: any) {
  if (f.state === 2)
    return { text: '待建造', percent: 0 }
  if (f.upgradeState)
    return { text: `升级中 · ${formatDuration(remainingSeconds(f.upgradeEndTime))}`, percent: 0 }
  if (f.ranch)
    return { text: `${f.ranch.count} / ${f.ranch.capacity}`, percent: f.ranch.capacity ? f.ranch.count / f.ranch.capacity * 100 : 0 }
  if (f.feed)
    return { text: `牧草 ${f.feed.count} / ${f.capacity}`, percent: f.capacity ? f.feed.count / f.capacity * 100 : 0 }
  return { text: `容量 ${f.capacity}`, percent: 0 }
}

function taskPercent(task: any) {
  const total = Number(task.totalProgress ?? task.total ?? 0)
  if (total <= 0)
    return 0
  return Math.min(100, Math.max(0, (Number(task.progress || 0) / total) * 100))
}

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

onMounted(() => {
  appStore.overviewLayoutHost = {
    title: '牧场首页模块',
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
})

onBeforeUnmount(() => {
  appStore.overviewLayoutHost = null
})
</script>

<template>
  <div class="ranch-overview" :class="{ 'is-editing-pad': layout.editing.value }">
    <OverviewLayoutTrigger
      v-model:drawer-open="layout.drawerOpen.value"
      title="牧场首页模块"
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

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />
    <RanchGate v-else-if="isOnline && (!state || !state.unlocked)" @retry="refresh" />
    <template v-else>
      <div v-if="blocked" class="ranch-alert" role="status">
        <span class="i-carbon-warning-alt" aria-hidden="true" />
        <span>牧草不足，{{ blocked }} 只动物已暂停成长。</span>
        <BaseButton variant="text" size="sm" to="/ranch/personal?tab=facilities">
          去补充牧草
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
            space="ranch"
            section-label="牧场账号与资产"
            :display-name="displayName"
            :avatar="avatar"
            :level-text="`Lv.${state?.level ?? 0}`"
            :level-aria-label="`牧场等级 ${state?.level ?? 0}`"
            :online="isOnline"
            :status-text="isOnline ? '运行中' : '离线'"
            :platform-label="platformLabel"
            :meta-right="isOnline && liveStatus ? `已运行 ${formatUptime(uptime)}` : '上线后实时同步'"
            :refreshing="loading"
            refresh-title="刷新牧场"
            :assets="assetTiles"
            :exp-current="state ? formatCount(state.currentExp) : '0'"
            :exp-needed="state?.neededExp ? formatCount(state.neededExp) : '—'"
            :exp-percent="expPercent"
            :exp-rate="expRate"
            :forecast="state?.experience?.forecast"
            :show-forecast="isOnline && !!state?.experience?.forecast"
            :exp-hint="expHint"
            @refresh="refresh"
          />

          <!-- Row 2 Left: Pasture Animals + Patrol Countdowns -->
          <section v-else-if="item.id === 'pasture'" class="ov-module" aria-label="牧场与巡查">
            <header class="ov-module__head">
              <div class="ov-module__title-group">
                <h2>牧场与巡查</h2>
                <span class="ov-module__meta" :class="{ 'is-live': patrolLive }">
                  <i class="ov-status-dot" :class="{ 'is-live': patrolLive }" aria-hidden="true" />
                  {{ patrolStatusText }}
                </span>
              </div>
              <RouterLink :to="{ path: '/ranch/personal' }" class="ov-module__link">
                前往牧场<span class="i-carbon-chevron-right" aria-hidden="true" />
              </RouterLink>
            </header>

            <div class="ov-module__body">
              <RouterLink :to="{ path: '/ranch/personal' }" class="ov-metric-band" aria-label="查看动物详情">
                <div class="ov-metric-cells">
                  <div class="ov-metric-cell">
                    <span class="ov-metric-cell__label">在栏总数</span>
                    <strong class="ov-metric-cell__val">{{ animals.length }}</strong>
                  </div>
                  <div class="ov-metric-cell">
                    <span class="ov-metric-cell__label">待收获</span>
                    <strong class="ov-metric-cell__val ov-tone-ok">{{ readyAnimals }}</strong>
                  </div>
                  <div class="ov-metric-cell">
                    <span class="ov-metric-cell__label">牧草缺口</span>
                    <strong class="ov-metric-cell__val" :class="blocked > 0 ? 'ov-tone-warn' : 'ov-tone-muted'">{{ blocked }}</strong>
                  </div>
                  <div class="ov-metric-cell">
                    <span class="ov-metric-cell__label">启用圈舍</span>
                    <strong class="ov-metric-cell__val">{{ pens.length }}</strong>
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
                    <h3>牧场托管</h3>
                    <RouterLink to="/ranch/config" class="ov-pane-head__link">
                      调整<span class="i-carbon-chevron-right" aria-hidden="true" />
                    </RouterLink>
                  </div>
                  <div class="ov-list">
                    <div class="ov-row">
                      <span class="ov-row__label">巡查状态</span>
                      <strong class="ov-row__status" :class="patrolLive ? 'ov-tone-ok' : 'ov-tone-muted'">{{ patrolStatusText }}</strong>
                    </div>
                    <div class="ov-row">
                      <span class="ov-row__label">成长监测</span>
                      <strong class="ov-row__status" :class="blocked > 0 ? 'ov-tone-warn' : 'ov-tone-ok'">
                        {{ !isOnline ? '上线后监测' : blocked > 0 ? `${blocked} 只缺牧草` : '牧草充足' }}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- Row 2 Right: Today's Operations & 7-Day Trend -->
          <OverviewStatsCard
            v-else-if="item.id === 'operations'"
            space="ranch"
            :account-id="currentAccountId"
            :online="isOnline"
            :operations="todayOperations"
          />

          <!-- Row 3 Left: Ranch Inventory + Facilities Combined -->
          <section v-else-if="item.id === 'facilities-inventory'" class="ov-module" aria-label="设施与库存">
            <header class="ov-module__head">
              <div class="ov-module__title-group">
                <h2>设施与库存</h2>
                <span class="ov-module__meta">{{ facilities.length ? `${facilities.length} 处设施` : '离线 · 待同步' }}</span>
              </div>
              <RouterLink :to="{ path: '/ranch/personal', query: { tab: 'facilities' } }" class="ov-module__link">
                管理设施<span class="i-carbon-chevron-right" aria-hidden="true" />
              </RouterLink>
            </header>

            <div class="ov-module__body">
              <div class="ov-dual-band">
                <div class="ov-dual-pane">
                  <div class="ov-pane-head">
                    <h3>牧场库存</h3>
                    <RouterLink :to="{ path: '/ranch/personal', query: { tab: 'bag' } }" class="ov-pane-head__link">
                      仓库<span class="i-carbon-chevron-right" aria-hidden="true" />
                    </RouterLink>
                  </div>
                  <dl class="ov-list">
                    <div v-for="entry in inventoryItems" :key="entry.label" class="ov-row">
                      <dt class="ov-row__label">
                        <span class="ov-row__chip">
                          <img :src="entry.image" alt="" width="18" height="18" loading="lazy">
                        </span>
                        <span class="truncate">{{ entry.label }}</span>
                      </dt>
                      <dd class="ov-row__val m-0">
                        {{ currentAccountId ? entry.value : '—' }}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div class="ov-dual-pane">
                  <div class="ov-pane-head">
                    <h3>棚舍与食槽</h3>
                    <span class="ov-pane-head__meta">{{ facilities.length ? `已同步 ${facilities.length} 项` : '—' }}</span>
                  </div>
                  <div v-if="facilities.length" class="ov-list">
                    <div v-for="f in facilities.slice(0, 4)" :key="f.id" class="ov-row ov-row--stacked">
                      <div class="ov-row__top">
                        <span class="ov-row__label ov-row__label--strong truncate">
                          {{ f.name }} <small class="ov-tone-muted font-normal">Lv.{{ f.level }}</small>
                        </span>
                        <span class="ov-row__status ov-tone-muted">{{ facilityMeter(f).text }}</span>
                      </div>
                      <div class="ov-bar-track" aria-hidden="true">
                        <i :style="{ width: `${Math.min(100, facilityMeter(f).percent)}%` }" />
                      </div>
                    </div>
                  </div>
                  <div v-else class="ov-pane-empty">
                    <span class="i-carbon-home ov-pane-empty__icon" aria-hidden="true" />
                    <strong>{{ isOnline ? '暂无设施数据' : '账号未登录' }}</strong>
                    <span>上线同步后展示棚舍容量与进度</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- Row 3 Right: Ranch Benefits & Tasks Combined -->
          <section v-else-if="item.id === 'daily-tasks'" class="ov-module" aria-label="任务与福利">
            <header class="ov-module__head">
              <div class="ov-module__title-group">
                <h2>任务与福利</h2>
                <span class="ov-module__meta">{{ dailyHeaderMeta }}</span>
              </div>
              <RouterLink :to="{ path: '/ranch/personal', query: { tab: 'tasks' } }" class="ov-module__link">
                查看详情<span class="i-carbon-chevron-right" aria-hidden="true" />
              </RouterLink>
            </header>

            <div class="ov-module__body">
              <div class="ov-dual-band">
                <div class="ov-dual-pane">
                  <div class="ov-pane-head">
                    <h3>牧场福利</h3>
                    <span class="ov-pane-head__meta">{{ ranchGifts.length ? `${ranchGiftDone}/${ranchGifts.length}` : '—' }}</span>
                  </div>
                  <div v-if="ranchGifts.length" class="ov-list">
                    <div v-for="gift in ranchGifts.slice(0, 4)" :key="gift.key" class="ov-row">
                      <span class="ov-row__label truncate">{{ gift.label || gift.key }}</span>
                      <span class="ov-row__status" :class="gift.doneToday ? 'ov-tone-ok' : gift.result === 'error' ? 'ov-tone-err' : 'ov-tone-muted'">
                        {{ gift.doneToday ? '已完成' : gift.result === 'error' ? '失败' : gift.result === 'ad_required' ? '待看广告' : '等待中' }}
                      </span>
                    </div>
                  </div>
                  <div v-else class="ov-pane-empty">
                    <span class="i-carbon-gift ov-pane-empty__icon" aria-hidden="true" />
                    <strong>{{ isOnline ? '等待福利同步' : '账号未登录' }}</strong>
                    <span>上线后显示牧场日常福利进度</span>
                  </div>
                </div>

                <div class="ov-dual-pane">
                  <div class="ov-pane-head">
                    <h3>牧场任务</h3>
                    <span class="ov-pane-head__meta">{{ ranchTasks.length ? `${ranchTasksDone}/${ranchTasks.length}` : '—' }}</span>
                  </div>
                  <div v-if="ranchTasks.length" class="ov-list">
                    <div v-for="task in ranchTasks.slice(0, 4)" :key="task.id" class="ov-row ov-row--stacked">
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
                    <span>上线后同步牧场日常任务进度</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- Optional: Ranch Career -->
          <OverviewCareerPanel
            v-else-if="item.id === 'career'"
            :key="currentAccountId"
            :career="state?.career"
            :online="isOnline"
            title="牧场生涯"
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
                  <span class="ov-acc-meta">{{ getAccountLoginLabel(acc) }} · {{ acc.running ? '运行中' : '已停止' }}</span>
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
            <RunLogPanel default-module="ranch" :max-logs="200" />
          </section>
        </OverviewWidgetFrame>
      </div>

      <OverviewEditDock
        v-if="layout.editing.value"
        @open-drawer="layout.editing.value = false; layout.openDrawer()"
        @reset="layout.resetLayout"
        @done="layout.editing.value = false"
      />
    </template>
  </div>
</template>

<style scoped src="@/styles/overview-modules.css"></style>
<style scoped>
.ranch-overview {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.ranch-overview.is-editing-pad {
  padding-bottom: 96px;
}

.ranch-alert {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 12px 16px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 34%, transparent);
  border-radius: 14px;
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  backdrop-filter: var(--glass-filter);
  font-size: 13px;
}

.ranch-alert > :last-child {
  margin-left: auto;
}
</style>
