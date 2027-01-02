<script setup lang="ts">
import type { MallGoodsDto } from '@/stores/commerce'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { formatPurchaseToast } from '@/utils/reward-toast'

interface Goods {
  index: number
  itemId: number
  remaining: number
  totalLimit: number
  priceId: number
  price: number
  name?: string
  image?: string
}

const { accountId, data, error, loading, busy, load, act } = useAccountResource<{ goods: Goods[], nextRefreshTime: number, adRemaining: number }>('/api/rare-shop')
const { status, diamondBalance } = storeToRefs(useStatusStore())
const toast = useToastStore()
const chosen = ref<Goods | null>(null)

function currencyMeta(priceId: number) {
  if (priceId === 1001)
    return { name: '金币', image: '/game-config/seed_images_named/seed_images/1001.png', balance: status.value?.status?.gold != null ? Number(status.value.status.gold) : null }
  if (priceId === 1002)
    return { name: '点券', image: '/game-config/seed_images_named/seed_images/1002.png', balance: status.value?.status?.ticket != null ? Number(status.value.status.ticket) : null }
  if (priceId === 1004)
    return { name: '钻石', image: '/game-config/seed_images_named/seed_images/1004.png', balance: Number.isFinite(diamondBalance.value) ? Number(diamondBalance.value) : null }
  return { name: `货币 ${priceId}`, image: '', balance: null }
}

const headerCurrencies = computed(() => {
  const ids = new Set<number>()
  for (const item of data.value?.goods || []) {
    if (item.priceId > 0)
      ids.add(item.priceId)
  }
  if (!ids.size)
    return []
  return [...ids].map((id) => {
    const meta = currencyMeta(id)
    return { id, name: meta.name, image: meta.image, amount: meta.balance }
  })
})

const shopStatus = computed(() => {
  if (!data.value?.nextRefreshTime)
    return '查看当前轮换的稀有货架，支持选择数量购买'
  return `下次轮换：${new Date(data.value.nextRefreshTime * 1000).toLocaleString('zh-CN')}`
})

const dialogGoods = computed<MallGoodsDto | null>(() => {
  const item = chosen.value
  if (!item)
    return null
  const meta = currencyMeta(item.priceId)
  const label = item.name || `物品 ${item.itemId}`
  return {
    id: item.index,
    name: label,
    type: 5,
    rewards: [{ id: item.itemId, count: 1, name: label, image: item.image || '', rarity: 0 }],
    price: { id: item.priceId, count: item.price, name: meta.name, image: meta.image, rarity: 0, balance: meta.balance },
    originalPrice: null,
    isFree: item.price <= 0,
    limit: {
      type: 1,
      bought: Math.max(0, item.totalLimit - item.remaining),
      max: item.totalLimit,
      remaining: Math.max(0, item.remaining),
    },
    isLimited: true,
    batchMax: Math.max(1, item.remaining),
    discountText: '',
    isDiscounted: false,
    discountEndTime: 0,
    available: item.remaining > 0,
    purchasable: item.remaining > 0,
  }
})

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

async function purchase(count: number) {
  const item = chosen.value
  if (!item)
    return
  try {
    const result = await act('/api/rare-shop/purchase', { index: item.index, count, expected: item })
    if (chosen.value !== item)
      return
    const meta = currencyMeta(item.priceId)
    toast.success(formatPurchaseToast(
      [{ id: result.itemId ?? item.itemId, name: item.name || `物品 ${result.itemId}`, count: result.itemCount ?? count }],
      { cost: item.price > 0 ? { id: item.priceId, name: meta.name, count: item.price * count } : null },
    ))
    chosen.value = null
  }
  catch { /* Error is shown inline. */ }
}
</script>

<template>
  <section class="farm-card shop-panel" aria-live="polite">
    <CommerceShopBar
      title="稀有商店"
      :status="shopStatus"
      :currencies="headerCurrencies"
      :loading="loading"
      :disabled="busy"
      refresh-label="刷新稀有商店"
      @refresh="load"
    >
      <template #actions>
        <BaseButton variant="secondary" size="sm" :disabled="busy || loading || !data || data.adRemaining <= 0" @click="refreshShelf">
          广告刷新{{ data && data.adRemaining > 0 ? ` (${data.adRemaining})` : '' }}
        </BaseButton>
      </template>
    </CommerceShopBar>

    <div v-if="error" role="alert" class="shop-message">
      <span>{{ error }}</span>
    </div>

    <div v-if="loading && !data" class="shop-loading">
      <span class="i-svg-spinners-90-ring-with-bg" />
    </div>
    <EmptyState
      v-else-if="!(data?.goods || []).length"
      bare
      title="暂无稀有商品"
      description="等待货架轮换或点击刷新查看最新商品"
      icon="i-carbon-gem"
    />
    <div v-else class="shop-grid">
      <article
        v-for="item in data?.goods || []"
        :key="item.index"
        class="shop-card goods-card"
        :class="{ 'is-soldout': item.remaining <= 0 }"
      >
        <div class="shop-card__head">
          <div class="shop-card__thumb">
            <img v-if="item.image" :src="item.image" :alt="item.name || ''" width="36" height="36">
            <span v-else class="i-carbon-gem text-xl opacity-50" aria-hidden="true" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="shop-card__title-row">
              <strong class="block truncate">{{ item.name || `物品 ${item.itemId}` }}</strong>
              <span v-if="item.remaining <= 0" class="shop-pill">已售罄</span>
            </div>
            <p class="shop-card__meta">
              <span>剩余 {{ item.remaining }} / {{ item.totalLimit }}</span>
            </p>
          </div>
        </div>

        <div class="shop-card__rewards">
          <span class="shop-reward-tag">{{ item.name || `物品 ${item.itemId}` }} ×1</span>
        </div>

        <div class="shop-card__foot goods-card__buy">
          <div class="shop-price-wrap">
            <span class="shop-price">
              <img v-if="currencyMeta(item.priceId).image" :src="currencyMeta(item.priceId).image" alt="" width="16" height="16">
              <span>{{ currencyMeta(item.priceId).name }} ×{{ Number(item.price || 0).toLocaleString('zh-CN') }}</span>
            </span>
          </div>
          <BaseButton
            variant="secondary"
            size="sm"
            :disabled="busy || item.remaining <= 0"
            @click="chosen = item"
          >
            {{ item.remaining > 0 ? '立即购买' : '已售罄' }}
          </BaseButton>
        </div>
      </article>
    </div>

    <PurchaseDialog
      :open="!!dialogGoods"
      :goods="dialogGoods"
      limit-label="本轮限购"
      allow-unknown-balance
      :pending="busy"
      @close="chosen = null"
      @confirm="purchase"
    />
  </section>
</template>
