<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { describeScheduledTask, scheduledTaskTime, taskMatchesSpace } from '@/utils/task-presentation'

const props = defineProps<{
  space: 'farm' | 'ranch' | 'restaurant'
}>()

const { accountId, data, error, loading, busy, load, act } = useAccountResource<{
  history: any[]
  schedules: any
  routines: any
  ranchPending: any[]
  spendingPending: any[]
}>('/api/task-center')

const activeSection = ref<'schedules' | 'records'>('schedules')

const history = computed(() =>
  (data.value?.history || []).filter((row: any) =>
    row.space
      ? row.space === props.space
      : row.task.startsWith('ranch:')
        ? props.space === 'ranch'
        : row.task.startsWith('restaurant:')
          ? props.space === 'restaurant'
          : props.space === 'farm',
  ),
)

const schedules = computed<any[]>(() =>
  (data.value?.schedules?.worker?.schedulers || [])
    .filter((s: any) => !['network', 'ace'].includes(s.namespace))
    .flatMap((s: any) => s.tasks.map((t: any) => ({ ...t, namespace: s.namespace, ...describeScheduledTask(s.namespace, t.name) })))
    .filter((task: any) => taskMatchesSpace(task.namespace, task.name, props.space)),
)

const scheduleGroups = computed(() =>
  [
    { key: 'game', label: '巡查与自动处理' },
    { key: 'maintenance', label: '面板运行' },
  ]
    .map(group => ({ ...group, tasks: schedules.value.filter(task => task.category === group.key) }))
    .filter(group => group.tasks.length),
)

const taskNames: Record<string, string> = {
  'commerce:purchase': '商城与商店购买',
  'placeTravelItem': '派遣宠物旅行',
  'sendTravelInvite': '邀请好友同游',
  'unlockTravelPass': '解锁川蜀纪行进阶奖励',
  'claimTravelPass': '领取川蜀纪行奖励',
  'claimTravelInitialItem': '领取旅行初始道具',
  'claimTravelLetter': '领取旅行信件',
  'claimTravelSettle': '领取旅行结算',
  'buyTravelFood': '购买旅行食物',
  'unlockTravelCard': '解锁旅行明信片',
  'claimTravelAlbumReward': '领取旅行集卡进度奖励',
  'giftTravelCard': '赠送旅行明信片',
  'requestTravelCard': '索要旅行明信片',
  'claimTravelCardGift': '收取好友赠卡',
  'agreeTravelCardRequest': '同意好友求卡',
  'declineTravelCardRequest': '谢绝好友求卡',
  'withdrawTravelDog': '收回守护宠物',
  'deployTravelDog': '派遣守护宠物',
  'purchaseRareShop': '稀有商店购买',
  'equipSkin': '切换场景装扮',
  'buyShopGoods': '购买装扮或宠物商品',
  'applyCloseFriend': '申请密友',
  'acceptCloseFriend': '接受密友申请',
  'rejectCloseFriend': '拒绝密友申请',
  'dissolveCloseFriend': '解除密友',
  'setCloseFriendRemark': '修改密友称谓',
  'claimCloseFriendReward': '领取密友奖励',
}

function scopeSpace(scope: string): 'farm' | 'ranch' | 'restaurant' {
  if (scope.startsWith('ranch-'))
    return 'ranch'
  if (scope === 'restaurant' || scope.startsWith('restaurant-'))
    return 'restaurant'
  return 'farm'
}

const spendingPending = computed(() =>
  (data.value?.spendingPending || []).filter(row => scopeSpace(String(row.scope || '')) === props.space),
)

const spendingNames: Record<string, string> = {
  'travel': '旅行食物补购',
  'ranch-market': '集市兑换',
  'ranch-cans': '罐头使用',
  'firework': '好友烟花互动',
  'restaurant': '餐厅自动经营支出',
  'rare-shop': '稀有商店抢购',
  'close-friend-item': '密友道具互动',
}

const reviewing = ref<any>(null)
watch(accountId, () => {
  reviewing.value = null
})

const labels: Record<string, string> = {
  running: '执行中',
  confirmed: '已确认',
  rejected: '已拒绝',
  uncertain: '待核验',
  reviewed: '已人工核对',
}

const pendingCount = computed(() =>
  spendingPending.value.length
  + history.value.filter(row => row.state === 'uncertain').length
  + (props.space === 'ranch' ? (data.value?.ranchPending?.length || 0) : 0),
)

async function review() {
  try {
    await act('/api/task-center/review', { id: reviewing.value.id, kind: reviewing.value.kind })
    reviewing.value = null
  }
  catch { /* Error remains visible. */ }
}
</script>

<template>
  <div class="runtime-monitor min-w-0 space-y-4">
    <div class="monitor-toolbar">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="运行监控视图">
        <button
          type="button"
          role="tab"
          :aria-selected="activeSection === 'schedules'"
          :class="{ 'is-active': activeSection === 'schedules' }"
          @click="activeSection = 'schedules'"
        >
          <span class="i-carbon-timer" aria-hidden="true" />
          <span>调度队列</span>
          <small v-if="schedules.length" class="seg-count">{{ schedules.length }}</small>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeSection === 'records'"
          :class="{ 'is-active': activeSection === 'records' }"
          @click="activeSection = 'records'"
        >
          <span class="i-carbon-document" aria-hidden="true" />
          <span>回执与核验</span>
          <small v-if="pendingCount" class="seg-count seg-count--warn">{{ pendingCount }}</small>
        </button>
      </div>
      <RefreshButton label="刷新状态" :loading="loading" @click="load" />
    </div>

    <p v-if="error" class="feature-error" role="alert">
      {{ error }}
    </p>

    <section v-if="activeSection === 'schedules'" class="feature-surface">
      <p v-if="!schedules.length" class="feature-muted">
        当前空间暂无后台调度任务，或账号尚未运行。
      </p>
      <section v-for="group in scheduleGroups" :key="group.key" class="scheduled-group" :aria-label="group.label">
        <h3 class="scheduled-group__title">
          {{ group.label }}
        </h3>
        <div class="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <article v-for="task in group.tasks" :key="`${task.namespace}:${task.name}`" class="schedule-card">
            <div class="flex items-start justify-between gap-3">
              <strong class="text-sm">{{ task.label }}</strong>
              <span class="schedule-pill" :class="{ 'is-running': task.running }">
                {{ task.running ? '正在执行' : '等待执行' }}
              </span>
            </div>
            <p class="feature-muted mt-1.5">
              {{ task.description }}
            </p>
            <p class="schedule-meta mt-2">
              已运行 {{ task.runCount }} 次 · 下次执行 {{ scheduledTaskTime(task.nextRunAt) }}
            </p>
          </article>
        </div>
      </section>
    </section>

    <section v-else class="feature-surface">
      <p class="feature-muted">
        记录后台自动操作回执；中断留下的结果不会自动重试，请先到游戏确认后再标记核对。
      </p>

      <template v-if="spendingPending.length">
        <h3 class="scheduled-group__title">
          自动消费待核验
        </h3>
        <article v-for="row in spendingPending" :key="row.id" class="feature-row">
          <div class="min-w-0 flex-1">
            <strong>{{ spendingNames[row.scope] || '自动消费' }}</strong>
            <p class="feature-muted">
              {{ new Date(row.createdAt).toLocaleString() }} · 已暂停重复操作，请到游戏核对结果。
            </p>
          </div>
          <BaseButton variant="secondary" size="sm" :disabled="busy" @click="reviewing = { ...row, kind: 'automatic-spending' }">
            已核对游戏结果
          </BaseButton>
        </article>
      </template>

      <template v-if="space === 'ranch' && data?.ranchPending?.length">
        <h3 class="scheduled-group__title">
          牧场待核验
        </h3>
        <article v-for="row in data.ranchPending" :key="row.id" class="feature-row">
          <div class="min-w-0 flex-1">
            <strong>{{ row.label }}</strong>
            <p class="feature-muted">
              {{ new Date(row.createdAt).toLocaleString() }} · 结果待核对，相关资源仍受保护。
            </p>
          </div>
          <BaseButton to="/ranch/personal" variant="secondary" size="sm">
            前往牧场核对
          </BaseButton>
        </article>
      </template>

      <h3 class="scheduled-group__title">
        操作记录
      </h3>
      <p v-if="!history.length" class="feature-muted">
        暂无操作记录。账号离线时也能查看已保存的记录。
      </p>
      <article v-for="task in history" :key="task.id" class="feature-row">
        <div class="min-w-0 flex-1">
          <strong>{{ task.label || taskNames[task.task] || (task.task.startsWith('solar:') ? '节令自动任务' : '其他游戏操作') }}</strong>
          <p class="feature-muted">
            {{ new Date(task.started).toLocaleString() }} · {{ labels[task.state] || task.state }}
          </p>
          <p v-if="task.note">
            {{ task.note }}
          </p>
        </div>
        <BaseButton v-if="task.state === 'uncertain'" variant="secondary" size="sm" :disabled="busy" @click="reviewing = task">
          已核对游戏结果
        </BaseButton>
      </article>
    </section>

    <ConfirmModal
      :show="!!reviewing"
      title="确认已核对"
      :message="reviewing?.kind === 'automatic-spending' ? '请先到游戏核对消费结果。确认后恢复后续自动处理，本次预留仍计入当日用量，不会重新发送原操作。' : '请先到游戏中核对本次操作是否已生效。确认后将解除同类操作保护；这不会再次执行原操作。'"
      :loading="busy"
      @cancel="reviewing = null"
      @confirm="review"
    />
  </div>
</template>

<style scoped>
.monitor-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.scheduled-group + .scheduled-group {
  margin-top: 8px;
}

.scheduled-group__title {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: var(--fw-600);
  color: var(--ui-muted);
}

.schedule-card {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.schedule-pill {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: var(--fw-600);
}

.schedule-pill.is-running {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.schedule-meta {
  color: var(--ui-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.seg-count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.seg-count--warn {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}
</style>
