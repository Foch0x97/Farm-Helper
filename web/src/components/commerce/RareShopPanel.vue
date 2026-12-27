<script setup lang="ts">
import { ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { formatPurchaseToast } from '@/utils/reward-toast'

interface Goods { index: number, itemId: number, remaining: number, totalLimit: number, priceId: number, price: number, name?: string, image?: string }
const { accountId, data, error, loading, busy, load, act } = useAccountResource<{ goods: Goods[], nextRefreshTime: number, adRemaining: number }>('/api/rare-shop')
const toast = useToastStore()
const quantities = ref<Record<number, number>>({})
const chosen = ref<Goods | null>(null)
async function refreshShelf() {
  try {
    await act('/api/rare-shop/refresh', {})
    toast.success('稀有货架已刷新')
  }
  catch { /* The shared resource displays the failure. */ }
}
watch(accountId, () => {
  chosen.value = null
})
async function purchase() {
  const item = chosen.value
  if (!item)
    return
  try {
    const count = quantities.value[item.index] || 1
    const result = await act('/api/rare-shop/purchase', { index: item.index, count, expected: item })
    if (chosen.value !== item)
      return
    const currencyName = item.priceId === 1001 ? '金币' : item.priceId === 1004 ? '钻石' : `货币 ${item.priceId}`
    toast.success(formatPurchaseToast(
      [{ id: result.itemId ?? item.itemId, name: item.name || `物品 ${result.itemId}`, count: result.itemCount ?? count }],
      { cost: item.price > 0 ? { id: item.priceId, name: currencyName, count: item.price * count } : null },
    ))
    chosen.value = null
  }
  catch { /* Error is shown inline. */ }
}
</script>

<template>
  <section class="commerce-panel">
    <header class="flex items-center justify-end gap-2">
      <BaseButton variant="secondary" :disabled="busy || loading || !data || data.adRemaining <= 0" @click="refreshShelf">
        广告刷新
      </BaseButton>
      <RefreshButton title="刷新稀有商店" :loading="loading" :disabled="busy" @click="load" />
    </header>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="data?.nextRefreshTime" class="feature-muted">
      下次轮换：{{ new Date(data.nextRefreshTime * 1000).toLocaleString() }}
    </p>
    <div class="feature-grid">
      <article v-for="item in data?.goods || []" :key="item.index" class="feature-item">
        <img v-if="item.image" :src="item.image" :alt="item.name || ''" width="64" height="64">
        <h3>{{ item.name || `物品 ${item.itemId}` }}</h3>
        <p>剩余 {{ item.remaining }} / {{ item.totalLimit }} · 单价 {{ item.price }} {{ item.priceId === 1001 ? '金币' : item.priceId === 1004 ? '钻石' : `货币 ${item.priceId}` }}</p>
        <div class="feature-actions">
          <BaseInput v-model="quantities[item.index]" type="number" label="购买数量" :min="1" :max="item.remaining" :disabled="busy || !item.remaining" /><BaseButton :disabled="busy || !item.remaining || (quantities[item.index] || 1) > item.remaining" @click="chosen = item">
            购买
          </BaseButton>
        </div>
      </article>
    </div>
    <ConfirmModal :show="!!chosen" title="购买稀有商品" :message="chosen ? `购买 ${chosen.name || chosen.itemId} × ${quantities[chosen.index] || 1}，预计消耗 ${chosen.price * (quantities[chosen.index] || 1)}。` : ''" :loading="busy" @cancel="chosen = null" @confirm="purchase" />
  </section>
</template>
