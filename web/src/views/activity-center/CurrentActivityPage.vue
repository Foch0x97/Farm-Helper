<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActivityBackBar from '@/components/activity/ActivityBackBar.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { formatRewardItems } from '@/utils/reward-toast'

defineEmits<{ back: [] }>()
const { data, loading, busy, error, load, act, accountId } = useAccountResource<any>('/api/activity-center/qingmei')
const toast = useToastStore()
const quantities = ref<Record<string, number>>({})
const selected = ref<string[]>([])
const pending = ref<{ path: string, body: any, message: string } | null>(null)

const autoDailySeed = shallowRef(false)
const autoLoaded = shallowRef(false)
const autoSaving = shallowRef(false)
let autoLoadSeq = 0

async function loadQingMeiAutomation(id: string) {
  const seq = ++autoLoadSeq
  autoLoaded.value = false
  if (!id) {
    autoDailySeed.value = false
    return
  }
  try {
    const { data: res } = await api.get('/api/settings', {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    } as any)
    if (seq !== autoLoadSeq)
      return
    autoDailySeed.value = res?.data?.automation?.qingmei_auto_daily_seed === true
    autoLoaded.value = true
  }
  catch {
    if (seq === autoLoadSeq)
      autoLoaded.value = false
  }
}

async function toggleAutoDailySeed(nextValue?: boolean) {
  const value = Boolean(nextValue)
  const id = accountId.value
  if (!id || autoSaving.value)
    return
  const previous = autoDailySeed.value
  autoDailySeed.value = value
  autoSaving.value = true
  try {
    const { data: res } = await api.post('/api/settings/save', {
      automation: {
        qingmei_auto_daily_seed: value,
      },
    }, {
      headers: { 'x-account-id': id },
      timeout: 15000,
      skipErrorToast: true,
    } as any)
    if (id !== accountId.value)
      return
    if (!res?.ok && !res?.saved)
      throw new Error(getApiErrorMessage(res, '保存琼酿自动领种设置失败'))
    toast.success(value ? '已开启琼酿换万金每日自动领取黑布林种子' : '已关闭琼酿换万金每日自动领取黑布林种子')
  }
  catch (cause) {
    if (id === accountId.value) {
      autoDailySeed.value = previous
      toast.error(getApiErrorMessage(cause, '保存琼酿自动领种设置失败'))
    }
  }
  finally {
    autoSaving.value = false
  }
}

watch(accountId, (id) => {
  quantities.value = {}
  selected.value = []
  pending.value = null
  void loadQingMeiAutomation(id)
}, { immediate: true, flush: 'sync' })

watch(data, (value) => {
  for (const item of value?.ingredients || []) {
    const maxCount = Math.max(1, Number(item.count) || 1)
    const current = quantities.value[item.uid]
    if (!current || current > maxCount)
      quantities.value[item.uid] = maxCount
  }
})

const endTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const subtitleText = computed(() => {
  const parts: string[] = []
  if (data.value?.endTime)
    parts.push(`结束时间 ${endTimeFormatter.format(Number(data.value.endTime) * 1000)}`)
  if (data.value)
    parts.push(`金豆余额 ${data.value.rewardBalance ?? '未获取'}`)
  return parts.join(' · ')
})

const ingredients = computed(() => (data.value?.ingredients || [])
  .filter((i: any) => selected.value.includes(i.uid))
  .map((i: any) => ({ uid: i.uid, count: String(quantities.value[i.uid] || 1) })))

function selectAllIngredients() {
  const available = data.value?.ingredients || []
  const allSelected = available.every((item: { uid: string }) => selected.value.includes(item.uid))
  if (allSelected) {
    selected.value = []
    return
  }
  for (const item of available)
    quantities.value[item.uid] = Math.max(1, Number(item.count) || 1)
  selected.value = available.map((item: { uid: string }) => item.uid)
}

async function perform(path: string, body: any = {}) {
  try {
    const result = await act(`/api/activity-center/qingmei/${path}`, body)
    if (result) {
      const rewards = formatRewardItems(result.rewards)
      toast.success((result.message || '操作成功') + (rewards ? `：获得 ${rewards}` : ''))
    }
    pending.value = null
  }
  catch { /* The resource retains the actionable error. */ }
}
</script>

<template>
  <div class="page-stack space-y-4">
    <ActivityBackBar
      back-label="返回农场活动"
      icon="/activity-assets/archive/liqueur.png"
      title="琼酿换万金"
      :subtitle="subtitleText"
      show-refresh
      :loading="loading"
      :refresh-disabled="busy || !accountId"
      @refresh="load"
      @back="$emit('back')"
    />

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="loading && !data" role="status">
      正在读取活动…
    </p>
    <p v-else-if="!data" class="feature-muted">
      当前账号未返回本期活动，或活动已结束。
    </p>

    <section class="feature-surface">
      <header class="feature-heading">
        <div>
          <h3>今日种子</h3>
          <p v-if="data" class="feature-muted">
            {{ data.dailySeed?.reward?.name || '黑布林种子' }}{{ data.dailySeed?.reward?.count ? ` ×${data.dailySeed.reward.count}` : '' }}
          </p>
        </div>
        <BaseButton v-if="data" :loading="busy" :disabled="data.dailySeed?.claimed" @click="perform('daily-seed/claim')">
          {{ data.dailySeed?.claimed ? '已领取' : '领取黑布林种子' }}
        </BaseButton>
      </header>
      <div class="qingmei-auto-bar">
        <BaseSwitch
          :model-value="autoDailySeed"
          label="每日自动领取黑布林种子"
          :disabled="!accountId || !autoLoaded || autoSaving"
          @update:model-value="toggleAutoDailySeed"
        />
      </div>
    </section>

    <template v-if="data">
      <section class="feature-surface">
        <header class="feature-heading">
          <h3>酿造进度</h3>
          <span class="tabular-nums">第 {{ data.currentRound }} / {{ data.maxRounds }} 轮</span>
        </header>
        <div class="feature-actions">
          <span class="whitespace-nowrap tabular-nums">当前报价 {{ data.quote?.totalGold ?? data.quoteTotals?.at(-1) ?? '—' }} 金豆</span>
          <BaseButton :disabled="busy || !data.actions?.continue?.enabled" @click="pending = { path: 'brew/continue', body: {}, message: '继续本轮酿造，获取下一轮报价？' }">
            继续酿造
          </BaseButton>
          <BaseButton :disabled="busy || !data.actions?.settle?.enabled" @click="pending = { path: 'brew/settle', body: {}, message: '确认分享并按当前报价出售本轮酿造产物？' }">
            分享出售
          </BaseButton>
        </div>
      </section>
      <section class="feature-surface">
        <header class="feature-heading">
          <h3>投入材料</h3>
          <div class="flex flex-wrap items-center gap-3">
            <span class="tabular-nums">背包 {{ data.balanceKnown ? data.balance : '未获取' }}</span>
            <BaseButton v-if="data.ingredients?.length" variant="secondary" :disabled="busy || data.started" @click="selectAllIngredients">
              {{ ingredients.length === data.ingredients.length ? '取消全选' : '全选材料' }}
            </BaseButton>
          </div>
        </header>
        <div v-if="data.ingredients?.length" class="feature-grid">
          <article v-for="item in data.ingredients" :key="item.uid" class="feature-item">
            <label class="inline-flex items-center gap-2"><input v-model="selected" type="checkbox" :value="item.uid" :disabled="busy || data.started"><span>{{ item.name }}</span></label>
            <img v-if="item.image" :src="item.image" alt="" width="48" height="48">
            <span class="feature-muted">库存 {{ item.count }} {{ item.mutantTypeNames?.join('、') }}</span>
            <BaseInput v-model.number="quantities[item.uid]" type="number" label="投入数量" :min="1" :max="Number(item.count)" :disabled="busy || data.started" />
          </article>
        </div>
        <p v-else class="feature-muted m-0">
          当前背包暂无可投入的酿造材料，收获黑布林后可在此投入酿造。
        </p>
        <BaseButton class="self-end" :disabled="busy || !data.balanceKnown || !ingredients.length || data.started" @click="pending = { path: 'brew/start', body: { ingredients }, message: '确认投入所选黑布林开始酿造？' }">
          开始酿造
        </BaseButton>
      </section>
    </template>
    <ConfirmModal :show="!!pending" title="琼酿换万金" :message="pending?.message || ''" :loading="busy" @cancel="pending = null" @confirm="pending && perform(pending.path, pending.body)" />
  </div>
</template>

<style scoped>
.qingmei-auto-bar {
  display: flex;
  align-items: center;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-bg-soft) 60%, var(--ui-surface-solid));
}

.qingmei-auto-bar :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 12px;
}

.qingmei-auto-bar :deep(.base-switch__label) {
  font-weight: 600;
  text-align: left;
}
</style>
