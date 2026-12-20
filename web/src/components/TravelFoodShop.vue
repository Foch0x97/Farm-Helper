<script setup lang="ts">
import { computed, reactive } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useToastStore } from '@/stores/toast'
import { travelAsset } from '@/utils/travel-assets'

const props = defineProps<{
  foods: any[]
  wallet?: { gold?: number, diamond?: number, goldBean?: number } | null
  busy: boolean
}>()
const emit = defineEmits<{ action: [value: { action: string, label: string, body: any, meta?: Record<string, any> }] }>()
const toast = useToastStore()
const goods = computed(() => props.foods.filter(food => food.shop))
const buyCounts = reactive<Record<string, number>>({})
const interactedFoods = reactive<Record<string, boolean>>({})

interface FoodShortage {
  currency: string
  required: number
  balance: number
}

function resolveWalletCurrency(food: any): { currency: string, balance: number | null } {
  const currencyId = String(food.shop?.currencyId || '').trim()
  const currencyName = String(food.shop?.currency || '').trim()
  const wallet = props.wallet
  if (!wallet)
    return { currency: currencyName || '资源', balance: null }
  if (currencyId === '1001' || currencyName === '金币') {
    const val = Number(wallet.gold)
    return { currency: currencyName || '金币', balance: Number.isFinite(val) ? val : null }
  }
  if (currencyId === '1004' || currencyName === '钻石') {
    const val = Number(wallet.diamond)
    return { currency: currencyName || '钻石', balance: Number.isFinite(val) ? val : null }
  }
  if (currencyId === '1005' || currencyName === '金豆豆') {
    const val = Number(wallet.goldBean)
    return { currency: currencyName || '金豆豆', balance: Number.isFinite(val) ? val : null }
  }
  return { currency: currencyName || '资源', balance: null }
}

function getShortage(food: any): FoodShortage | null {
  if (!food.unlocked)
    return null
  const unitPrice = Number(food.shop?.price) || 0
  if (unitPrice <= 0)
    return null
  const { currency, balance } = resolveWalletCurrency(food)
  if (balance === null)
    return null
  const required = unitPrice * getCount(food)
  if (required > balance)
    return { currency, required, balance }
  return null
}

function maxCount(food: any) {
  return Math.max(1, Math.min(99, Number(food.shop?.oneBuyCount) || 99))
}

function getCount(food: any) {
  const current = Math.trunc(Number(buyCounts[food.id] || 1))
  return Math.max(1, Math.min(maxCount(food), current))
}

function setCount(food: any, value: string | number | undefined) {
  interactedFoods[food.id] = true
  const parsed = Math.trunc(Number(value) || 1)
  buyCounts[food.id] = Math.max(1, Math.min(maxCount(food), parsed))
}

function formatDurationHours(minutes: unknown) {
  const value = Number(minutes || 0)
  if (!Number.isFinite(value) || value <= 0)
    return ''
  return `${Math.round(value / 60 * 10) / 10} 小时`
}

function buy(food: any) {
  interactedFoods[food.id] = true
  const shortage = getShortage(food)
  if (shortage) {
    toast.error(`${shortage.currency}不足：需要 ${shortage.required.toLocaleString('zh-CN')} ${shortage.currency}，当前仅 ${shortage.balance.toLocaleString('zh-CN')} ${shortage.currency}`)
    return
  }
  const count = getCount(food)
  const totalPrice = (Number(food.shop.price) || 0) * count
  emit('action', {
    action: 'food/buy',
    label: `购买 ${food.name} ×${count}（消耗 ${totalPrice.toLocaleString('zh-CN')} ${food.shop.currency || ''}）`,
    body: { goodsId: food.shop.goodsId, count },
    meta: { foodName: food.name, count, price: totalPrice, currency: food.shop.currency || '' },
  })
}
</script>

<template>
  <section class="travel-shop" aria-label="旅行食物商店">
    <div v-if="wallet" class="travel-wallet" aria-label="当前余额">
      <span>金币 <b>{{ Number(wallet.gold || 0).toLocaleString('zh-CN') }}</b></span>
      <span>钻石 <b>{{ Number(wallet.diamond || 0).toLocaleString('zh-CN') }}</b></span>
      <span>金豆豆 <b>{{ Number(wallet.goldBean || 0).toLocaleString('zh-CN') }}</b></span>
    </div>
    <p v-if="!goods.length" class="feature-muted">
      当前暂无旅行食物出售。
    </p>
    <div v-else class="travel-shop-grid">
      <article v-for="food in goods" :key="food.id" class="travel-goods" :class="{ 'is-locked': !food.unlocked }">
        <div class="travel-goods__main">
          <CommerceItemImage :src="travelAsset(food.image)" :alt="food.name" />
          <div class="travel-goods__info">
            <div class="travel-goods__title-row">
              <h3>{{ food.name }}</h3>
              <span class="travel-goods__stock">库存 {{ food.owned ?? 0 }}</span>
            </div>
            <p class="travel-goods__desc">
              {{ food.desc }}
            </p>
            <div class="travel-goods__tags">
              <span v-if="formatDurationHours(food.travelMinutes)" class="travel-goods__tag">单份约 {{ formatDurationHours(food.travelMinutes) }}</span>
              <span v-if="!food.unlocked && food.unlockLevel" class="travel-goods__tag travel-goods__tag--lock">探险 {{ food.unlockLevel }} 级解锁</span>
            </div>
          </div>
        </div>
        <footer class="travel-goods__footer">
          <div class="travel-goods__price">
            <strong>{{ Number(food.shop.price || 0).toLocaleString('zh-CN') }}</strong>
            <span>{{ food.shop.currency }} / 份</span>
          </div>
          <div class="travel-goods__controls">
            <BaseInput
              :model-value="getCount(food)"
              type="number"
              :min="1"
              :max="maxCount(food)"
              :status="interactedFoods[food.id] && getShortage(food) ? 'error' : undefined"
              :aria-label="`${food.name}购买份数`"
              :disabled="busy || !food.unlocked"
              class="travel-goods__qty"
              @focus="interactedFoods[food.id] = true"
              @update:model-value="value => setCount(food, value)"
            />
            <BaseButton
              class="travel-goods__buy"
              :disabled="busy || !food.unlocked"
              :muted="Boolean(getShortage(food))"
              @click="buy(food)"
            >
              {{ food.unlocked ? '购买' : '未解锁' }}
            </BaseButton>
          </div>
        </footer>
      </article>
    </div>
  </section>
</template>

<style scoped>
.travel-shop {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.travel-wallet {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  font-size: 13px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.travel-wallet b {
  color: var(--ui-ink);
  font-weight: 600;
  margin-left: 4px;
}

.travel-shop-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
  gap: 16px;
}

.travel-goods {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-solid);
}

.travel-goods.is-locked {
  opacity: 0.78;
}

.travel-goods__main {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  min-width: 0;
  flex: 1;
}

.travel-goods__info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.travel-goods__title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.travel-goods h3 {
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ui-ink);
}

.travel-goods__stock {
  flex: none;
  font-size: 12px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.travel-goods__desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-muted);
  overflow-wrap: anywhere;
}

.travel-goods__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.travel-goods__tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.travel-goods__tag--lock {
  color: var(--ui-warning, #b45309);
  background: color-mix(in srgb, var(--ui-warning, #d97706) 14%, transparent);
}

.travel-goods__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 12px;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
}

.travel-goods__price {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-size: 12px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.travel-goods__price strong {
  font-size: 15px;
  font-weight: 650;
  color: var(--ui-ink);
}

.travel-goods__controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  margin-left: auto;
}

.travel-goods__qty {
  width: 106px;
  flex: none;
}

.travel-goods__buy {
  min-width: 72px;
  height: 36px;
  flex: none;
}

@media (max-width: 480px) {
  .travel-goods {
    padding: 14px;
    gap: 12px;
  }

  .travel-goods__main {
    gap: 12px;
  }

  .travel-goods__qty {
    width: 98px;
  }
}
</style>
