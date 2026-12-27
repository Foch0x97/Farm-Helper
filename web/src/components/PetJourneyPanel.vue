<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActivityBackBar from '@/components/activity/ActivityBackBar.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import JourneyRewards from '@/components/JourneyRewards.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { formatClaimToast } from '@/utils/reward-toast'

const emit = defineEmits<{
  back: []
}>()

const { accountId, data: pass, loading, error, busy, load, act } = useAccountResource<any>('/api/activity-center/travel/pass')
const toast = useToastStore()
const pending = ref<{ account: string, action: 'claim' | 'unlock', costs?: any[] } | null>(null)
const autoClaimPass = ref(false)
const autoLoaded = ref(false)
const autoSaving = ref(false)
let autoLoadSeq = 0

async function loadJourneyAutomation(id: string) {
  const seq = ++autoLoadSeq
  autoLoaded.value = false
  if (!id) {
    autoClaimPass.value = false
    return
  }
  try {
    const { data } = await api.get('/api/settings', {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    } as any)
    if (seq !== autoLoadSeq)
      return
    const automation = data?.data?.automation || {}
    autoClaimPass.value = typeof automation.journey_auto_claim_pass === 'boolean'
      ? automation.journey_auto_claim_pass
      : automation.travel_auto_enabled === true && automation.travel_auto_claim_pass === true
    autoLoaded.value = true
  }
  catch {
    if (seq === autoLoadSeq)
      autoLoaded.value = false
  }
}

async function toggleAutoClaimPass(nextValue?: boolean) {
  const value = Boolean(nextValue)
  const id = accountId.value
  if (!id || autoSaving.value)
    return
  const previous = autoClaimPass.value
  autoClaimPass.value = value
  autoSaving.value = true
  try {
    const { data } = await api.post('/api/settings/save', {
      automation: {
        journey_auto_claim_pass: value,
        travel_auto_claim_pass: value,
      },
    }, {
      headers: { 'x-account-id': id },
      timeout: 15000,
      skipErrorToast: true,
    } as any)
    if (id !== accountId.value)
      return
    if (!data?.ok && !data?.saved)
      throw new Error(getApiErrorMessage(data, '保存活动自动领取设置失败'))
    toast.success(value ? '已开启川蜀纪行自动领取战令' : '已关闭川蜀纪行自动领取战令')
  }
  catch (cause) {
    if (id === accountId.value) {
      autoClaimPass.value = previous
      toast.error(getApiErrorMessage(cause, '保存活动自动领取设置失败'))
    }
  }
  finally {
    autoSaving.value = false
  }
}

watch(accountId, (id) => {
  pending.value = null
  void loadJourneyAutomation(id)
}, { immediate: true })

const endTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const journeySubtitle = computed(() => {
  if (pass.value?.endTime)
    return `限时活动 · 结束时间 ${endTimeFormatter.format(Number(pass.value.endTime) * 1000)}`
  return '限时活动 · 完成后可在此领取战令档位奖励'
})
const nextTarget = computed(() => (pass.value?.tiers || []).flatMap((tier: any) => tier.conditions || []).map((condition: any) => Number(condition.target)).filter((value: number) => value > Number(pass.value?.progress || 0)).sort((a: number, b: number) => a - b)[0] || Number(pass.value?.progress || 0))
const unlockPrice = computed(() => (pass.value?.costs || []).map((cost: any) => `${cost.name || '道具'} ×${Number(cost.count || 0).toLocaleString('zh-CN')}`).join('、'))
const claimedTierCount = computed(() => (pass.value?.tiers || []).filter((tier: any) => tier.freeClaimed && (!pass.value?.unlocked || tier.premiumClaimed || tier.state === 3)).length)
function tierTarget(tier: any) {
  const condition = (tier.conditions || []).find((entry: any) => Number(entry.target) > 0)
  return condition ? Number(condition.target) : 0
}
function rewardState(tier: any, premium: boolean) {
  if (premium && !pass.value?.unlocked)
    return '解锁进阶后可领取'
  if (premium ? (tier.premiumClaimed || tier.state === 3) : tier.freeClaimed)
    return '已领取'
  const reached = tier.conditions?.length ? tier.conditions.every((condition: any) => condition.reached) : tier.state === 2
  return reached || tier.state === 2 ? '可领取' : '未达成'
}
function canClaimTier(tier: any) {
  return !busy.value && !loading.value && pass.value?.claimable?.length === 1 && pass.value.claimable[0] === tier.id
}
function claimTier(tier: any) {
  if (canClaimTier(tier))
    pending.value = { account: accountId.value, action: 'claim' }
}
async function execute() {
  const request = pending.value
  if (!request || request.account !== accountId.value)
    return
  try {
    const result = await act(`/api/activity-center/travel/pass/${request.action}`, request.action === 'unlock' ? { costs: request.costs } : {})
    if (pending.value !== request)
      return
    pending.value = null
    if (request.action === 'unlock') {
      toast.success('川蜀纪行进阶奖励已解锁')
    }
    else {
      const claimedCount = Array.isArray(result?.claimed) ? result.claimed.length : 0
      toast.success(formatClaimToast(result?.rewards, {
        fallback: claimedCount > 0 ? `川蜀纪行奖励已领取（${claimedCount} 档）` : '川蜀纪行奖励已领取',
      }))
    }
  }
  catch { /* Inline request error remains visible. */ }
}
</script>

<template>
  <div class="page-stack space-y-4">
    <ActivityBackBar
      back-label="返回农场活动"
      icon="/activity-assets/chuanshu/journey-icon.png"
      title="川蜀纪行"
      :subtitle="journeySubtitle"
      show-refresh
      :loading="loading"
      :refresh-disabled="busy"
      @refresh="load"
      @back="emit('back')"
    />

    <section class="feature-surface" aria-label="川蜀纪行">
      <p v-if="error" role="alert" class="feature-error">
        {{ error }}
      </p>

      <div class="journey-auto-bar">
        <BaseSwitch
          :model-value="autoClaimPass"
          label="自动领取川蜀纪行战令"
          :disabled="!accountId || !autoLoaded || autoSaving"
          @update:model-value="toggleAutoClaimPass"
        />
      </div>

      <template v-if="pass">
        <div class="journey-progress">
          <strong>{{ pass.level }} 级</strong>
          <span>进度 {{ Number(pass.progress || 0).toLocaleString('zh-CN') }} / {{ Number(nextTarget || 0).toLocaleString('zh-CN') }}</span>
          <span class="feature-muted">共 {{ pass.tiers?.length || 0 }} 档 · 已领 {{ claimedTierCount }} 档 · 可领 {{ pass.claimable?.length || 0 }} 档</span>
          <progress :value="pass.progress" :max="nextTarget || 1" aria-label="川蜀纪行成长进度" />
        </div>
        <div class="feature-actions">
          <BaseButton :disabled="busy || loading || !pass.claimable?.length" @click="pending = { account: accountId, action: 'claim' }">
            {{ pass.claimable?.length ? `一键领取 (${pass.claimable.length} 档)` : '一键领取' }}
          </BaseButton>
          <BaseButton v-if="!pass.unlocked" variant="secondary" :disabled="busy || loading || !pass.costs?.length || pass.canUnlock === false" @click="pending = { account: accountId, action: 'unlock', costs: pass.costs.map((cost: any) => ({ id: cost.id, count: cost.count })) }">
            解锁进阶 · {{ unlockPrice || '价格待同步' }}
          </BaseButton>
          <span v-else class="feature-muted">进阶奖励已解锁</span>
        </div>
        <p v-if="!pass.tiers?.length" class="feature-muted">
          当前账号暂无活动档位，请刷新或在游戏内确认开放条件。
        </p>
        <div v-else class="journey-table" role="table" aria-label="川蜀纪行等级奖励">
          <div class="journey-row journey-row--head" role="row">
            <span role="columnheader">等级</span>
            <span role="columnheader">免费奖励</span>
            <span role="columnheader">进阶奖励</span>
            <span role="columnheader">领取</span>
          </div>
          <div v-for="tier in pass.tiers" :key="tier.id" class="journey-row" role="row">
            <div class="journey-level" role="cell">
              <strong>{{ tier.id }} 档</strong>
              <small v-if="tierTarget(tier)" class="feature-muted">{{ tierTarget(tier).toLocaleString('zh-CN') }} 分</small>
            </div>
            <div class="journey-cell" data-label="免费奖励" role="cell">
              <span class="journey-cell__label">免费奖励</span>
              <JourneyRewards :rewards="tier.freeRewards || []" :state="rewardState(tier, false)" />
            </div>
            <div class="journey-cell" data-label="进阶奖励" role="cell">
              <span class="journey-cell__label">进阶奖励</span>
              <JourneyRewards :rewards="tier.premiumRewards || []" :state="rewardState(tier, true)" />
            </div>
            <div class="journey-action" role="cell">
              <BaseButton size="sm" :disabled="!canClaimTier(tier)" :title="pass.claimable?.length > 1 ? '当前接口会领取全部可领等级，请使用一键领取' : undefined" @click="claimTier(tier)">
                领取
              </BaseButton>
            </div>
          </div>
        </div>
      </template>
      <ConfirmModal :show="!!pending" :title="pending?.action === 'unlock' ? '解锁川蜀纪行进阶奖励' : '领取川蜀纪行奖励'" :message="pending?.action === 'unlock' ? `确认消耗 ${unlockPrice} 解锁进阶奖励？` : '领取当前账号所有已达成的奖励。'" :loading="busy" @cancel="pending = null" @confirm="execute" />
    </section>
  </div>
</template>

<style scoped>
.journey-auto-bar {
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
.journey-auto-bar :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 12px;
}
.journey-auto-bar :deep(.base-switch__label) {
  text-align: left;
  font-weight: 600;
}
.journey-progress {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 14px;
  font-variant-numeric: tabular-nums;
}
.journey-progress progress {
  flex-basis: 100%;
  height: var(--progress-height, 6px);
  width: 100%;
  appearance: none;
  border: 0;
  border-radius: var(--progress-radius, 999px);
  overflow: hidden;
  background: var(--progress-track);
}
.journey-progress progress::-webkit-progress-bar {
  border-radius: var(--progress-radius, 999px);
  background: var(--progress-track);
}
.journey-progress progress::-webkit-progress-value {
  border-radius: var(--progress-radius, 999px);
  background: var(--progress-fill);
}
.journey-progress progress::-moz-progress-bar {
  border-radius: var(--progress-radius, 999px);
  background: var(--progress-fill);
}
.journey-table {
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  overflow: hidden;
}
.journey-row {
  display: grid;
  grid-template-columns: 82px minmax(0, 1fr) minmax(0, 1fr) 74px;
  gap: 12px;
  padding: 14px 18px;
  align-items: center;
}
.journey-row + .journey-row {
  border-top: 1px solid var(--ui-border);
}
.journey-row--head {
  background: var(--ui-surface-strong);
  font-size: 13px;
  font-weight: 600;
}
.journey-level {
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
  font-variant-numeric: tabular-nums;
}
.journey-level strong {
  color: var(--ui-primary);
}
.journey-level small {
  font-size: 11px;
}
.journey-cell {
  min-width: 0;
}
.journey-cell__label {
  display: none;
  margin-bottom: 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ui-muted);
}
.journey-action {
  display: flex;
  justify-content: flex-end;
}
@media (max-width: 640px) {
  .journey-title {
    gap: 10px;
  }
  .journey-row--head {
    display: none;
  }
  .journey-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px 12px;
    padding: 14px;
    align-items: start;
  }
  .journey-level {
    grid-column: 1;
    grid-row: 1;
    flex-direction: row;
    align-items: baseline;
    gap: 8px;
  }
  .journey-action {
    grid-column: 2;
    grid-row: 1;
  }
  .journey-cell {
    grid-column: 1 / -1;
    padding-top: 8px;
    border-top: 1px dashed var(--ui-border);
  }
  .journey-cell__label {
    display: block;
  }
}
</style>
