<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActivityBackBar from '@/components/activity/ActivityBackBar.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { formatClaimToast } from '@/utils/reward-toast'

const props = withDefaults(defineProps<{
  activity: ActivityDirectoryItemDto
  icon?: string
  space?: 'farm' | 'ranch' | 'restaurant'
}>(), {
  icon: '',
  space: 'farm',
})

const emit = defineEmits<{ back: [] }>()

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const restaurantStore = useRestaurantStore()
const toast = useToastStore()

const loading = ref(false)
const error = ref('')
const detail = ref<any>(null)
let loadSeq = 0

const autoClaimRestaurant = ref(true)
const autoLoaded = ref(false)
const autoSaving = ref(false)
let autoLoadSeq = 0

const isRestaurant = computed(() => props.space === 'restaurant')
const isOnline = computed(() => statusStore.currentAccountConnected)
const busy = computed(() => restaurantStore.busy)

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatSec(sec: number | null | undefined) {
  const n = Number(sec || 0)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  return dateTimeFormatter.format(n * 1000)
}

function formatMs(ms: number | null | undefined) {
  const n = Number(ms || 0)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  return dateTimeFormatter.format(n)
}

const backLabel = computed(() => (
  props.space === 'ranch'
    ? '返回牧场活动'
    : props.space === 'restaurant'
      ? '返回餐厅活动'
      : '返回农场活动'
))
const title = computed(() => detail.value?.name || props.activity.name || `活动 ${props.activity.id}`)
const subtitle = computed(() => {
  const parts: string[] = [`编号 ${props.activity.id}`]
  const endSec = Number(detail.value?.endTime || 0)
  if (endSec > 0)
    parts.push(`结束时间 ${formatSec(endSec)}`)
  else if (props.activity.endTime)
    parts.push(`结束时间 ${formatMs(props.activity.endTime)}`)
  return parts.join(' · ')
})

const allGoods = computed(() => {
  const own = Array.isArray(detail.value?.goods) ? detail.value.goods : []
  const childGoods = (Array.isArray(detail.value?.children) ? detail.value.children : [])
    .flatMap((c: any) => Array.isArray(c.goods) ? c.goods : [])
  return [...own, ...childGoods]
})

const allRules = computed(() => {
  const list: Array<{ title: string, paragraphs: string[] }> = []
  if (detail.value?.rules?.paragraphs?.length)
    list.push(detail.value.rules)
  for (const child of (Array.isArray(detail.value?.children) ? detail.value.children : [])) {
    if (child?.rules?.paragraphs?.length)
      list.push({ title: child.rules.title || child.name, paragraphs: child.rules.paragraphs })
  }
  return list
})

const showcaseItems = computed(() => Array.isArray(detail.value?.showcaseItems) ? detail.value.showcaseItems : [])
const ownedShowcaseCount = computed(() => showcaseItems.value.filter((item: any) => item.owned).length)

// Live restaurant activity data matched by activity ID or name
const restaurantEventsPayload = computed(() => restaurantStore.pages.events || null)

function matchesCurrentActivity(entry: any): boolean {
  if (!entry)
    return false
  const targetId = Number(props.activity.id || 0)
  const childIds = new Set<number>(
    [
      targetId,
      Number(detail.value?.id || 0),
      Number(detail.value?.groupId || 0),
      ...(Array.isArray(detail.value?.children) ? detail.value.children.map((c: any) => Number(c?.id || 0)) : []),
    ].filter(n => n > 0),
  )
  if (childIds.has(Number(entry.id || 0)) || childIds.has(Number(entry.groupId || 0)))
    return true
  const targetName = String(props.activity.name || detail.value?.name || '').trim()
  const entryName = String(entry.name || '').trim()
  return Boolean(targetName && entryName && (entryName === targetName || entryName.includes(targetName) || targetName.includes(entryName)))
}

const matchedTaskEvents = computed<any[]>(() => {
  if (!isRestaurant.value)
    return []
  return (restaurantEventsPayload.value?.events || []).filter(matchesCurrentActivity)
})

const matchedGrowthFunds = computed<any[]>(() => {
  if (!isRestaurant.value)
    return []
  const all = Array.isArray(restaurantEventsPayload.value?.growthFunds) ? restaurantEventsPayload.value.growthFunds : []
  const matched = all.filter((g: any) => matchesCurrentActivity(g))
  if (matched.length)
    return matched
  // 若当前详情页名称包含「爆单计划」或「成长基金」，即使后端父子 ID 不同也直接兜底匹配
  const titleText = String(props.activity.name || detail.value?.name || '')
  if (/爆单计划|成长基金|战令/.test(titleText))
    return all
  return []
})

const matchedInviteEvents = computed<any[]>(() => {
  if (!isRestaurant.value)
    return []
  return (restaurantEventsPayload.value?.inviteEvents || []).filter(matchesCurrentActivity)
})

const hasMatchedRestaurantLive = computed(() =>
  matchedTaskEvents.value.length > 0 || matchedGrowthFunds.value.length > 0 || matchedInviteEvents.value.length > 0,
)

const matchedClaimableCount = computed(() => {
  let sum = 0
  for (const ev of matchedTaskEvents.value) {
    sum += (ev.tasks || []).filter((t: any) => Number(t.status) === 2).length
    sum += (ev.tiers || []).filter((t: any) => Number(t.status) === 2).length
  }
  for (const gf of matchedGrowthFunds.value)
    sum += (gf.tiers || []).filter((t: any) => t.claimable).length
  for (const ig of matchedInviteEvents.value)
    sum += (ig.tiers || []).filter((t: any) => t.claimable).length
  return sum
})

const hasAnyContent = computed(() =>
  hasMatchedRestaurantLive.value || showcaseItems.value.length > 0 || allGoods.value.length > 0 || allRules.value.length > 0,
)

async function loadRestaurantAutoSetting(accountId: string) {
  const seq = ++autoLoadSeq
  autoLoaded.value = false
  if (!accountId || !isRestaurant.value)
    return
  try {
    const { data } = await api.get('/api/settings', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (seq !== autoLoadSeq)
      return
    const automation = data?.data?.automation || {}
    autoClaimRestaurant.value = automation.restaurant_event_claim !== false
    autoLoaded.value = true
  }
  catch {
    if (seq === autoLoadSeq)
      autoLoaded.value = false
  }
}

async function toggleAutoClaimRestaurant(nextValue?: boolean) {
  const value = Boolean(nextValue)
  const id = String(accountStore.currentAccountId || '')
  if (!id || autoSaving.value)
    return
  const previous = autoClaimRestaurant.value
  autoClaimRestaurant.value = value
  autoSaving.value = true
  try {
    const { data } = await api.post('/api/settings/save', {
      automation: { restaurant_event_claim: value },
    }, {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    } as any)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '保存失败'))
    toast.success(value ? '已开启自动领取餐厅活动奖励' : '已关闭自动领取餐厅活动奖励')
  }
  catch (cause) {
    autoClaimRestaurant.value = previous
    toast.error(getApiErrorMessage(cause, '保存自动领奖开关失败'))
  }
  finally {
    autoSaving.value = false
  }
}

function formatGrowthCondition(cond: any) {
  const cur = Number(cond?.current || 0)
  const target = Number(cond?.target || 0)
  const type = String(cond?.type || '').trim()
  if (type === 'level' || /level/i.test(type))
    return `餐厅等级 ${cur}/${target}`
  if (type === 'score' || /score|exp/i.test(type))
    return `累计积分 ${cur}/${target}`
  return target > 0 ? `达成进度 ${cur}/${target}` : (cond?.reached ? '已达成' : '进行中')
}

function growthTierStatusLabel(tier: any) {
  if (tier?.claimable)
    return '可领取'
  const hasFree = (tier?.freeRewards || []).length > 0
  const hasPaid = (tier?.rewards || []).length > 0
  if (Number(tier?.state) === 3 || (tier?.freeClaimed && (!hasPaid || tier?.premiumClaimed)))
    return '已领取'
  if (tier?.reached && tier?.freeClaimed && hasPaid && !tier?.groupUnlocked)
    return '免费已领（进阶未解锁）'
  if (tier?.reached)
    return hasFree && !tier?.freeClaimed ? '可领取' : '进阶未解锁'
  return '未达成'
}

function formatRewards(list: any[]) {
  if (!Array.isArray(list) || !list.length)
    return '—'
  return list.map(x => `${x.name || `物品 #${x.id}`} ×${Number(x.count || 0).toLocaleString('zh-CN')}`).join('、')
}

// 开业大吉按天分组折叠：全领完的天默认折叠，未完成的天默认展开，支持手动点击切换
const dayExpandedOverrides = ref<Record<string, boolean>>({})

interface TaskDayGroup {
  day: number
  key: string
  tasks: any[]
  allDone: boolean
  claimableCount: number
}

function taskGroupsByDay(ev: any): TaskDayGroup[] {
  const rows = Array.isArray(ev?.tasks) ? ev.tasks : []
  if (!rows.length || !rows.some((t: any) => Number(t?.unlockDay || 0) > 0))
    return []
  const map = new Map<number, any[]>()
  for (const row of rows) {
    const day = Number(row?.unlockDay || 0)
    const bucket = map.get(day) || []
    bucket.push(row)
    map.set(day, bucket)
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([day, list]) => ({
      day,
      key: `${ev.id}-day-${day}`,
      tasks: list,
      allDone: list.every((t: any) => Number(t?.status) === 3),
      claimableCount: list.filter((t: any) => Number(t?.status) === 2).length,
    }))
}

function isDayExpanded(group: TaskDayGroup): boolean {
  const override = dayExpandedOverrides.value[group.key]
  return override !== undefined ? override : !group.allDone
}

function toggleDayExpanded(group: TaskDayGroup) {
  dayExpandedOverrides.value = {
    ...dayExpandedOverrides.value,
    [group.key]: !isDayExpanded(group),
  }
}

async function claimTaskItem(activityId: number, task: any) {
  const id = String(accountStore.currentAccountId || '')
  const taskId = Number(task?.taskId || 0)
  if (!id || !taskId)
    return
  const res = await restaurantStore.runAction(id, 'claimEventTask', { activityId, taskId }, ['events', 'overview'])
  if (res.ok) {
    const items = Array.isArray(res.data?.rewards) && res.data.rewards.length ? res.data.rewards : (task?.rewards || [])
    toast.success(formatClaimToast(items, { fallback: '领取成功' }))
  }
  else {
    toast.error(res.error || '领取失败')
  }
}

async function claimTierItem(activityId: number, tier: any) {
  const id = String(accountStore.currentAccountId || '')
  const tierId = Number(tier?.tierId || 0)
  if (!id || !tierId)
    return
  const res = await restaurantStore.runAction(id, 'claimEventTier', { activityId, tierId }, ['events', 'overview'])
  if (res.ok) {
    const items = Array.isArray(res.data?.rewards) && res.data.rewards.length ? res.data.rewards : (tier?.rewards || [])
    toast.success(formatClaimToast(items, { fallback: '领取成功' }))
  }
  else {
    toast.error(res.error || '领取失败')
  }
}

async function claimGrowthTier(activityId: number, tier: any) {
  const id = String(accountStore.currentAccountId || '')
  const tierId = Number(tier?.tierId || 0)
  if (!id || !tierId)
    return
  const res = await restaurantStore.runAction(id, 'claimGrowthFundTier', { activityId, tierId }, ['events', 'overview'])
  if (res.ok) {
    const fallbackItems: any[] = []
    if (!tier?.freeClaimed && Array.isArray(tier?.freeRewards))
      fallbackItems.push(...tier.freeRewards)
    if (tier?.groupUnlocked && !tier?.premiumClaimed && Array.isArray(tier?.rewards))
      fallbackItems.push(...tier.rewards)
    const items = Array.isArray(res.data?.rewards) && res.data.rewards.length ? res.data.rewards : fallbackItems
    toast.success(formatClaimToast(items, { fallback: '领取成功' }))
  }
  else {
    toast.error(res.error || '领取失败')
  }
}

async function claimInviteTier(activityId: number, tier: any) {
  const id = String(accountStore.currentAccountId || '')
  const tierId = Number(tier?.tierId || 0)
  if (!id || !tierId)
    return
  const res = await restaurantStore.runAction(id, 'claimInviteTier', { activityId, tierId }, ['events', 'overview'])
  if (res.ok) {
    const items = Array.isArray(res.data?.rewards) && res.data.rewards.length ? res.data.rewards : (tier?.rewards || [])
    toast.success(formatClaimToast(items, { fallback: '领取成功' }))
  }
  else {
    toast.error(res.error || '领取失败')
  }
}

async function claimAllRestaurantEvents() {
  const id = String(accountStore.currentAccountId || '')
  if (!id)
    return
  const res = await restaurantStore.claimEvents(id, ['events', 'overview'])
  if (res.ok) {
    if (res.rewards.length)
      toast.success(formatClaimToast(res.rewards))
    else
      toast.success(res.claimed > 0 ? `已领取 ${res.claimed} 项` : '当前暂无可领奖励')
  }
  else {
    toast.error(res.error || '活动领奖失败')
  }
}

async function load(force = false) {
  const accountId = String(accountStore.currentAccountId || '')
  const groupId = String(props.activity.id || '').trim()
  const seq = ++loadSeq
  error.value = ''
  if (!accountId || !groupId) {
    detail.value = null
    return
  }
  loading.value = true
  try {
    const reqs: Promise<any>[] = [
      api.get('/api/activity-center/group', {
        params: { groupId, scene: props.space === 'restaurant' ? 3 : props.space === 'ranch' ? 2 : 1 },
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any),
    ]
    if (isRestaurant.value) {
      reqs.push(loadRestaurantAutoSetting(accountId))
      if (isOnline.value)
        reqs.push(restaurantStore.loadPage(accountId, 'events', { silent: true, force }))
    }
    const [groupRes] = await Promise.all(reqs)
    if (seq !== loadSeq)
      return
    const data = groupRes?.data
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '读取活动详情失败'))
    detail.value = data.data || null
  }
  catch (cause) {
    if (seq === loadSeq)
      error.value = getApiErrorMessage(cause, '读取活动详情失败')
  }
  finally {
    if (seq === loadSeq)
      loading.value = false
  }
}

watch(() => [accountStore.currentAccountId, props.activity.id, props.space, isOnline.value], () => {
  void load()
}, { immediate: true })
</script>

<template>
  <div class="page-stack space-y-4">
    <ActivityBackBar
      :back-label="backLabel"
      :icon="icon"
      :title="title"
      :subtitle="subtitle"
      show-refresh
      :loading="loading"
      :refresh-disabled="!accountStore.currentAccountId"
      @refresh="load(true)"
      @back="emit('back')"
    />

    <section v-if="isRestaurant" class="feature-surface" aria-label="餐厅活动自动领奖">
      <div class="activity-auto-bar">
        <BaseSwitch
          :model-value="autoClaimRestaurant"
          label="自动领取餐厅活动奖励"
          :disabled="!accountStore.currentAccountId || !autoLoaded || autoSaving"
          @update:model-value="toggleAutoClaimRestaurant"
        />
      </div>
    </section>

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="loading && !detail && !hasMatchedRestaurantLive" role="status" class="feature-muted">
      正在读取活动详情…
    </p>

    <template v-if="isRestaurant && hasMatchedRestaurantLive">
      <section v-for="ev in matchedTaskEvents" :key="`rst-ev-${ev.id}`" class="feature-surface" aria-label="餐厅活动任务与进度">
        <header class="feature-heading">
          <div>
            <h3>活动进度与任务</h3>
            <p class="feature-muted">
              累计进度分 {{ ev.tierPoints || 0 }} · 任务 {{ (ev.tasks || []).length }} 项
            </p>
          </div>
          <BaseButton variant="primary" size="sm" :disabled="busy || matchedClaimableCount === 0" @click="claimAllRestaurantEvents">
            {{ matchedClaimableCount > 0 ? `一键领取 (${matchedClaimableCount})` : '暂无可领' }}
          </BaseButton>
        </header>

        <div v-if="(ev.tiers || []).length" class="rst-detail-grid">
          <article v-for="tier in ev.tiers" :key="tier.tierId" class="rst-detail-card">
            <div class="rst-detail-card__top">
              <strong>累计 {{ tier.threshold }} 分</strong>
              <span class="rst-detail-pill" :class="{ 'is-ready': Number(tier.status) === 2 }">
                {{ Number(tier.status) === 2 ? '可领取' : Number(tier.status) === 3 ? '已领取' : '未达成' }}
              </span>
            </div>
            <p class="feature-muted">
              {{ formatRewards(tier.rewards) }}
            </p>
            <div v-if="Number(tier.status) === 2" class="rst-detail-card__actions">
              <BaseButton variant="primary" size="sm" :disabled="busy" @click="claimTierItem(Number(ev.id), tier)">
                领取
              </BaseButton>
            </div>
          </article>
        </div>

        <template v-if="taskGroupsByDay(ev).length">
          <div class="rst-day-groups">
            <div v-for="grp in taskGroupsByDay(ev)" :key="grp.key" class="rst-day-group">
              <button
                type="button"
                class="rst-day-group__head"
                :aria-expanded="isDayExpanded(grp)"
                @click="toggleDayExpanded(grp)"
              >
                <span class="rst-day-group__title">
                  <span :class="isDayExpanded(grp) ? 'i-carbon-chevron-down' : 'i-carbon-chevron-right'" />
                  <strong>{{ grp.day > 0 ? `第 ${grp.day} 天` : '常规任务' }}</strong>
                  <span class="feature-muted">
                    （{{ grp.tasks.filter(t => Number(t.status) === 3).length }}/{{ grp.tasks.length }} 已领）
                  </span>
                </span>
                <span class="rst-detail-pill" :class="{ 'is-ready': grp.claimableCount > 0 }">
                  {{ grp.claimableCount > 0 ? `${grp.claimableCount} 项可领` : grp.allDone ? '已完成' : '进行中' }}
                </span>
              </button>
              <div v-if="isDayExpanded(grp)" class="rst-detail-grid">
                <article v-for="task in grp.tasks" :key="task.taskId" class="rst-detail-card">
                  <div class="rst-detail-card__top">
                    <strong>{{ task.desc || `任务 #${task.taskId}` }}</strong>
                    <span class="rst-detail-num">{{ task.progress || 0 }} / {{ task.target || 0 }}</span>
                  </div>
                  <div class="rst-detail-bar">
                    <div
                      class="rst-detail-bar__fill"
                      :style="{ width: `${Number(task.target) > 0 ? Math.min(100, (Number(task.progress || 0) / Number(task.target)) * 100) : 0}%` }"
                    />
                  </div>
                  <div class="rst-detail-card__foot">
                    <p class="feature-muted min-w-0 flex-1 truncate">
                      {{ formatRewards(task.rewards) }}
                    </p>
                    <BaseButton v-if="Number(task.status) === 2" variant="primary" size="sm" :disabled="busy" @click="claimTaskItem(Number(ev.id), task)">
                      领取
                    </BaseButton>
                    <span v-else class="rst-detail-pill">
                      {{ Number(task.status) === 3 ? '已领取' : '进行中' }}
                    </span>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </template>
        <div v-else-if="(ev.tasks || []).length" class="rst-detail-grid">
          <article v-for="task in ev.tasks" :key="task.taskId" class="rst-detail-card">
            <div class="rst-detail-card__top">
              <strong>{{ task.desc || `任务 #${task.taskId}` }}</strong>
              <span class="rst-detail-num">{{ task.progress || 0 }} / {{ task.target || 0 }}</span>
            </div>
            <div class="rst-detail-bar">
              <div
                class="rst-detail-bar__fill"
                :style="{ width: `${Number(task.target) > 0 ? Math.min(100, (Number(task.progress || 0) / Number(task.target)) * 100) : 0}%` }"
              />
            </div>
            <div class="rst-detail-card__foot">
              <p class="feature-muted min-w-0 flex-1 truncate">
                {{ formatRewards(task.rewards) }}
              </p>
              <BaseButton v-if="Number(task.status) === 2" variant="primary" size="sm" :disabled="busy" @click="claimTaskItem(Number(ev.id), task)">
                领取
              </BaseButton>
              <span v-else class="rst-detail-pill">
                {{ Number(task.status) === 3 ? '已领取' : '进行中' }}
              </span>
            </div>
          </article>
        </div>
      </section>

      <section v-for="fund in matchedGrowthFunds" :key="`rst-gf-${fund.id}`" class="feature-surface" aria-label="爆单计划档位">
        <header class="feature-heading">
          <div>
            <h3>{{ fund.name || '爆单计划' }}</h3>
            <p class="feature-muted">
              <template v-if="Number(fund.level || 0) > 0">当前 Lv.{{ fund.level }} · </template>
              <template v-if="Number(fund.score || 0) > 0">积分 {{ Number(fund.score).toLocaleString('zh-CN') }} · </template>
              共 {{ (fund.tiers || []).length }} 档 · {{ fund.unlocked ? '已解锁进阶奖励' : '免费档位达成后可直接领取' }}
            </p>
          </div>
          <BaseButton variant="primary" size="sm" :disabled="busy || matchedClaimableCount === 0" @click="claimAllRestaurantEvents">
            {{ matchedClaimableCount > 0 ? `一键领取 (${matchedClaimableCount})` : '暂无可领' }}
          </BaseButton>
        </header>
        <div v-if="(fund.tiers || []).length" class="rst-detail-grid">
          <article v-for="tier in fund.tiers" :key="`${tier.groupId || 0}-${tier.tierId}`" class="rst-detail-card">
            <div class="rst-detail-card__top">
              <strong>档位 {{ tier.tierId }}</strong>
              <span class="rst-detail-pill" :class="{ 'is-ready': tier.claimable }">
                {{ growthTierStatusLabel(tier) }}
              </span>
            </div>
            <p v-for="(cond, cidx) in (tier.conditions || [])" :key="cidx" class="feature-muted">
              条件：{{ formatGrowthCondition(cond) }}
            </p>
            <p v-if="(tier.freeRewards || []).length" class="feature-muted">
              免费{{ tier.freeClaimed ? '（已领）' : '' }}：{{ formatRewards(tier.freeRewards) }}
            </p>
            <p v-if="(tier.rewards || []).length" class="feature-muted">
              进阶{{ tier.premiumClaimed ? '（已领）' : '' }}：{{ formatRewards(tier.rewards) }}
            </p>
            <div v-if="tier.claimable" class="rst-detail-card__actions">
              <BaseButton variant="primary" size="sm" :disabled="busy" @click="claimGrowthTier(Number(fund.id), tier)">
                领取
              </BaseButton>
            </div>
          </article>
        </div>
        <p v-else class="feature-muted">
          当前接口暂未返回爆单计划档位明细，请稍后刷新重试。
        </p>
      </section>

      <section v-for="ig in matchedInviteEvents" :key="`rst-ig-${ig.id}`" class="feature-surface" aria-label="餐厅相聚邀请档位">
        <header class="feature-heading">
          <div>
            <h3>{{ ig.name || '餐厅相聚' }}</h3>
            <p class="feature-muted">
              有效邀请 {{ ig.validInvites || 0 }} 人
            </p>
          </div>
          <BaseButton variant="primary" size="sm" :disabled="busy || matchedClaimableCount === 0" @click="claimAllRestaurantEvents">
            {{ matchedClaimableCount > 0 ? `一键领取 (${matchedClaimableCount})` : '暂无可领' }}
          </BaseButton>
        </header>
        <div class="rst-detail-grid">
          <article v-for="tier in ig.tiers" :key="tier.tierId" class="rst-detail-card">
            <div class="rst-detail-card__top">
              <strong>邀请 {{ tier.requiredInvites }} 人</strong>
              <span class="rst-detail-pill" :class="{ 'is-ready': tier.claimable }">
                {{ tier.claimable ? '可领取' : Number(tier.status) === 2 ? '已领取' : '未达成' }}
              </span>
            </div>
            <p class="feature-muted">
              {{ formatRewards(tier.rewards) }}
            </p>
            <div v-if="tier.claimable" class="rst-detail-card__actions">
              <BaseButton variant="primary" size="sm" :disabled="busy" @click="claimInviteTier(Number(ig.id), tier)">
                领取
              </BaseButton>
            </div>
          </article>
        </div>
      </section>
    </template>

    <section v-if="showcaseItems.length" class="feature-surface" aria-label="本期奖励与持有情况">
      <header class="feature-heading">
        <div>
          <h3>本期奖励与道具</h3>
          <p class="feature-muted">
            已持有 {{ ownedShowcaseCount }} / {{ showcaseItems.length }} 项
          </p>
        </div>
      </header>
      <div class="showcase-grid">
        <div v-for="item in showcaseItems" :key="item.id" class="showcase-card" :class="{ 'is-owned': item.owned }">
          <div class="showcase-card__thumb">
            <img v-if="item.image" :src="item.image" alt="" width="40" height="40" loading="lazy">
            <span v-else class="i-carbon-gift text-xl text-[var(--ui-muted)]" aria-hidden="true" />
          </div>
          <div class="showcase-card__body">
            <div class="showcase-card__name">
              <strong>{{ item.name }}</strong>
              <span class="showcase-card__badge" :class="{ 'is-owned': item.owned }">
                {{ item.count === null ? '未同步' : (item.owned ? `持有 ×${item.count}` : '未持有') }}
              </span>
            </div>
            <p v-if="item.desc" class="showcase-card__desc">
              {{ item.desc }}
            </p>
          </div>
        </div>
      </div>
    </section>

    <section v-if="allGoods.length" class="feature-surface" aria-label="活动兑换清单">
      <header class="feature-heading">
        <div>
          <h3>活动兑换清单</h3>
          <p class="feature-muted">
            共 {{ allGoods.length }} 件活动商品
          </p>
        </div>
      </header>
      <div class="showcase-grid">
        <div v-for="goods in allGoods" :key="goods.goodsId" class="showcase-card" :class="{ 'is-owned': goods.owned }">
          <div class="showcase-card__thumb">
            <img v-if="goods.item?.image" :src="goods.item.image" alt="" width="40" height="40" loading="lazy">
            <span v-else class="i-carbon-shopping-bag text-xl text-[var(--ui-muted)]" aria-hidden="true" />
          </div>
          <div class="showcase-card__body">
            <div class="showcase-card__name">
              <strong>{{ goods.name || goods.item?.name || `商品 ${goods.goodsId}` }}</strong>
              <span v-if="goods.owned" class="showcase-card__badge is-owned">已拥有</span>
            </div>
            <p v-if="goods.cost?.name" class="showcase-card__desc">
              消耗 {{ goods.cost.name }} ×{{ goods.cost.count }}
            </p>
          </div>
        </div>
      </div>
    </section>

    <section v-if="allRules.length" class="feature-surface" aria-label="活动规则">
      <header class="feature-heading">
        <h3>活动说明</h3>
      </header>
      <div class="rules-stack">
        <div v-for="(block, idx) in allRules" :key="idx" class="rules-block">
          <h4 v-if="block.title" class="rules-block__title">
            {{ block.title }}
          </h4>
          <p v-for="(line, li) in block.paragraphs" :key="li" class="rules-block__line">
            {{ line }}
          </p>
        </div>
      </div>
    </section>

    <p v-else-if="!loading && !error && !hasAnyContent" class="feature-muted">
      当前活动暂无可展示内容。
    </p>
  </div>
</template>

<style scoped>
.activity-auto-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 20px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-bg-soft) 60%, var(--ui-surface-solid));
}

.activity-auto-bar :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 12px;
}

.activity-auto-bar :deep(.base-switch__label) {
  text-align: left;
  font-weight: 600;
}

.rst-detail-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.rst-detail-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
  min-width: 0;
}

.rst-detail-card__top,
.rst-detail-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13.5px;
  color: var(--ui-ink);
}

.rst-detail-card__actions {
  display: flex;
  justify-content: flex-end;
}

.rst-detail-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.rst-detail-pill.is-ready {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.rst-detail-num {
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.rst-detail-bar {
  height: 6px;
  width: 100%;
  overflow: hidden;
  border-radius: 999px;
  background: var(--progress-track);
}

.rst-detail-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: var(--progress-fill);
}

.rst-day-groups {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rst-day-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.rst-day-group__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-ink);
  cursor: pointer;
  text-align: left;
}

.rst-day-group__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
}

.showcase-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
  gap: 10px;
}

.showcase-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  min-width: 0;
}

.showcase-card.is-owned {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary-soft) 35%, var(--ui-surface-soft));
}

.showcase-card__thumb {
  width: 44px;
  height: 44px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface);
  overflow: hidden;
}

.showcase-card__thumb img {
  width: 38px;
  height: 38px;
  object-fit: contain;
}

.showcase-card__body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.showcase-card__name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.showcase-card__name strong {
  font-size: 13.5px;
  color: var(--ui-ink);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.showcase-card__badge {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.showcase-card__badge.is-owned {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.showcase-card__desc {
  margin: 0;
  font-size: 12px;
  color: var(--ui-muted);
  line-height: 1.45;
}

.rules-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rules-block__title {
  margin: 0 0 4px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ui-ink);
}

.rules-block__line {
  margin: 0 0 4px;
  font-size: 12.5px;
  color: var(--ui-muted);
  line-height: 1.6;
}

@media (max-width: 1199px) {
  .rst-detail-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .rst-detail-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
