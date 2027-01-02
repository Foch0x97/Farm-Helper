<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import RestaurantGate from '@/components/restaurant/RestaurantGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { describeCandidateStatus, sortStaffCandidates, summarizeStaffMarket, toTimestampMs } from '@/utils/restaurant-staff'
import { formatClaimToast } from '@/utils/reward-toast'

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const restaurantStore = useRestaurantStore()
const settingStore = useSettingStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected: isOnline } = storeToRefs(statusStore)

type TabKey = 'staffs' | 'market' | 'jobs'
const activeTab = computed<TabKey>({
  get() {
    const q = String(route.query.tab || '')
    return q === 'market' || q === 'jobs' ? q : 'staffs'
  },
  set(tab) {
    if (tab !== activeTab.value)
      void router.replace({ query: { ...route.query, tab } })
  },
})

const data = computed(() => restaurantStore.pages.staff || null)
const loading = computed(() => Boolean(restaurantStore.loadingPages.staff))
const busy = computed(() => restaurantStore.busy)

async function refresh(silent = false, force = false) {
  const id = String(currentAccountId.value || '')
  if (!id || !isOnline.value)
    return
  await restaurantStore.loadPage(id, 'staff', { silent, force })
}

watch([currentAccountId, isOnline], ([id, online]) => {
  if (id && online) {
    void refresh(false, false)
    if (settingStore.loadedAccountId !== String(id))
      void settingStore.fetchSettings(String(id))
  }
}, { immediate: true })

const employerState = computed(() => data.value?.overview?.employer_state || {})
const employeeState = computed(() => data.value?.overview?.employee_state || {})
const staffLocked = computed(() => Boolean(data.value?.staffLocked))
const staffLockedReason = computed(() => String(data.value?.staffLockedReason || '员工功能尚未解锁，达到对应餐厅等级后自动开启'))
const autoHireEnabled = computed(() => settingStore.settings?.automation?.restaurant_auto_hire === true)
const staffs = computed<any[]>(() => employerState.value.staffs || [])
const quotas = computed<any[]>(() => employerState.value.quotas || [])
const maxStaffs = computed(() => Number(employerState.value.max_staffs || 0))
const candidates = computed<any[]>(() => data.value?.candidates || [])
const candidatesError = computed(() => String(data.value?.candidatesError || ''))
const todayBuffs = computed<any[]>(() => employeeState.value.today_buffs || [])
const pendingRewards = computed<any[]>(() => data.value?.records?.pending_rewards || [])
const activeJobs = computed<any[]>(() => employeeState.value.active || [])
const historyJobs = computed<any[]>(() => employeeState.value.history || [])
const tiers = computed<any[]>(() => data.value?.tiers || [])

const JOB_LABELS: Record<number, string> = { 1: '厨师', 2: '服务员', 3: '保安' }
const JOB_OPTIONS = [
  { label: '厨师', value: 1 },
  { label: '服务员', value: 2 },
  { label: '保安', value: 3 },
]

const jobChoices = reactive<Record<string, number>>({})
const tierChoices = reactive<Record<string, number>>({})
const dismissTarget = ref<any>(null)
const dismissPreviewText = ref('')
const resignTarget = ref<any>(null)
const trustReceiptByJob = reactive<Record<number, any>>({})
const staffNowMs = ref(Date.now())
useIntervalFn(() => {
  staffNowMs.value = Date.now()
}, 1000)

const sortedCandidates = computed(() => sortStaffCandidates(candidates.value, staffNowMs.value))
const marketSummary = computed(() => summarizeStaffMarket(candidates.value, staffNowMs.value))
const isStaffFull = computed(() => maxStaffs.value > 0 && staffs.value.length >= maxStaffs.value)

function candidateStatus(candidate: any) {
  return describeCandidateStatus(candidate, staffNowMs.value)
}

function goAutomationSettings() {
  void router.push({ name: 'restaurant-Configuration' })
}

function formatShiftCountdown(endAt: unknown): string {
  const endMs = toTimestampMs(endAt)
  if (!endMs)
    return ''
  const remainSec = Math.max(0, Math.floor((endMs - staffNowMs.value) / 1000))
  if (remainSec <= 0)
    return '已到期'
  const h = Math.floor(remainSec / 3600)
  const m = Math.floor((remainSec % 3600) / 60)
  const s = remainSec % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `剩余 ${h}:${mm}:${ss}` : `剩余 ${mm}:${ss}`
}

function formatBuffBadges(buffs: any[]): Array<{ text: string, grade: number }> {
  return (Array.isArray(buffs) ? buffs : [])
    .filter(b => b && (b.name || Number(b.type || 0) > 0))
    .map((b) => {
      const grade = Math.max(1, Number(b.grade || 1))
      const name = String(b.name || `特长 #${b.type || b.cfg_id || 0}`)
      return { text: `${name} · ${grade}级`, grade }
    })
}

async function openDismissModal(staff: any) {
  dismissTarget.value = staff
  dismissPreviewText.value = ''
  const id = String(currentAccountId.value || '')
  if (!id || !staff?.employment_id)
    return
  const res = await restaurantStore.runAction(id, 'previewDismissStaff', { employmentId: Number(staff.employment_id) })
  if (res.ok && dismissTarget.value?.employment_id === staff.employment_id) {
    const penaltyCount = Number(res.data?.penalty?.count || 0)
    const refundCount = Number(res.data?.refund?.count || 0)
    const hints: string[] = []
    if (penaltyCount > 0)
      hints.push(`违约金 ${penaltyCount.toLocaleString('zh-CN')} 美食金币`)
    if (refundCount > 0)
      hints.push(`退还 ${refundCount.toLocaleString('zh-CN')} 美食金币`)
    dismissPreviewText.value = hints.length ? `（${hints.join('，')}）` : ''
  }
}

// 切换账号或切换页签时清理发起回执，避免展示上一个账号或雇佣记录的过期互动状态
watch([currentAccountId, activeTab], () => {
  for (const key of Object.keys(trustReceiptByJob))
    delete trustReceiptByJob[Number(key)]
})

function latestTrustCheck(job: any) {
  const checks = Array.isArray(job?.trust_checks) ? job.trust_checks : []
  return checks[checks.length - 1] || trustReceiptByJob[Number(job?.employment_id || 0)] || null
}

function trustCheckStatusText(job: any) {
  const check = latestTrustCheck(job)
  if (!check)
    return ''
  const nowSec = Math.floor(Date.now() / 1000)
  if (check.has_unread_result)
    return '互动有新结果待确认'
  if (Number(check.receiver_option || 0) > 0)
    return '对方已回应'
  if (Number(check.deadline_at || 0) > 0 && Number(check.deadline_at) <= nowSec)
    return '互动已到截止时间'
  if (canRespondTrustCheck(job))
    return '待你回应互动'
  if (Number(check.sender_option || 0) > 0 && Number(check.receiver_option || 0) === 0)
    return Number(check.next_action || 0) > 0 ? '已发起互动，等待对方回应' : '互动进行中'
  return ''
}

function canRespondTrustCheck(job: any) {
  const check = latestTrustCheck(job)
  if (!check || !check.check_id)
    return false
  // 仅当由对方发起（sender_option > 0）、尚未回应且未超时且服务端标记需当前方响应时才允许提交回应，避免发起方重复提交
  const nowSec = Math.floor(Date.now() / 1000)
  if (Number(check.receiver_option || 0) > 0)
    return false
  if (Number(check.deadline_at || 0) > 0 && Number(check.deadline_at) <= nowSec)
    return false
  return Number(check.sender_option || 0) > 0 && Number(check.next_action || 0) === 2
}

async function markTrustCheckViewed(job: any) {
  const id = String(currentAccountId.value || '')
  const check = latestTrustCheck(job)
  if (!id || !job?.employment_id || !check?.check_id)
    return
  const res = await restaurantStore.runAction(id, 'trustCheckMarkViewed', {
    employmentId: Number(job.employment_id),
    checkId: Number(check.check_id),
  }, ['staff'])
  if (res.ok)
    toast.success('已确认兼职互动结果')
  else
    toast.error(res.error || '确认互动结果失败')
}

function jobName(job: unknown) {
  return JOB_LABELS[Number(job)] || '员工'
}

function sourceName(source: unknown) {
  return Number(source) === 2 ? '好友' : '餐厅 NPC'
}

function empStatusLabel(status: unknown) {
  const s = Number(status)
  if (s === 1)
    return '工作中'
  if (s === 2)
    return '待领工资'
  if (s === 3)
    return '已领取'
  return '已结束'
}

function candidateKey(c: any) {
  return `${c.target?.source || 1}:${c.target?.gid || c.cfg_id || 0}`
}

function getJobChoice(c: any) {
  const k = candidateKey(c)
  return jobChoices[k] || Number(c.working_job) || 1
}

function getTierChoice(c: any) {
  const k = candidateKey(c)
  return tierChoices[k] || Number(c.hire_costs?.[0]?.tier_id || tiers.value[0]?.id || 1)
}

function tierOptionLabel(hc: any) {
  const base = tierName(Number(hc?.tier_id || 0))
  const wage = Number(hc?.wage || 0)
  return wage > 0 ? `${base} · ${wage.toLocaleString('zh-CN')} 金币` : `${base} · 免费`
}

function tierName(tierId: number) {
  const found = tiers.value.find(t => Number(t.id) === Number(tierId))
  if (!found)
    return `档位 #${tierId}`
  const hours = Math.round(Number(found.hire_sec || 0) / 3600)
  return found.name || (hours ? `${hours} 小时` : `档位 #${tierId}`)
}

async function changeJob(staff: any, job: number) {
  const id = String(currentAccountId.value || '')
  if (!id || !staff.employment_id)
    return
  const res = await restaurantStore.runAction(id, 'changeStaffJob', { employmentId: Number(staff.employment_id), job }, ['staff', 'overview'])
  if (res.ok)
    toast.success(`已调整为 ${jobName(job)}`)
  else
    toast.error(res.error || '换岗失败')
}

async function confirmDismiss() {
  const id = String(currentAccountId.value || '')
  const target = dismissTarget.value
  if (!id || !target)
    return
  const res = await restaurantStore.runAction(id, 'dismissStaff', { employmentId: Number(target.employment_id) }, ['staff', 'overview'])
  if (res.ok) {
    toast.success('已解雇该员工')
    dismissTarget.value = null
  }
  else {
    toast.error(res.error || '解雇失败')
  }
}

async function hireCandidate(c: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'hireStaff', {
    source: Number(c.target?.source) || 1,
    targetId: Number(c.target?.gid),
    tierId: getTierChoice(c),
    job: getJobChoice(c),
    cfgId: Number(c.cfg_id),
  }, ['staff', 'overview'])
  if (res.ok)
    toast.success(`已雇佣 ${c.target?.name || '员工'}`)
  else
    toast.error(res.error || '雇佣失败')
}

async function claimWage(employmentIds: number[]) {
  const id = String(currentAccountId.value || '')
  if (!id || !employmentIds.length)
    return
  const res = await restaurantStore.runAction(id, 'claimWage', { employmentIds }, ['staff', 'overview'])
  if (res.ok)
    toast.success(formatClaimToast(res.data?.rewards, { fallback: '工资已到账' }))
  else
    toast.error(res.error || '领取工资失败')
}

async function claimEmploymentRewards() {
  const id = String(currentAccountId.value || '')
  const ids = pendingRewards.value.map(r => Number(r.employment_id)).filter(Boolean)
  if (!id || !ids.length)
    return
  const res = await restaurantStore.runAction(id, 'claimEmploymentReward', { employmentIds: ids }, ['staff', 'overview'])
  if (res.ok)
    toast.success(formatClaimToast(res.data?.rewards, { fallback: '雇佣奖励已到账' }))
  else
    toast.error(res.error || '领取雇佣奖励失败')
}

async function confirmResign() {
  const id = String(currentAccountId.value || '')
  const target = resignTarget.value
  if (!id || !target)
    return
  const res = await restaurantStore.runAction(id, 'resignEmployment', { employmentId: Number(target.employment_id) }, ['staff', 'overview'])
  if (res.ok) {
    toast.success('已提交辞职')
    resignTarget.value = null
  }
  else {
    toast.error(res.error || '辞职失败')
  }
}

const claimableWageIds = computed(() =>
  activeJobs.value.filter(r => Number(r.status) === 2 && Number(r.employment_id) > 0).map(r => Number(r.employment_id)),
)
</script>

<template>
  <div class="rst-page">
    <PageTabs v-model:value="activeTab">
      <NTab name="staffs">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-events" />店铺员工 ({{ staffs.length }}/{{ maxStaffs || 0 }})</span>
      </NTab>
      <NTab name="market">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-user-follow" />人才市场 ({{ candidates.length }})</span>
      </NTab>
      <NTab name="jobs">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-portfolio" />我的兼职 ({{ activeJobs.length }})</span>
      </NTab>
      <template #suffix>
        <RefreshButton :loading="loading" title="刷新员工与兼职" @click="refresh(false, true)" />
      </template>
    </PageTabs>

    <RestaurantGate page="staff" subject="员工与兼职信息" @retry="refresh(false)" @created="refresh(false)">
      <section v-if="staffLocked" class="farm-card rst-panel">
        <EmptyState
          :title="staffLockedReason"
          description="升级餐厅等级后即可查看人才市场、雇佣员工与管理兼职"
          icon="i-carbon-locked"
        />
      </section>

      <template v-else>
        <section v-if="todayBuffs.length || pendingRewards.length" class="farm-card rst-panel">
        <div class="rst-panel__head">
          <div>
            <h3>今日员工增益</h3>
            <p class="rst-muted">
              <template v-if="todayBuffs.length">
                {{ todayBuffs.map(b => b.name || `增益 #${b.cfg_id}`).join(' · ') }}
              </template>
              <template v-else>
                有 {{ pendingRewards.length }} 项待领雇佣结算奖励
              </template>
            </p>
          </div>
          <BaseButton v-if="pendingRewards.length" variant="primary" size="sm" :disabled="busy" @click="claimEmploymentRewards">
            领取雇佣奖励 ({{ pendingRewards.length }})
          </BaseButton>
        </div>
      </section>

      <section v-if="activeTab === 'staffs'" class="farm-card rst-panel">
        <header class="rst-panel__head">
          <div>
            <h3>在职员工</h3>
            <p class="rst-muted">
              <template v-if="quotas.length">
                总上限 {{ maxStaffs }} 人
                <span v-for="q in quotas" :key="q.job">
                  · {{ jobName(q.job) }} {{ Number(q.max) > 0 ? `${q.count}/${q.max}` : `${q.count} 人` }}
                </span>
              </template>
              <template v-else>
                员工上限 {{ maxStaffs }} 人
              </template>
            </p>
          </div>
          <BaseButton variant="secondary" size="sm" @click="activeTab = 'market'">
            前往人才市场雇佣
          </BaseButton>
        </header>

        <div class="rst-hire-summary">
          <div class="rst-hire-summary__pills">
            <span class="rst-status-pill" :class="autoHireEnabled ? 'is-ready' : 'is-rest'">
              自动雇佣：{{ autoHireEnabled ? '已开启' : '未开启' }}
            </span>
            <span class="rst-status-pill" :class="isStaffFull ? 'is-ready' : (maxStaffs > 0 ? 'is-soon' : 'is-rest')">
              在编 {{ staffs.length }}/{{ maxStaffs || 0 }}
            </span>
            <span v-if="marketSummary.total > 0" class="rst-muted">
              人才市场：空闲 {{ marketSummary.readyCount }} · 忙碌 {{ marketSummary.busyCount + marketSummary.restCount }}
              <template v-if="marketSummary.soonestCandidate">
                · 最快空闲 {{ marketSummary.soonestCandidate.name }}（{{ marketSummary.soonestCandidate.countdown }}）
              </template>
            </span>
          </div>
          <div class="rst-hire-summary__actions">
            <BaseButton v-if="!autoHireEnabled" variant="text" size="sm" @click="goAutomationSettings">
              去开启自动雇佣
            </BaseButton>
          </div>
        </div>

        <EmptyState v-if="!staffs.length" title="暂无在职员工" description="前往人才市场雇佣好友或 NPC 协助打理餐厅" icon="i-carbon-events" />
        <div v-else class="rst-card-grid">
          <article v-for="staff in staffs" :key="staff.employment_id || staff.staff_id" class="rst-sub-card">
            <div class="rst-sub-card__top">
              <strong>{{ staff.profile?.name || `员工 #${staff.staff_id}` }}</strong>
              <div class="flex flex-wrap items-center gap-1.5">
                <span v-if="formatShiftCountdown(staff.end_at)" class="rst-pill rst-pill--countdown">{{ formatShiftCountdown(staff.end_at) }}</span>
                <span class="rst-pill">{{ jobName(staff.job) }}</span>
              </div>
            </div>
            <p class="rst-muted">
              {{ staff.employment_id ? `雇佣编号 #${staff.employment_id}` : '常驻员工' }}
            </p>
            <div v-if="formatBuffBadges(staff.buffs).length" class="rst-buff-list">
              <span
                v-for="(buff, bIdx) in formatBuffBadges(staff.buffs)"
                :key="bIdx"
                class="rst-buff"
                :class="`is-grade-${Math.min(3, buff.grade)}`"
              >
                {{ buff.text }}
              </span>
            </div>
            <div v-if="staff.employment_id" class="rst-actions">
              <BaseButton
                v-for="opt in JOB_OPTIONS.filter(o => o.value !== Number(staff.job))"
                :key="opt.value"
                variant="secondary"
                size="sm"
                :disabled="busy || staff.can_change_job === false"
                @click="changeJob(staff, opt.value)"
              >
                转{{ opt.label }}
              </BaseButton>
              <BaseButton variant="text" size="sm" :disabled="busy" @click="openDismissModal(staff)">
                解雇
              </BaseButton>
            </div>
          </article>
        </div>
      </section>

      <section v-else-if="activeTab === 'market'" class="farm-card rst-panel">
        <header class="rst-panel__head">
          <div>
            <h3>可雇佣候选</h3>
            <p class="rst-muted">
              <template v-if="marketSummary.total > 0">
                可雇佣 {{ marketSummary.readyCount }} 人 · 忙碌/休息 {{ marketSummary.busyCount + marketSummary.restCount }} 人 · 共 {{ marketSummary.total }} 人
              </template>
              <template v-else>
                可选择目标岗位与雇佣时长档位后一键雇佣
              </template>
            </p>
          </div>
          <span class="rst-muted">共 {{ candidates.length }} 人</span>
        </header>

        <EmptyState
          v-if="!candidates.length"
          :title="candidatesError ? candidatesError : '暂无可雇佣人选'"
          :description="candidatesError ? '达到餐厅解锁条件后即可在人才市场雇佣好友或 NPC' : '稍后刷新或添加更多开启餐厅的好友'"
          icon="i-carbon-user-multiple"
        />
        <div v-else class="rst-card-grid">
          <article v-for="c in sortedCandidates" :key="candidateKey(c)" class="rst-sub-card">
            <div class="rst-sub-card__top">
              <strong class="min-w-0 truncate">{{ c.target?.name || `候选 #${c.target?.gid || c.cfg_id}` }}</strong>
              <div class="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                <span
                  v-if="candidateStatus(c).countdown"
                  class="rst-pill rst-pill--countdown"
                  :class="{ 'is-soon': candidateStatus(c).isSoon }"
                >
                  {{ candidateStatus(c).countdown }}
                </span>
                <span class="rst-status-pill" :class="`is-${candidateStatus(c).tone}`">
                  {{ candidateStatus(c).label }}
                </span>
              </div>
            </div>
            <p class="rst-muted">
              {{ sourceName(c.target?.source) }} · {{ c.shop?.name || '暂无餐厅名' }}
              <template v-if="Number(c.state) !== 1 && c.employer_shop?.name">
                · 在「{{ c.employer_shop.name }}」打工
              </template>
            </p>
            <div v-if="formatBuffBadges(c.buffs).length" class="rst-buff-list">
              <span
                v-for="(buff, bIdx) in formatBuffBadges(c.buffs)"
                :key="bIdx"
                class="rst-buff"
                :class="`is-grade-${Math.min(3, buff.grade)}`"
              >
                {{ buff.text }}
              </span>
            </div>
            <div class="rst-select-pair">
              <BaseSelect
                :model-value="getJobChoice(c)"
                :options="JOB_OPTIONS"
                @update:model-value="v => jobChoices[candidateKey(c)] = Number(v)"
              />
              <BaseSelect
                v-if="(c.hire_costs || []).length"
                :model-value="getTierChoice(c)"
                :options="(c.hire_costs || []).map((hc: any) => ({ label: tierOptionLabel(hc), value: Number(hc.tier_id) }))"
                @update:model-value="v => tierChoices[candidateKey(c)] = Number(v)"
              />
            </div>
            <div class="rst-actions">
              <BaseButton
                variant="primary"
                size="sm"
                :disabled="busy || Number(c.state) !== 1"
                @click="hireCandidate(c)"
              >
                雇佣上岗
              </BaseButton>
            </div>
          </article>
        </div>
      </section>

      <section v-else class="farm-card rst-panel">
        <header class="rst-panel__head">
          <div>
            <h3>我的兼职记录</h3>
            <p class="rst-muted">
              在职 {{ activeJobs.length }} 份 · 历史 {{ historyJobs.length }} 份
            </p>
          </div>
          <BaseButton
            variant="primary"
            size="sm"
            :disabled="busy || !claimableWageIds.length"
            @click="claimWage(claimableWageIds)"
          >
            {{ claimableWageIds.length ? `一键领工资 (${claimableWageIds.length})` : '暂无待领工资' }}
          </BaseButton>
        </header>

        <EmptyState v-if="!activeJobs.length && !historyJobs.length" title="暂无兼职记录" description="在好友餐厅打工后将在此展示收益与状态" icon="i-carbon-portfolio" />
        <div v-else class="rst-job-list">
          <article v-for="row in [...activeJobs, ...historyJobs].slice(0, 30)" :key="row.employment_id" class="rst-job-row">
            <div class="min-w-0 flex-1">
              <div class="rst-sub-card__top">
                <strong>{{ row.shop?.name || '好友餐厅' }}</strong>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span v-if="Number(row.status) === 1 && formatShiftCountdown(row.end_at)" class="rst-pill rst-pill--countdown">{{ formatShiftCountdown(row.end_at) }}</span>
                  <span class="rst-pill">{{ empStatusLabel(row.status) }}</span>
                </div>
              </div>
              <p class="rst-muted mt-1">
                {{ jobName(row.job) }} · 预计薪资 {{ Number(row.expect_wage || 0).toLocaleString('zh-CN') }}
                <template v-if="trustCheckStatusText(row)">
                  · {{ trustCheckStatusText(row) }}
                </template>
              </p>
            </div>
            <div class="rst-actions">
              <BaseButton v-if="latestTrustCheck(row)?.has_unread_result" variant="secondary" size="sm" :disabled="busy" @click="markTrustCheckViewed(row)">
                确认互动结果
              </BaseButton>
              <BaseButton v-if="Number(row.status) === 2" variant="primary" size="sm" :disabled="busy" @click="claimWage([Number(row.employment_id)])">
                领工资
              </BaseButton>
              <BaseButton v-if="Number(row.status) === 1" variant="secondary" size="sm" :disabled="busy" @click="resignTarget = row">
                辞职
              </BaseButton>
            </div>
          </article>
        </div>
      </section>
      </template>
    </RestaurantGate>

    <ConfirmModal
      :show="!!dismissTarget"
      title="确认解雇员工"
      :message="`确定解雇「${dismissTarget?.profile?.name || '该员工'}」吗？${dismissPreviewText}`"
      confirm-text="确认解雇"
      type="danger"
      :loading="busy"
      @cancel="dismissTarget = null"
      @confirm="confirmDismiss"
    />

    <ConfirmModal
      :show="!!resignTarget"
      title="确认辞职"
      :message="`确定辞去「${resignTarget?.shop?.name || '该餐厅'}」的兼职工作吗？`"
      confirm-text="确认辞职"
      type="danger"
      :loading="busy"
      @cancel="resignTarget = null"
      @confirm="confirmResign"
    />
  </div>
</template>

<style scoped>
.rst-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.rst-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
}

.rst-panel__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}

.rst-panel__head h3 {
  margin: 0;
  font-size: var(--text-heading, 15px);
  font-weight: var(--fw-650, 650);
  color: var(--ui-ink);
}

.rst-card-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rst-sub-card,
.rst-job-row {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.rst-job-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rst-job-row {
  flex-direction: column;
  align-items: stretch;
  justify-content: space-between;
  gap: 10px;
}

.rst-sub-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-body, 13.5px);
  color: var(--ui-ink);
}

.rst-select-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.rst-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rst-hire-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 10px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.rst-hire-summary__pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.rst-hire-summary__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rst-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  font-weight: var(--fw-600, 600);
  white-space: nowrap;
}

.rst-status-pill {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: var(--text-caption, 12px);
  font-weight: var(--fw-600, 600);
  white-space: nowrap;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
}

.rst-status-pill.is-ready {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.rst-status-pill.is-soon {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.rst-status-pill.is-busy {
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
}

.rst-status-pill.is-rest {
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
}

.rst-pill--countdown {
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
  font-variant-numeric: tabular-nums;
}

.rst-pill--countdown.is-soon {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.rst-buff-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.rst-buff {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: var(--fw-600, 600);
  background: var(--ui-bg-soft);
  color: var(--ui-ink);
}

.rst-buff.is-grade-1 {
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
}

.rst-buff.is-grade-2 {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.rst-buff.is-grade-3 {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.rst-muted {
  margin: 0;
  font-size: var(--text-caption, 12px);
  color: var(--ui-muted);
}

@media (max-width: 1199px) {
  .rst-card-grid,
  .rst-job-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .rst-card-grid,
  .rst-job-list {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
