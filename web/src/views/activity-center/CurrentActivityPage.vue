<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { formatRewardItems } from '@/utils/reward-toast'

const props = defineProps<{ kind: 'qingmei' | 'invite-gifts' }>()
defineEmits<{ back: [] }>()
const { data, loading, busy, error, load, act, accountId } = useAccountResource<any>(`/api/activity-center/${props.kind}`)
const toast = useToastStore()
const quantities = ref<Record<string, number>>({})
const selected = ref<string[]>([])
const pending = ref<{ path: string, body: any, message: string } | null>(null)
watch(accountId, () => {
  quantities.value = {}
  selected.value = []
  pending.value = null
}, { flush: 'sync' })
watch(data, (value) => {
  for (const item of value?.ingredients || []) quantities.value[item.uid] ??= 1
  for (const good of value?.goods || []) quantities.value[good.id] ??= 1
})
function canExchange(good: any) {
  const count = quantities.value[good.id] || 1
  return data.value?.balance !== null && Number.isSafeInteger(count) && count > 0 && BigInt(data.value?.balance || '0') >= BigInt(good.price) * BigInt(count)
}
const name = computed(() => props.kind === 'qingmei' ? '琼酿换万金' : '邀友兑好礼')
const ingredients = computed(() => (data.value?.ingredients || []).filter((i: any) => selected.value.includes(i.uid)).map((i: any) => ({ uid: i.uid, count: String(quantities.value[i.uid] || 1) })))
function selectAllIngredients() {
  const available = data.value?.ingredients || []
  const allSelected = available.every((item: { uid: string }) => selected.value.includes(item.uid))
  selected.value = allSelected ? [] : available.map((item: { uid: string }) => item.uid)
}

async function perform(path: string, body: any = {}) {
  try {
    const result = await act(`/api/activity-center/${props.kind}/${path}`, body)
    if (result) {
      const rewards = formatRewardItems(result.rewards)
      toast.success((result.message || '操作成功') + (rewards ? `：获得 ${rewards}` : ''))
    }
    pending.value = null
  }
  catch { /* The resource retains the actionable error. */ }
}
function exchange(good: any) {
  const count = quantities.value[good.id] || 1
  if (!Number.isSafeInteger(count) || count < 1)
    return
  pending.value = { path: 'exchange', body: { id: good.id, count, price: good.price }, message: `兑换 ${good.item.name} × ${count}，消耗 ${BigInt(good.price) * BigInt(count)} 张活动兑换券。` }
}
</script>

<template>
  <div class="page-stack space-y-4">
    <div class="page-toolbar">
      <BaseButton variant="text" @click="$emit('back')">
        返回农场活动
      </BaseButton>
      <BaseButton variant="secondary" :loading="loading" :disabled="busy || !accountId" @click="load">
        刷新
      </BaseButton>
    </div>
    <h2 class="text-xl font-semibold">
      {{ name }}
    </h2>
    <p v-if="data?.endTime" class="feature-muted">
      结束时间 {{ new Date(Number(data.endTime) * 1000).toLocaleString('zh-CN') }}
    </p>
    <p v-if="kind === 'qingmei' && data" class="feature-muted">
      金豆余额 {{ data.rewardBalance ?? '未获取' }}
    </p>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="loading && !data" role="status">
      正在读取活动…
    </p>
    <p v-else-if="!data" class="feature-muted">
      当前账号未返回本期活动，或活动已结束。
    </p>
    <template v-else-if="kind === 'qingmei'">
      <section class="feature-surface">
        <header class="feature-heading">
          <h3>今日种子</h3><BaseButton :loading="busy" :disabled="data.dailySeed?.claimed" @click="perform('daily-seed/claim')">
            {{ data.dailySeed?.claimed ? '已领取' : '领取黑布林种子' }}
          </BaseButton>
        </header>
        <p class="feature-muted">
          {{ data.dailySeed?.reward?.name || '黑布林种子' }} {{ data.dailySeed?.reward?.count || '' }}
        </p>
      </section>
      <section class="feature-surface">
        <header class="feature-heading">
          <h3>酿造进度</h3><span>第 {{ data.currentRound }} / {{ data.maxRounds }} 轮</span>
        </header>
        <div class="feature-actions">
          <span>当前报价 {{ data.quote?.totalGold ?? data.quoteTotals?.at(-1) ?? '—' }} 金豆</span>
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
            <span>背包 {{ data.balanceKnown ? data.balance : '未获取' }}</span>
            <BaseButton v-if="data.ingredients?.length" variant="secondary" :disabled="busy || data.started" @click="selectAllIngredients">
              {{ ingredients.length === data.ingredients.length ? '取消全选' : '全选材料' }}
            </BaseButton>
          </div>
        </header>
        <div class="feature-grid">
          <article v-for="item in data.ingredients" :key="item.uid" class="feature-item">
            <label class="inline-flex items-center gap-2"><input v-model="selected" type="checkbox" :value="item.uid" :disabled="busy || data.started"><span>{{ item.name }}</span></label>
            <img v-if="item.image" :src="item.image" alt="" width="48" height="48">
            <span class="feature-muted">库存 {{ item.count }} {{ item.mutantTypeNames?.join('、') }}</span>
            <BaseInput v-model.number="quantities[item.uid]" type="number" label="投入数量" :min="1" :max="Number(item.count)" :disabled="busy || data.started" />
          </article>
        </div>
        <BaseButton class="self-end" :disabled="busy || !data.balanceKnown || !ingredients.length || data.started" @click="pending = { path: 'brew/start', body: { ingredients }, message: '确认投入所选黑布林开始酿造？' }">
          开始酿造
        </BaseButton>
      </section>
    </template>
    <template v-else>
      <div class="page-toolbar">
        <span>活动兑换券 {{ data.balance ?? '未获取' }}</span>
      </div>
      <div class="feature-grid">
        <article v-for="good in data.goods" :key="good.id" class="feature-item">
          <img v-if="good.item.image" :src="good.item.image" alt="" width="56" height="56">
          <h3>{{ good.item.name }} × {{ good.item.count }}</h3><span>{{ good.price }} 张活动兑换券 / 份</span>
          <div class="feature-actions activity-exchange-actions w-full">
            <BaseInput v-model.number="quantities[good.id]" type="number" label="兑换数量" :min="1" /><BaseButton :disabled="busy || !canExchange(good)" @click="exchange(good)">
              兑换
            </BaseButton>
          </div>
        </article>
      </div>
      <p v-for="line in data.rules" :key="line" class="feature-muted">
        {{ line }}
      </p>
    </template>
    <ConfirmModal :show="!!pending" :title="name" :message="pending?.message || ''" :loading="busy" @cancel="pending = null" @confirm="pending && perform(pending.path, pending.body)" />
  </div>
</template>

<style scoped>
.activity-exchange-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
}
.activity-exchange-actions > .base-field {
  min-width: 0;
}
</style>
